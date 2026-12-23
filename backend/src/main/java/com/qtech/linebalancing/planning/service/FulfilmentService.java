package com.qtech.linebalancing.planning.service;

import com.qtech.linebalancing.line.entity.SewingLine;
import com.qtech.linebalancing.line.repository.SewingLineRepository;
import com.qtech.linebalancing.planning.dto.PlanningDtos.*;
import com.qtech.linebalancing.planning.entity.MrpLine;
import com.qtech.linebalancing.planning.entity.PlanningMonth;
import com.qtech.linebalancing.planning.entity.ProductionPlanEntry;
import com.qtech.linebalancing.planning.entity.SapStyleOutput;
import com.qtech.linebalancing.planning.repository.MrpLineRepository;
import com.qtech.linebalancing.planning.repository.ProductionPlanEntryRepository;
import com.qtech.linebalancing.planning.repository.SapStyleOutputRepository;
import com.qtech.linebalancing.planning.service.ActualProductionService.Actual;
import com.qtech.linebalancing.planning.service.ActualProductionService.Key;
import com.qtech.linebalancing.style.entity.Style;
import com.qtech.linebalancing.style.repository.StyleRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;

/**
 * Style-wise and line-wise fulfilment of a planning month, matching the client's "Style wise" and "Line wise" sheets:
 * ALLOCATION = MRP per-day × planned days; Demand vs Plan = line plan ÷ allocation; MTD plan = per-day × worked days;
 * Against plan = actual ÷ MTD plan; ASK = (allocation − actual) ÷ days left; Eff = earned ÷ available minutes,
 * where available minutes = tailors × shift minutes (helpers not counted).
 */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
@SuppressWarnings("null")
public class FulfilmentService {

    private final PlanningMonthService monthService;
    private final MrpLineRepository mrpLineRepository;
    private final ProductionPlanEntryRepository entryRepository;
    private final SapStyleOutputRepository sapRepository;
    private final SewingLineRepository lineRepository;
    private final StyleRepository styleRepository;
    private final ActualProductionService actualService;

    /** As-of date: the given one, else today when output is recorded today, else yesterday; kept within the month */
    LocalDate resolveAsOf(PlanningMonth month, LocalDate requested, Map<Key, Actual> actualsToToday) {
        LocalDate asOf = requested;
        if (asOf == null) {
            LocalDate today = LocalDate.now();
            boolean todayRecorded = actualsToToday.keySet().stream().anyMatch(k -> k.date().equals(today));
            asOf = todayRecorded ? today : today.minusDays(1);
        }
        if (asOf.isAfter(month.getEndDate())) asOf = month.getEndDate();
        if (asOf.isBefore(month.getStartDate())) asOf = month.getStartDate().minusDays(1);
        return asOf;
    }

    public StyleSummaryResponse styleSummary(Long monthId, LocalDate requestedAsOf, String unitFilter) {
        PlanningMonth month = monthService.findOrThrow(monthId);
        MonthResponse monthResponse = monthService.toResponse(month);
        List<LocalDate> working = monthResponse.getWorkingDates();
        int plannedDays = monthResponse.getPlannedDays();

        Map<Key, Actual> actualsWide = actualService.actuals(month.getStartDate(), max(month.getEndDate(), LocalDate.now()));
        LocalDate asOf = resolveAsOf(month, requestedAsOf, actualsWide);
        int workedDays = PlanningCalendar.workedDays(working, asOf, plannedDays);
        int daysLeft = Math.max(0, plannedDays - workedDays);

        List<MrpLine> mrp = mrpLineRepository.findByMonthId(monthId).stream()
                .filter(m -> blank(unitFilter) || unitFilter.trim().equalsIgnoreCase(m.getUnitCode())).toList();
        Map<Long, SewingLine> lines = new HashMap<>();
        lineRepository.findAll().forEach(l -> lines.put(l.getId(), l));

        // Each line's output / plan of a style counts on the MRP row of the line's unit (else the style's first row)
        Map<Long, List<MrpLine>> rowsByStyle = new HashMap<>();
        mrp.forEach(m -> rowsByStyle.computeIfAbsent(m.getStyle().getId(), k -> new ArrayList<>()).add(m));
        Map<MrpLine, Acc> acc = new LinkedHashMap<>();
        mrp.forEach(m -> acc.put(m, new Acc()));

        for (ProductionPlanEntry e : entryRepository.findByMonthId(monthId)) {
            MrpLine row = rowFor(rowsByStyle, e.getStyle().getId(), e.getLine());
            if (row == null) continue;
            Acc a = acc.get(row);
            a.plan += e.getPlannedQty();
            a.lines.add(e.getLine().getId());
        }
        actualsWide.forEach((key, actual) -> {
            if (key.date().isBefore(month.getStartDate()) || key.date().isAfter(asOf)) return;
            SewingLine line = lines.get(key.lineId());
            MrpLine row = rowFor(rowsByStyle, key.styleId(), line);
            if (row == null) return;
            Acc a = acc.get(row);
            a.actual += actual.quantity();
            addEfficiency(a, actual, row.getSmv(), line);
        });
        if (!asOf.isBefore(month.getStartDate())) {
            for (SapStyleOutput s : sapRepository.findBetween(month.getStartDate(), asOf)) {
                List<MrpLine> rows = rowsByStyle.get(s.getStyle().getId());
                if (rows == null) continue;
                MrpLine row = rows.stream().filter(r -> r.getUnitCode().equalsIgnoreCase(s.getUnitCode())).findFirst()
                        .orElse(rows.get(0));
                Acc a = acc.get(row);
                a.sap = (a.sap == null ? 0 : a.sap) + s.getQuantity();
            }
        }

        List<StyleSummaryRow> rows = new ArrayList<>();
        Acc total = new Acc();
        int totalPerDay = 0;
        for (Map.Entry<MrpLine, Acc> en : acc.entrySet()) {
            MrpLine m = en.getKey();
            Acc a = en.getValue();
            int perDay = m.perDayAllocation();
            rows.add(row(m.getUnitCode(), m.getStyle(), m.getVertical(), m.getSmv(), perDay, plannedDays, workedDays, daysLeft, a));
            totalPerDay += perDay;
            total.plan += a.plan;
            total.actual += a.actual;
            total.earned += a.earned;
            total.available += a.available;
            if (a.sap != null) total.sap = (total.sap == null ? 0 : total.sap) + a.sap;
            total.lines.addAll(a.lines);
        }
        StyleSummaryRow totalRow = row(null, null, null, null, totalPerDay, plannedDays, workedDays, daysLeft, total);

        return StyleSummaryResponse.builder().month(monthResponse).asOf(asOf).plannedDays(plannedDays)
                .workedDays(workedDays).balanceDays(daysLeft).rows(rows).total(totalRow).build();
    }

    public LineSummaryResponse lineSummary(Long monthId, LocalDate requestedAsOf, String unitFilter) {
        PlanningMonth month = monthService.findOrThrow(monthId);
        MonthResponse monthResponse = monthService.toResponse(month);
        Map<Key, Actual> actuals = actualService.actuals(month.getStartDate(), max(month.getEndDate(), LocalDate.now()));
        LocalDate asOf = resolveAsOf(month, requestedAsOf, actuals);
        int workedDays = PlanningCalendar.workedDays(monthResponse.getWorkingDates(), asOf, monthResponse.getPlannedDays());

        Map<Long, MrpLine> mrpByStyle = new HashMap<>();
        mrpLineRepository.findByMonthId(monthId).forEach(m -> mrpByStyle.putIfAbsent(m.getStyle().getId(), m));
        Map<Long, SewingLine> lines = new HashMap<>();
        lineRepository.findAll().forEach(l -> lines.put(l.getId(), l));
        Map<Long, Style> styles = new HashMap<>();

        record LS(Long lineId, Long styleId) {
        }
        Map<LS, Map<LocalDate, LineDayCell>> cells = new HashMap<>();
        for (ProductionPlanEntry e : entryRepository.findByMonthId(monthId)) {
            styles.putIfAbsent(e.getStyle().getId(), e.getStyle());
            LineDayCell c = cells.computeIfAbsent(new LS(e.getLine().getId(), e.getStyle().getId()), k -> new TreeMap<>())
                    .computeIfAbsent(e.getPlanDate(), d -> LineDayCell.builder().date(d).build());
            c.setPlan((c.getPlan() == null ? 0 : c.getPlan()) + e.getPlannedQty());
            c.setChangeover(c.isChangeover() || e.isChangeover());
        }
        actuals.forEach((key, actual) -> {
            if (key.date().isBefore(month.getStartDate()) || key.date().isAfter(month.getEndDate())) return;
            LineDayCell c = cells.computeIfAbsent(new LS(key.lineId(), key.styleId()), k -> new TreeMap<>())
                    .computeIfAbsent(key.date(), d -> LineDayCell.builder().date(d).build());
            c.setActual(actual.quantity());
            c.setSource(actual.source());
            c.setTailors(actual.tailors());
            c.setHelpers(actual.helpers());
            c.setRemarks(actual.remarks());
        });

        List<LineSummaryRow> rows = new ArrayList<>();
        cells.forEach((ls, byDate) -> {
            SewingLine line = lines.get(ls.lineId());
            if (line == null || !ProductionPlanService.unitMatches(line, unitFilter)) return;
            Style style = styles.computeIfAbsent(ls.styleId(), id -> styleRepository.findById(id).orElse(null));
            if (style == null) return;
            MrpLine mrp = mrpByStyle.get(ls.styleId());
            BigDecimal smv = mrp != null ? mrp.getSmv() : null;
            int plan = 0, tillDate = 0, actual = 0;
            Acc eff = new Acc();
            for (LineDayCell c : byDate.values()) {
                int p = c.getPlan() == null ? 0 : c.getPlan();
                plan += p;
                if (!c.getDate().isAfter(asOf)) {
                    tillDate += p;
                    if (c.getActual() != null) {
                        actual += c.getActual();
                        addEfficiency(eff, new Actual(c.getActual(), c.getSource(), c.getTailors(), c.getHelpers(), null), smv, line);
                    }
                }
                c.setEfficiencyPercent(dayEfficiency(c.getActual(), c.getTailors(), smv, line));
            }
            rows.add(LineSummaryRow.builder()
                    .lineId(line.getId()).lineCode(line.getLineCode()).lineName(line.getLineName())
                    .unitCode(line.getUnitCode()).supervisorName(line.getSupervisorName())
                    .styleId(style.getId()).styleNo(style.getStyleNo())
                    .vertical(mrp != null ? mrp.getVertical() : style.getProductType()).smv(smv)
                    .productionPlan(plan).tillDatePlan(tillDate).actual(actual)
                    .averageEfficiencyPercent(eff.available > 0 ? round1(eff.earned / eff.available * 100) : null)
                    .days(new ArrayList<>(byDate.values()))
                    .build());
        });
        rows.sort(Comparator.comparing((LineSummaryRow r) -> ProductionPlanService.nullToEmpty(r.getUnitCode()))
                .thenComparing(LineSummaryRow::getLineCode).thenComparing(LineSummaryRow::getStyleNo));
        return LineSummaryResponse.builder().month(monthResponse).asOf(asOf).workedDays(workedDays).rows(rows).build();
    }

    /** Efficiency of one day: output × SMV ÷ (tailors × shift minutes), % */
    static Double dayEfficiency(Integer output, Integer tailors, BigDecimal smv, SewingLine line) {
        if (output == null || tailors == null || tailors <= 0 || smv == null || smv.signum() <= 0) return null;
        return round1(output * smv.doubleValue() / (tailors * shiftMinutes(line)) * 100);
    }

    static double shiftMinutes(SewingLine line) {
        return (line != null && line.getWorkingHours() != null ? line.getWorkingHours().doubleValue() : 8.0) * 60.0;
    }

    private static void addEfficiency(Acc a, Actual actual, BigDecimal smv, SewingLine line) {
        if (actual.tailors() == null || actual.tailors() <= 0 || smv == null || smv.signum() <= 0) return;
        a.earned += actual.quantity() * smv.doubleValue();
        a.available += actual.tailors() * shiftMinutes(line);
    }

    private static MrpLine rowFor(Map<Long, List<MrpLine>> rowsByStyle, Long styleId, SewingLine line) {
        List<MrpLine> rows = rowsByStyle.get(styleId);
        if (rows == null || rows.isEmpty()) return null;
        String unit = line != null && line.getUnitCode() != null ? line.getUnitCode().trim() : "";
        if (!unit.isEmpty()) {
            for (MrpLine r : rows) if (r.getUnitCode().equalsIgnoreCase(unit)) return r;
        }
        return rows.get(0);
    }

    private static StyleSummaryRow row(String unit, Style style, String vertical, BigDecimal smv, int perDay,
                                       int plannedDays, int workedDays, int daysLeft, Acc a) {
        int allocation = perDay * plannedDays;
        int mtdPlan = perDay * workedDays;
        return StyleSummaryRow.builder()
                .unitCode(unit)
                .styleId(style != null ? style.getId() : null)
                .styleNo(style != null ? style.getStyleNo() : null)
                .vertical(vertical)
                .smv(smv)
                .perDayAllocation(perDay)
                .allocation(allocation)
                .productionPlan(a.plan)
                .demandVsPlanPercent(percent(a.plan, allocation))
                .mtdPlan(mtdPlan)
                .actual(a.actual)
                .againstPlanPercent(percent(a.actual, mtdPlan))
                .monthFulfilmentPercent(percent(a.actual, allocation))
                .actualPerDay(workedDays > 0 ? round1((double) a.actual / workedDays) : null)
                .askPerDay(daysLeft > 0 ? round1(Math.max(0, allocation - a.actual) / (double) daysLeft) : null)
                .actualEfficiencyPercent(a.available > 0 ? round1(a.earned / a.available * 100) : null)
                .sapQuantity(a.sap)
                .sapDifference(a.sap != null ? a.actual - a.sap : null)
                .linesPlanned(a.lines.size())
                .build();
    }

    private static Double percent(int part, int whole) {
        return whole > 0 ? round1(part * 100.0 / whole) : null;
    }

    private static double round1(double v) {
        return Math.round(v * 10.0) / 10.0;
    }

    private static boolean blank(String s) {
        return s == null || s.isBlank();
    }

    private static LocalDate max(LocalDate a, LocalDate b) {
        return a.isAfter(b) ? a : b;
    }

    private static final class Acc {
        int plan;
        int actual;
        double earned;
        double available;
        Integer sap;
        final Set<Long> lines = new HashSet<>();
    }
}
