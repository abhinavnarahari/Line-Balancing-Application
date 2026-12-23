package com.qtech.linebalancing.planning.service;

import com.qtech.linebalancing.common.exception.BusinessRuleException;
import com.qtech.linebalancing.common.exception.ResourceNotFoundException;
import com.qtech.linebalancing.planning.dto.PlanningDtos.MrpImportResult;
import com.qtech.linebalancing.planning.dto.PlanningDtos.MrpLineResponse;
import com.qtech.linebalancing.planning.dto.PlanningDtos.MrpRow;
import com.qtech.linebalancing.planning.entity.MrpLine;
import com.qtech.linebalancing.planning.entity.PlanningMonth;
import com.qtech.linebalancing.planning.repository.MrpLineRepository;
import com.qtech.linebalancing.style.entity.Style;
import com.qtech.linebalancing.style.repository.StyleRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.*;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
@SuppressWarnings("null")
public class MrpService {

    private static final int MAX_ERRORS_SHOWN = 15;

    private final MrpLineRepository mrpLineRepository;
    private final StyleRepository styleRepository;
    private final PlanningMonthService monthService;

    public List<MrpLineResponse> getForMonth(Long monthId) {
        PlanningMonth month = monthService.findOrThrow(monthId);
        int plannedDays = PlanningCalendar.plannedDays(month, monthService.workingDates(month));
        return mrpLineRepository.findByMonthId(monthId).stream().map(m -> toResponse(m, plannedDays)).toList();
    }

    /**
     * Imports MRP rows for a month. Every row is checked first; nothing is saved if any row is wrong.
     * The month's existing MRP rows of the units in the file are replaced. Styles not in the master are created.
     */
    @Transactional
    public MrpImportResult importRows(Long monthId, List<MrpRow> rows) {
        PlanningMonth month = monthService.findOrThrow(monthId);

        Map<String, Style> stylesByNo = new HashMap<>();
        styleRepository.findAll().forEach(s -> stylesByNo.put(s.getStyleNo().trim().toUpperCase(Locale.ROOT), s));

        List<String> errors = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < rows.size(); i++) {
            MrpRow r = rows.get(i);
            String where = "Row " + (r.getRowNumber() != null ? r.getRowNumber() : i + 1);
            String styleNo = trim(r.getStyleNo());
            if (styleNo.isEmpty()) { errors.add(where + ": Style is missing."); continue; }
            if (styleNo.length() > 50) errors.add(where + ": Style '" + styleNo + "' is longer than 50 characters.");
            if (!seen.add(unit(r) + "|" + styleNo.toUpperCase(Locale.ROOT))) {
                errors.add(where + ": Style " + styleNo + (unit(r).isEmpty() ? "" : " for unit " + unit(r)) + " is listed twice.");
            }
            int perDay = Math.max(nz(r.getDayPlan5Week()), nz(r.getDayPlan4Week()));
            if (perDay <= 0) errors.add(where + ": Style " + styleNo + " has no day plan (Day Plan/4 Week or /5 Week).");
            negative(errors, where, "Changed Capacity", r.getChangedCapacity());
            negative(errors, where, "AM", r.getAvailableMinutes());
            negative(errors, where, "MP", r.getManpower());
            negative(errors, where, "Critical", r.getCriticalQty());
            negative(errors, where, "Day Plan/4 Week", r.getDayPlan4Week());
            negative(errors, where, "Day Plan/5 Week", r.getDayPlan5Week());
            if (r.getSmv() != null && r.getSmv().signum() < 0) errors.add(where + ": SMV cannot be negative.");
            if (r.getEfficiencyPercent() != null
                    && (r.getEfficiencyPercent().signum() < 0 || r.getEfficiencyPercent().compareTo(BigDecimal.valueOf(150)) > 0)) {
                errors.add(where + ": Eff must be between 0% and 150%.");
            }
        }
        if (!errors.isEmpty()) {
            String shown = String.join(" ", errors.subList(0, Math.min(errors.size(), MAX_ERRORS_SHOWN)));
            String more = errors.size() > MAX_ERRORS_SHOWN ? " …and " + (errors.size() - MAX_ERRORS_SHOWN) + " more." : "";
            throw new BusinessRuleException("Nothing was imported. Fix these rows and try again: " + shown + more);
        }

        Set<String> units = new TreeSet<>();
        rows.forEach(r -> units.add(unit(r)));
        int replaced = 0;
        for (String u : units) replaced += mrpLineRepository.deleteByMonthIdAndUnitCode(monthId, u);
        mrpLineRepository.flush();

        List<String> created = new ArrayList<>();
        for (MrpRow r : rows) {
            String styleNo = trim(r.getStyleNo());
            Style style = stylesByNo.get(styleNo.toUpperCase(Locale.ROOT));
            if (style == null) {
                style = styleRepository.save(Style.builder().styleNo(styleNo)
                        .productType(PlanningMonthService.blankToNull(r.getVertical()))
                        .description("Created from the MRP import of " + month.getCode())
                        .active(true).build());
                stylesByNo.put(styleNo.toUpperCase(Locale.ROOT), style);
                created.add(styleNo);
            }
            mrpLineRepository.save(MrpLine.builder()
                    .month(month)
                    .unitCode(unit(r))
                    .style(style)
                    .vertical(cut(r.getVertical(), 60))
                    .prodGroup(cut(r.getProdGroup(), 30))
                    .changedCapacity(r.getChangedCapacity())
                    .smv(r.getSmv())
                    .availableMinutes(r.getAvailableMinutes())
                    .efficiencyPercent(r.getEfficiencyPercent())
                    .manpower(r.getManpower())
                    .criticalQty(r.getCriticalQty())
                    .dayPlan4Week(r.getDayPlan4Week())
                    .dayPlan5Week(r.getDayPlan5Week())
                    .indicator(cut(r.getIndicator(), 255))
                    .build());
        }
        return MrpImportResult.builder().imported(rows.size()).units(new ArrayList<>(units)).replaced(replaced)
                .createdStyles(created).build();
    }

    @Transactional
    public void delete(Long monthId, Long mrpLineId) {
        MrpLine line = mrpLineRepository.findById(mrpLineId)
                .filter(m -> m.getMonth().getId().equals(monthId))
                .orElseThrow(() -> new ResourceNotFoundException("MRP line", "id", mrpLineId));
        mrpLineRepository.delete(line);
    }

    public static MrpLineResponse toResponse(MrpLine m, int plannedDays) {
        int perDay = m.perDayAllocation();
        return MrpLineResponse.builder()
                .id(m.getId())
                .unitCode(m.getUnitCode())
                .styleId(m.getStyle().getId())
                .styleNo(m.getStyle().getStyleNo())
                .vertical(m.getVertical())
                .prodGroup(m.getProdGroup())
                .changedCapacity(m.getChangedCapacity())
                .smv(m.getSmv())
                .availableMinutes(m.getAvailableMinutes())
                .efficiencyPercent(m.getEfficiencyPercent())
                .manpower(m.getManpower())
                .criticalQty(m.getCriticalQty())
                .dayPlan4Week(m.getDayPlan4Week())
                .dayPlan5Week(m.getDayPlan5Week())
                .perDayAllocation(perDay)
                .monthAllocation(perDay * plannedDays)
                .indicator(m.getIndicator())
                .build();
    }

    private static void negative(List<String> errors, String where, String column, Integer value) {
        if (value != null && value < 0) errors.add(where + ": " + column + " cannot be negative.");
    }

    private static String unit(MrpRow r) {
        String u = trim(r.getUnitCode());
        return u.toUpperCase(Locale.ROOT);
    }

    private static String trim(String s) {
        return s == null ? "" : s.trim();
    }

    private static String cut(String s, int max) {
        String t = PlanningMonthService.blankToNull(s);
        return t == null || t.length() <= max ? t : t.substring(0, max);
    }

    private static int nz(Integer v) {
        return v == null ? 0 : v;
    }
}
