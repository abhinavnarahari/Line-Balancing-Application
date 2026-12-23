package com.qtech.linebalancing.planning.service;

import com.qtech.linebalancing.common.exception.BusinessRuleException;
import com.qtech.linebalancing.common.exception.ResourceNotFoundException;
import com.qtech.linebalancing.line.entity.SewingLine;
import com.qtech.linebalancing.line.repository.SewingLineRepository;
import com.qtech.linebalancing.planning.dto.PlanningDtos.*;
import com.qtech.linebalancing.planning.entity.MrpLine;
import com.qtech.linebalancing.planning.entity.PlanningMonth;
import com.qtech.linebalancing.planning.entity.ProductionPlanEntry;
import com.qtech.linebalancing.planning.repository.MrpLineRepository;
import com.qtech.linebalancing.planning.repository.ProductionPlanEntryRepository;
import com.qtech.linebalancing.style.entity.Style;
import com.qtech.linebalancing.style.repository.StyleRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;

/**
 * Line × date production plan of a planning month. The suggestion fills lines day by day from each line's
 * capacity for the style: a style stays on its line, spills to the next line (same unit and category) when one
 * line can't make the month quantity in the days left, and the first day of a new style on a line is marked as a
 * changeover. The IE then edits any cell; edited cells are kept when the plan is suggested again.
 */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
@SuppressWarnings("null")
public class ProductionPlanService {

    /** Share of full output on the first and second day of a new style on a line */
    static final double RAMP_DAY_1 = 0.5;
    static final double RAMP_DAY_2 = 0.8;

    private final PlanningMonthService monthService;
    private final MrpLineRepository mrpLineRepository;
    private final ProductionPlanEntryRepository entryRepository;
    private final SewingLineRepository lineRepository;
    private final StyleRepository styleRepository;

    public PlanGridResponse getGrid(Long monthId) {
        PlanningMonth month = monthService.findOrThrow(monthId);
        MonthResponse monthResponse = monthService.toResponse(month);
        List<ProductionPlanEntry> entries = entryRepository.findByMonthId(monthId);
        List<MrpLine> mrp = mrpLineRepository.findByMonthId(monthId);

        Map<Long, SewingLine> lines = new TreeMap<>();
        lineRepository.findByActive(true).forEach(l -> lines.put(l.getId(), l));
        entries.forEach(e -> lines.putIfAbsent(e.getLine().getId(), e.getLine()));

        return PlanGridResponse.builder()
                .month(monthResponse)
                .lines(lines.values().stream()
                        .sorted(Comparator.comparing((SewingLine l) -> nullToEmpty(l.getUnitCode())).thenComparing(SewingLine::getLineCode))
                        .map(ProductionPlanService::toPlanLine).toList())
                .entries(entries.stream().map(ProductionPlanService::toEntryResponse).toList())
                .mrp(mrp.stream().map(m -> MrpService.toResponse(m, monthResponse.getPlannedDays())).toList())
                .capacities(capacities(lines.values(), mrp))
                .build();
    }

    /** Daily capacity of every line for every MRP style it may run (same unit, or a line without a unit) */
    private static List<PlanCapacity> capacities(Collection<SewingLine> lines, List<MrpLine> mrp) {
        List<PlanCapacity> out = new ArrayList<>();
        for (SewingLine line : lines) {
            for (MrpLine m : mrp) {
                if (!unitMatches(line, m.getUnitCode())) continue;
                long perDay = Math.round(dailyCapacity(line, m));
                if (perDay > 0) out.add(new PlanCapacity(line.getId(), m.getStyle().getId(), (int) perDay));
            }
        }
        return out;
    }

    /**
     * Manual planning of a whole stretch: the same quantity on every working day from..to for one line + style
     * (0 removes those cells). Cells saved here count as the IE's edits, so "Suggest" keeps them.
     */
    @Transactional
    public PlanFillResult fill(Long monthId, PlanFillRequest request) {
        PlanningMonth month = monthService.findOrThrow(monthId);
        LocalDate from = request.getFromDate();
        LocalDate to = request.getToDate();
        if (to.isBefore(from)) throw new BusinessRuleException("The 'to' date can't be before the 'from' date.");
        if (from.isBefore(month.getStartDate()) || to.isAfter(month.getEndDate())) {
            throw new BusinessRuleException("The dates must fall within planning month " + month.getCode() + " ("
                    + month.getStartDate() + " to " + month.getEndDate() + ").");
        }
        SewingLine line = lineRepository.findById(request.getLineId())
                .orElseThrow(() -> new ResourceNotFoundException("Line", "id", request.getLineId()));
        Style style = styleRepository.findById(request.getStyleId())
                .orElseThrow(() -> new ResourceNotFoundException("Style", "id", request.getStyleId()));
        List<LocalDate> dates = monthService.workingDates(month).stream().filter(d -> !d.isBefore(from) && !d.isAfter(to)).toList();
        if (dates.isEmpty()) throw new BusinessRuleException("There are no working days between " + from + " and " + to + ".");

        Map<LocalDate, ProductionPlanEntry> existing = new HashMap<>();
        entryRepository.findByMonthId(monthId).stream()
                .filter(e -> e.getLine().getId().equals(line.getId()) && e.getStyle().getId().equals(style.getId()))
                .forEach(e -> existing.put(e.getPlanDate(), e));
        int qty = request.getQuantity();
        boolean changeoverFirst = Boolean.TRUE.equals(request.getChangeoverFirstDay());
        int saved = 0;
        int removed = 0;
        List<ProductionPlanEntry> toSave = new ArrayList<>();
        for (LocalDate d : dates) {
            ProductionPlanEntry e = existing.get(d);
            if (qty == 0) {
                if (e != null) { entryRepository.delete(e); removed++; }
                continue;
            }
            if (e == null) e = ProductionPlanEntry.builder().month(month).line(line).style(style).planDate(d).build();
            e.setPlannedQty(qty);
            e.setChangeover(changeoverFirst && d.equals(dates.get(0)));
            e.setManual(true);
            toSave.add(e);
            saved++;
        }
        entryRepository.saveAll(toSave);
        return new PlanFillResult(dates.size(), saved, removed);
    }

    @Transactional
    public PlanEntryResponse saveCell(Long monthId, PlanCellRequest request) {
        PlanningMonth month = monthService.findOrThrow(monthId);
        if (request.getDate().isBefore(month.getStartDate()) || request.getDate().isAfter(month.getEndDate())) {
            throw new BusinessRuleException(request.getDate() + " is outside planning month " + month.getCode() + ".");
        }
        SewingLine line = lineRepository.findById(request.getLineId())
                .orElseThrow(() -> new ResourceNotFoundException("Line", "id", request.getLineId()));
        Style style = styleRepository.findById(request.getStyleId())
                .orElseThrow(() -> new ResourceNotFoundException("Style", "id", request.getStyleId()));

        Optional<ProductionPlanEntry> existing = entryRepository
                .findByMonth_IdAndLine_IdAndStyle_IdAndPlanDate(monthId, line.getId(), style.getId(), request.getDate());
        if (request.getQuantity() == 0) {
            existing.ifPresent(entryRepository::delete);
            return null;
        }
        ProductionPlanEntry entry = existing.orElseGet(() -> ProductionPlanEntry.builder()
                .month(month).line(line).style(style).planDate(request.getDate()).build());
        entry.setPlannedQty(request.getQuantity());
        if (request.getChangeover() != null) entry.setChangeover(request.getChangeover());
        entry.setManual(true);
        return toEntryResponse(entryRepository.save(entry));
    }

    /** Removes the plan of the given unit's lines (blank = every line); onlySuggested keeps the IE's edits */
    @Transactional
    public int clear(Long monthId, String unitCode, boolean onlySuggested) {
        monthService.findOrThrow(monthId);
        List<ProductionPlanEntry> toDelete = entryRepository.findByMonthId(monthId).stream()
                .filter(e -> unitMatches(e.getLine(), unitCode))
                .filter(e -> !onlySuggested || !e.isManual())
                .toList();
        entryRepository.deleteAll(toDelete);
        return toDelete.size();
    }

    @Transactional
    public SuggestResult suggest(Long monthId, SuggestRequest request) {
        PlanningMonth month = monthService.findOrThrow(monthId);
        String unit = request.getUnitCode() == null ? "" : request.getUnitCode().trim().toUpperCase(Locale.ROOT);
        boolean keepManual = request.getKeepManual() == null || request.getKeepManual();
        boolean rampUp = request.getRampUp() == null || request.getRampUp();

        List<LocalDate> allDates = monthService.workingDates(month);
        if (allDates.isEmpty()) throw new BusinessRuleException("Planning month " + month.getCode() + " has no working days.");
        int plannedDays = PlanningCalendar.plannedDays(month, allDates);
        LocalDate today = LocalDate.now();
        LocalDate from = request.getFromDate() != null ? request.getFromDate()
                : (!today.isBefore(month.getStartDate()) && !today.isAfter(month.getEndDate()) ? today : month.getStartDate());
        List<LocalDate> dates = allDates.stream().filter(d -> !d.isBefore(from)).toList();
        if (dates.isEmpty()) {
            throw new BusinessRuleException("There are no working days left in " + month.getCode() + " from " + from + ".");
        }

        List<MrpLine> mrp = mrpLineRepository.findByMonthId(monthId).stream()
                .filter(m -> unit.isEmpty() || unit.equalsIgnoreCase(m.getUnitCode()))
                .toList();
        if (mrp.isEmpty()) {
            throw new BusinessRuleException("There are no MRP rows" + (unit.isEmpty() ? "" : " for unit " + unit)
                    + " in " + month.getCode() + ". Import the MRP sheet first.");
        }
        List<SewingLine> lines = linesFor(unit);
        if (lines.isEmpty()) {
            throw new BusinessRuleException("There are no active lines" + (unit.isEmpty() ? "" : " for unit " + unit)
                    + ". Set the unit on the lines (Settings → Lines) or plan all units.");
        }
        Set<Long> lineIds = new HashSet<>();
        lines.forEach(l -> lineIds.add(l.getId()));

        // Days before 'from' keep their plan (history). From 'from' on, the old suggestion on these lines is dropped;
        // edited cells stay (when kept) and block their line-day. Kept quantities count towards each style's month target.
        List<ProductionPlanEntry> existing = entryRepository.findByMonthId(monthId).stream()
                .filter(e -> lineIds.contains(e.getLine().getId())).toList();
        List<ProductionPlanEntry> past = existing.stream().filter(e -> e.getPlanDate().isBefore(from)).toList();
        List<ProductionPlanEntry> kept = keepManual
                ? existing.stream().filter(e -> !e.getPlanDate().isBefore(from) && e.isManual()).toList()
                : List.of();
        entryRepository.deleteAll(existing.stream().filter(e -> !e.getPlanDate().isBefore(from) && !kept.contains(e)).toList());
        entryRepository.flush();

        Map<Long, Set<LocalDate>> blocked = new HashMap<>();
        Map<Long, Integer> keptPerStyle = new HashMap<>();
        Map<Long, Long> lastStyleOnLine = new HashMap<>();
        for (ProductionPlanEntry e : kept) {
            blocked.computeIfAbsent(e.getLine().getId(), k -> new HashSet<>()).add(e.getPlanDate());
            keptPerStyle.merge(e.getStyle().getId(), e.getPlannedQty(), Integer::sum);
        }
        // The style a line was on before 'from' carries on without a changeover
        Map<Long, LocalDate> lastPastDate = new HashMap<>();
        for (ProductionPlanEntry e : past) {
            keptPerStyle.merge(e.getStyle().getId(), e.getPlannedQty(), Integer::sum);
            LocalDate last = lastPastDate.get(e.getLine().getId());
            if (last == null || !e.getPlanDate().isBefore(last)) {
                lastPastDate.put(e.getLine().getId(), e.getPlanDate());
                lastStyleOnLine.put(e.getLine().getId(), e.getStyle().getId());
            }
        }

        BigDecimal overPlan = month.getOverPlanPercent() != null ? month.getOverPlanPercent() : BigDecimal.ZERO;
        double factor = 1 + overPlan.doubleValue() / 100.0;

        // Biggest month quantity first, so the large styles get whole lines
        List<MrpLine> ordered = new ArrayList<>(mrp);
        ordered.sort(Comparator.comparingInt((MrpLine m) -> m.perDayAllocation()).reversed()
                .thenComparing(m -> m.getStyle().getStyleNo()));

        int[] nextDay = new int[lines.size()];
        Map<Long, Integer> lineIndex = new HashMap<>();
        for (int i = 0; i < lines.size(); i++) lineIndex.put(lines.get(i).getId(), i);

        List<ProductionPlanEntry> created = new ArrayList<>();
        List<Shortfall> shortfalls = new ArrayList<>();
        Set<Long> linesUsed = new HashSet<>();

        for (MrpLine m : ordered) {
            Style style = m.getStyle();
            int required = (int) Math.round(m.perDayAllocation() * plannedDays * factor);
            int remaining = required - keptPerStyle.getOrDefault(style.getId(), 0);
            if (remaining <= 0) continue;

            for (SewingLine line : candidateLines(lines, m, nextDay, lineIndex, dates.size(), lastStyleOnLine)) {
                if (remaining <= 0) break;
                int idx = lineIndex.get(line.getId());
                double fullDay = dailyCapacity(line, m);
                if (fullDay < 1) continue;
                Set<LocalDate> lineBlocked = blocked.getOrDefault(line.getId(), Set.of());
                Long previous = lastStyleOnLine.get(line.getId());
                boolean newStyle = previous == null
                        ? !styleMatchesCurrent(line, style)
                        : !previous.equals(style.getId());
                int dayOnStyle = 0;
                int d = nextDay[idx];
                while (d < dates.size() && remaining > 0) {
                    LocalDate date = dates.get(d);
                    d++;
                    if (lineBlocked.contains(date)) continue;
                    double share = 1.0;
                    if (rampUp && newStyle) share = dayOnStyle == 0 ? RAMP_DAY_1 : dayOnStyle == 1 ? RAMP_DAY_2 : 1.0;
                    int qty = (int) Math.min(remaining, Math.floor(fullDay * share));
                    if (qty <= 0) break;
                    created.add(ProductionPlanEntry.builder().month(month).line(line).style(style).planDate(date)
                            .plannedQty(qty).changeover(newStyle && dayOnStyle == 0).manual(false).build());
                    remaining -= qty;
                    dayOnStyle++;
                }
                if (dayOnStyle > 0) {
                    nextDay[idx] = d;
                    lastStyleOnLine.put(line.getId(), style.getId());
                    linesUsed.add(line.getId());
                }
            }
            if (remaining > 0) {
                shortfalls.add(Shortfall.builder().unitCode(m.getUnitCode()).styleNo(style.getStyleNo())
                        .required(required).planned(required - remaining)
                        .reason(hasCategoryLine(lines, m)
                                ? "Not enough free line-days in the month on lines of this category"
                                : "No free line with this category; set the product category on lines or plan by hand")
                        .build());
            }
        }
        entryRepository.saveAll(created);
        return SuggestResult.builder().entriesCreated(created.size()).linesUsed(linesUsed.size())
                .keptManualEntries(kept.size()).keptPastEntries(past.size()).fromDate(from).shortfalls(shortfalls).build();
    }

    /** Lines of the unit; when no line has the unit set yet, the lines with no unit */
    private List<SewingLine> linesFor(String unit) {
        List<SewingLine> active = lineRepository.findByActive(true).stream()
                .sorted(Comparator.comparing(SewingLine::getLineCode)).toList();
        if (unit.isEmpty()) return active;
        List<SewingLine> ofUnit = active.stream().filter(l -> unit.equalsIgnoreCase(nullToEmpty(l.getUnitCode()).trim())).toList();
        if (!ofUnit.isEmpty()) return ofUnit;
        return active.stream().filter(l -> nullToEmpty(l.getUnitCode()).isBlank()).toList();
    }

    /**
     * Lines a style may go on, best first: the line already running it (earlier in the month, else its current style),
     * then lines of its category, then lines with
     * no category set; each group by the earliest free day. Lines of a different category are left out.
     */
    private List<SewingLine> candidateLines(List<SewingLine> lines, MrpLine m, int[] nextDay, Map<Long, Integer> lineIndex, int dayCount,
                                            Map<Long, Long> lastStyleOnLine) {
        List<SewingLine> result = new ArrayList<>();
        for (SewingLine l : lines) {
            if (nextDay[lineIndex.get(l.getId())] >= dayCount) continue;
            if (categoryRank(l, m) < 0) continue;
            result.add(l);
        }
        Long styleId = m.getStyle().getId();
        result.sort(Comparator.comparingInt((SewingLine l) -> styleId.equals(lastStyleOnLine.get(l.getId())) ? 0
                        : lastStyleOnLine.get(l.getId()) == null && styleMatchesCurrent(l, m.getStyle()) ? 0 : 1)
                .thenComparingInt(l -> categoryRank(l, m))
                .thenComparingInt(l -> nextDay[lineIndex.get(l.getId())])
                .thenComparing(SewingLine::getLineCode));
        return result;
    }

    /** 0 = same category, 1 = line or style has no category, -1 = a different category */
    static int categoryRank(SewingLine line, MrpLine m) {
        String category = nullToEmpty(line.getProductCategory()).trim();
        if (category.isEmpty()) return 1;
        String vertical = nullToEmpty(m.getVertical()).trim();
        String group = nullToEmpty(m.getProdGroup()).trim();
        if (vertical.isEmpty() && group.isEmpty()) return 1;
        return category.equalsIgnoreCase(vertical) || category.equalsIgnoreCase(group) ? 0 : -1;
    }

    private static boolean hasCategoryLine(List<SewingLine> lines, MrpLine m) {
        return lines.stream().anyMatch(l -> categoryRank(l, m) >= 0);
    }

    private static boolean styleMatchesCurrent(SewingLine line, Style style) {
        String current = line.getCurrentStyle();
        return current != null && current.trim().equalsIgnoreCase(style.getStyleNo().trim());
    }

    /**
     * Pieces a line makes of a style in a day: tailors × shift minutes × efficiency ÷ SMV, with the MRP's efficiency
     * (else the line's target). Without an SMV, the line's daily capacity.
     */
    static double dailyCapacity(SewingLine line, MrpLine m) {
        BigDecimal smv = m.getSmv();
        int tailors = line.getOperatorCount() != null ? line.getOperatorCount() : 0;
        if (smv != null && smv.signum() > 0 && tailors > 0) {
            double minutes = (line.getWorkingHours() != null ? line.getWorkingHours().doubleValue() : 8.0) * 60.0;
            BigDecimal eff = m.getEfficiencyPercent() != null && m.getEfficiencyPercent().signum() > 0
                    ? m.getEfficiencyPercent()
                    : line.getTargetEfficiencyPercent();
            double effShare = (eff != null ? eff.doubleValue() : 85.0) / 100.0;
            return tailors * minutes * effShare / smv.doubleValue();
        }
        return line.getCapacityPerDay() != null ? line.getCapacityPerDay() : 0;
    }

    static boolean unitMatches(SewingLine line, String unitCode) {
        if (unitCode == null || unitCode.isBlank()) return true;
        String lineUnit = nullToEmpty(line.getUnitCode()).trim();
        return lineUnit.isEmpty() || lineUnit.equalsIgnoreCase(unitCode.trim());
    }

    static PlanLine toPlanLine(SewingLine l) {
        return PlanLine.builder().id(l.getId()).lineCode(l.getLineCode()).lineName(l.getLineName())
                .unitCode(l.getUnitCode()).productCategory(l.getProductCategory()).supervisorName(l.getSupervisorName())
                .operatorCount(l.getOperatorCount()).helperCount(l.getHelperCount()).capacityPerDay(l.getCapacityPerDay())
                .build();
    }

    static PlanEntryResponse toEntryResponse(ProductionPlanEntry e) {
        return PlanEntryResponse.builder().id(e.getId()).lineId(e.getLine().getId()).styleId(e.getStyle().getId())
                .styleNo(e.getStyle().getStyleNo()).date(e.getPlanDate()).quantity(e.getPlannedQty())
                .changeover(e.isChangeover()).manual(e.isManual()).build();
    }

    static String nullToEmpty(String s) {
        return s == null ? "" : s;
    }
}
