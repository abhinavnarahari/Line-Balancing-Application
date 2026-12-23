package com.qtech.linebalancing.planning;

import com.qtech.linebalancing.common.exception.BusinessRuleException;
import com.qtech.linebalancing.line.entity.SewingLine;
import com.qtech.linebalancing.line.repository.SewingLineRepository;
import com.qtech.linebalancing.planning.dto.PlanningDtos.*;
import com.qtech.linebalancing.planning.repository.ProductionPlanEntryRepository;
import com.qtech.linebalancing.planning.service.*;
import com.qtech.linebalancing.style.repository.StyleRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Monthly planning: calendar, MRP import, the suggested line plan and the fulfilment figures, checked against the
 * client's Template.xlsx formulas. Requires the local PostgreSQL used by the other integration tests; all changes
 * are rolled back.
 */
@SpringBootTest
@Transactional
class MonthlyPlanningIntegrationTest {

    @Autowired private PlanningMonthService monthService;
    @Autowired private MrpService mrpService;
    @Autowired private ProductionPlanService planService;
    @Autowired private FulfilmentService fulfilmentService;
    @Autowired private LineDayOutputService outputService;
    @Autowired private SapOutputService sapService;
    @Autowired private SewingLineRepository lineRepository;
    @Autowired private StyleRepository styleRepository;
    @Autowired private ProductionPlanEntryRepository entryRepository;

    private MonthResponse month(String code, LocalDate start, LocalDate end, Integer plannedDays, HolidayDto... holidays) {
        MonthRequest r = new MonthRequest();
        r.setCode(code);
        r.setStartDate(start);
        r.setEndDate(end);
        r.setPlannedDays(plannedDays);
        r.setHolidays(new ArrayList<>(List.of(holidays)));
        return monthService.create(r);
    }

    private SewingLine line(String code, String unit, String category) {
        return lineRepository.save(SewingLine.builder().lineCode(code).lineName("Test " + code).unitCode(unit)
                .productCategory(category).operatorCount(9).helperCount(1).workingHours(new BigDecimal("8.00")).build());
    }

    private static MrpRow mrp(String unit, String style, String vertical, int perDay, String smv, String eff) {
        return MrpRow.builder().unitCode(unit).styleNo(style).vertical(vertical).smv(new BigDecimal(smv))
                .efficiencyPercent(new BigDecimal(eff)).availableMinutes(480).dayPlan5Week(perDay).build();
    }

    @Test
    void workingDaysSkipSundaysAndHolidaysAndPlannedDaysCanBeOverridden() {
        // M10 as discussed with the client: 12-Dec-2026 to 14-Jan-2027, Sankranti on 14-Jan
        MonthResponse m = month("TM10", LocalDate.of(2026, 12, 12), LocalDate.of(2027, 1, 14), 24,
                new HolidayDto(LocalDate.of(2027, 1, 14), "Sankranti"));
        assertThat(m.getCalendarDays()).isEqualTo(34);
        assertThat(m.getWorkingDays()).isEqualTo(28); // 34 − 5 Sundays − 1 holiday
        assertThat(m.getPlannedDays()).isEqualTo(24);
        assertThat(m.getWorkingDates()).doesNotContain(LocalDate.of(2026, 12, 13), LocalDate.of(2027, 1, 14));

        assertThatThrownBy(() -> month("TM11", LocalDate.of(2027, 1, 10), LocalDate.of(2027, 2, 10), null))
                .isInstanceOf(BusinessRuleException.class).hasMessageContaining("overlap");
    }

    @Test
    void mrpImportChecksEveryRowCreatesMissingStylesAndReplacesTheUnit() {
        MonthResponse m = month("TMRP", LocalDate.of(2030, 3, 1), LocalDate.of(2030, 3, 31), null);

        List<MrpRow> bad = List.of(mrp("UT9", "TST-A", "Sports", 0, "4.49", "73"), mrp("UT9", "TST-B", "Sports", 500, "4.49", "200"));
        assertThatThrownBy(() -> mrpService.importRows(m.getId(), bad))
                .isInstanceOf(BusinessRuleException.class)
                .hasMessageContaining("Nothing was imported").hasMessageContaining("no day plan").hasMessageContaining("Eff");
        assertThat(styleRepository.existsByStyleNoIgnoreCase("TST-A")).isFalse();

        MrpImportResult first = mrpService.importRows(m.getId(), List.of(
                mrp("ut9", "TST-A", "Sports", 700, "4.49", "73"), mrp("UT9", "TST-B", "Sports", 500, "4.49", "73")));
        assertThat(first.getImported()).isEqualTo(2);
        assertThat(first.getCreatedStyles()).containsExactlyInAnyOrder("TST-A", "TST-B");
        assertThat(first.getUnits()).containsExactly("UT9");

        MrpImportResult second = mrpService.importRows(m.getId(), List.of(mrp("UT9", "TST-A", "Sports", 650, "4.49", "73")));
        assertThat(second.getReplaced()).isEqualTo(2);
        assertThat(second.getCreatedStyles()).isEmpty();
        List<MrpLineResponse> rows = mrpService.getForMonth(m.getId());
        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).getPerDayAllocation()).isEqualTo(650);
        assertThat(rows.get(0).getMonthAllocation()).isEqualTo(650 * m.getPlannedDays());
    }

    @Test
    void suggestionFillsLinesSpillsOverMarksChangeoversAndKeepsEditedCells() {
        // March 2030: 31 days − 5 Sundays = 26 working days, planned 24
        MonthResponse m = month("TSUG", LocalDate.of(2030, 3, 1), LocalDate.of(2030, 3, 31), 24);
        SewingLine a = line("TPL-A", "UT9", "Sports");
        SewingLine b = line("TPL-B", "UT9", "Sports");
        SewingLine c = line("TPL-C", "UT9", "Sports");
        line("TPL-X", "UT9", "Bras"); // other category: never used for Sports styles
        mrpService.importRows(m.getId(), List.of(
                mrp("UT9", "TST-BIG", "Sports", 1500, "4.49", "73"),
                mrp("UT9", "TST-SMALL", "Sports", 695, "4.49", "73")));
        Long small = styleRepository.findAll().stream().filter(s -> s.getStyleNo().equals("TST-SMALL")).findFirst().orElseThrow().getId();

        // The IE fixes 500 pcs of the small style on line A on the first day
        LocalDate firstDay = m.getWorkingDates().get(0);
        PlanCellRequest cell = new PlanCellRequest(a.getId(), small, firstDay, 500, true);
        planService.saveCell(m.getId(), cell);

        SuggestRequest request = new SuggestRequest();
        request.setUnitCode("UT9");
        SuggestResult result = planService.suggest(m.getId(), request);
        assertThat(result.getKeptManualEntries()).isEqualTo(1);

        PlanGridResponse grid = planService.getGrid(m.getId());
        int big = grid.getEntries().stream().filter(e -> e.getStyleNo().equals("TST-BIG")).mapToInt(PlanEntryResponse::getQuantity).sum();
        assertThat(big).isEqualTo(1500 * 24); // spread over several lines
        assertThat(grid.getEntries().stream().filter(e -> e.getStyleNo().equals("TST-BIG")).map(PlanEntryResponse::getLineId).distinct())
                .hasSizeGreaterThan(1).doesNotContain(lineRepository.findByLineCode("TPL-X").orElseThrow().getId());
        // A line-day the IE edited is not planned again
        assertThat(grid.getEntries().stream().filter(e -> e.getLineId().equals(a.getId()) && e.getDate().equals(firstDay))).hasSize(1);
        // Capacity 9 tailors × 480 min × 73% ÷ 4.49 SMV = 702/day; first two days of a new style ramp up (50%, 80%)
        PlanEntryResponse firstOfB = grid.getEntries().stream().filter(e -> e.getLineId().equals(b.getId()))
                .min((x, y) -> x.getDate().compareTo(y.getDate())).orElseThrow();
        assertThat(firstOfB.isChangeover()).isTrue();
        assertThat(firstOfB.getQuantity()).isEqualTo(351);
        assertThat(grid.getEntries().stream().anyMatch(e -> e.getLineId().equals(c.getId()))).isTrue();
        // 3 lines can't make both styles in the month: the shortfall is reported, not hidden
        assertThat(result.getShortfalls()).extracting(Shortfall::getStyleNo).contains("TST-SMALL");

        // Re-suggesting replaces the suggestion but keeps the edited cell
        planService.suggest(m.getId(), request);
        assertThat(entryRepository.findByMonthId(m.getId()).stream().filter(e -> e.isManual())).hasSize(1);
        assertThat(planService.clear(m.getId(), "UT9", true)).isGreaterThan(0);
        assertThat(entryRepository.findByMonthId(m.getId())).hasSize(1);
    }

    @Test
    void reSuggestingFromALaterDateKeepsTheEarlierPlanAndTheStyleOnItsLine() {
        MonthResponse m = month("TRES", LocalDate.of(2030, 5, 1), LocalDate.of(2030, 5, 31), null);
        SewingLine a = line("TPL-R1", "UT6", null);
        line("TPL-R2", "UT6", null);
        mrpService.importRows(m.getId(), List.of(mrp("UT6", "TST-RE", "Sports", 500, "4.49", "73")));
        SuggestRequest first = new SuggestRequest();
        first.setUnitCode("UT6");
        first.setFromDate(m.getStartDate());
        planService.suggest(m.getId(), first);
        LocalDate cut = LocalDate.of(2030, 5, 15);
        int beforeCut = entryRepository.findByMonthId(m.getId()).stream()
                .filter(e -> e.getPlanDate().isBefore(cut)).mapToInt(e -> e.getPlannedQty()).sum();

        SuggestRequest again = new SuggestRequest();
        again.setUnitCode("UT6");
        again.setFromDate(cut);
        SuggestResult result = planService.suggest(m.getId(), again);
        assertThat(result.getKeptPastEntries()).isGreaterThan(0);
        var after = entryRepository.findByMonthId(m.getId());
        assertThat(after.stream().filter(e -> e.getPlanDate().isBefore(cut)).mapToInt(e -> e.getPlannedQty()).sum()).isEqualTo(beforeCut);
        // the month total still matches the MRP, and the style carries on on its line without a new changeover
        assertThat(after.stream().mapToInt(e -> e.getPlannedQty()).sum()).isEqualTo(500 * m.getPlannedDays());
        assertThat(after.stream().filter(e -> !e.getPlanDate().isBefore(cut) && e.isChangeover())).isEmpty();
        assertThat(after.stream().filter(e -> !e.getPlanDate().isBefore(cut)).map(e -> e.getLine().getId()).distinct()).containsExactly(a.getId());
    }

    @Test
    void manualFillPlansEveryWorkingDayOfTheRangeAndSuggestKeepsIt() {
        // September 2031: 1st is a Monday; 1–13 Sep has 12 working days (Sunday 7th off)
        MonthResponse m = month("TFIL", LocalDate.of(2031, 9, 1), LocalDate.of(2031, 9, 30), null);
        SewingLine a = line("TPL-F1", "UT4", null);
        line("TPL-F2", "UT4", null);
        mrpService.importRows(m.getId(), List.of(mrp("UT4", "TST-FILL", "Sports", 400, "4.49", "73")));
        Long style = styleRepository.findAll().stream().filter(s -> s.getStyleNo().equals("TST-FILL")).findFirst().orElseThrow().getId();

        // The grid tells the IE what the line can make: 9 × 480 × 73% ÷ 4.49 = 702
        PlanGridResponse grid = planService.getGrid(m.getId());
        assertThat(grid.getCapacities()).anySatisfy(c -> {
            assertThat(c.getLineId()).isEqualTo(a.getId());
            assertThat(c.getStyleId()).isEqualTo(style);
            assertThat(c.getPerDay()).isEqualTo(702);
        });

        PlanFillResult filled = planService.fill(m.getId(),
                new PlanFillRequest(a.getId(), style, LocalDate.of(2031, 9, 1), LocalDate.of(2031, 9, 13), 650, true));
        assertThat(filled.getDays()).isEqualTo(12);
        assertThat(filled.getSaved()).isEqualTo(12);
        var cells = entryRepository.findByMonthId(m.getId());
        assertThat(cells).hasSize(12).allMatch(e -> e.isManual() && e.getPlannedQty() == 650);
        assertThat(cells.stream().filter(e -> e.isChangeover()).map(e -> e.getPlanDate())).containsExactly(LocalDate.of(2031, 9, 1));

        // Suggesting the rest of the month keeps the IE's stretch as it is
        SuggestRequest request = new SuggestRequest();
        request.setUnitCode("UT4");
        request.setFromDate(m.getStartDate());
        SuggestResult result = planService.suggest(m.getId(), request);
        assertThat(result.getKeptManualEntries()).isEqualTo(12);
        assertThat(entryRepository.findByMonthId(m.getId()).stream()
                .filter(e -> e.getLine().getId().equals(a.getId()) && !e.getPlanDate().isAfter(LocalDate.of(2031, 9, 13)))
                .allMatch(e -> e.isManual() && e.getPlannedQty() == 650)).isTrue();

        // 0 clears the stretch; dates outside the month are refused
        PlanFillResult cleared = planService.fill(m.getId(),
                new PlanFillRequest(a.getId(), style, LocalDate.of(2031, 9, 1), LocalDate.of(2031, 9, 13), 0, false));
        assertThat(cleared.getRemoved()).isEqualTo(12);
        assertThatThrownBy(() -> planService.fill(m.getId(),
                new PlanFillRequest(a.getId(), style, LocalDate.of(2031, 9, 20), LocalDate.of(2031, 10, 5), 100, false)))
                .isInstanceOf(BusinessRuleException.class).hasMessageContaining("within planning month");
    }

    @Test
    void fulfilmentFollowsTheClientFormulas() {
        // April 2025, planned 24 days; style SMV 4.49, 700 pcs/day
        MonthResponse m = month("TFUL", LocalDate.of(2025, 4, 1), LocalDate.of(2025, 4, 30), 24);
        SewingLine a = line("TPL-F", "UT8", "Women's Innerwear");
        mrpService.importRows(m.getId(), List.of(mrp("UT8", "TST-77", "Women's Innerwear", 700, "4.49", "70")));
        Long style = styleRepository.findAll().stream().filter(s -> s.getStyleNo().equals("TST-77")).findFirst().orElseThrow().getId();

        outputService.save(new LineDayOutputRequest(LocalDate.of(2025, 4, 1), a.getId(), style, 733, 9, 1, null));
        outputService.save(new LineDayOutputRequest(LocalDate.of(2025, 4, 2), a.getId(), style, 700, 9, 1, "Short of 1 tailor"));
        sapService.importRows(List.of(SapRow.builder().date(LocalDate.of(2025, 4, 1)).unitCode("UT8").styleNo("TST-77").quantity(730).build()));

        StyleSummaryResponse s = fulfilmentService.styleSummary(m.getId(), LocalDate.of(2025, 4, 2), null);
        assertThat(s.getWorkedDays()).isEqualTo(2);
        assertThat(s.getBalanceDays()).isEqualTo(22);
        StyleSummaryRow row = s.getRows().get(0);
        assertThat(row.getAllocation()).isEqualTo(16800);          // 700 × 24
        assertThat(row.getMtdPlan()).isEqualTo(1400);              // 700 × 2
        assertThat(row.getActual()).isEqualTo(1433);
        assertThat(row.getAgainstPlanPercent()).isEqualTo(102.4);  // 1433 ÷ 1400
        assertThat(row.getActualPerDay()).isEqualTo(716.5);
        assertThat(row.getAskPerDay()).isEqualTo(698.5);           // (16800 − 1433) ÷ 22
        assertThat(row.getActualEfficiencyPercent()).isEqualTo(74.5); // 1433 × 4.49 ÷ (18 tailors × 480)
        assertThat(row.getSapQuantity()).isEqualTo(730);
        assertThat(row.getSapDifference()).isEqualTo(703);

        LineSummaryResponse lines = fulfilmentService.lineSummary(m.getId(), LocalDate.of(2025, 4, 2), "UT8");
        LineSummaryRow lr = lines.getRows().stream().filter(r -> r.getLineId().equals(a.getId())).findFirst().orElseThrow();
        assertThat(lr.getActual()).isEqualTo(1433);
        assertThat(lr.getDays().get(0).getEfficiencyPercent()).isEqualTo(76.2); // 733 × 4.49 ÷ (9 × 480), as in Template.xlsx
        assertThat(lr.getDays().get(0).getSource()).isEqualTo(ActualProductionService.SOURCE_DAY_END);
    }

    @Test
    void dayEndOutputRejectsFutureDatesAndNeedsTailors() {
        SewingLine a = line("TPL-D", "UT7", null);
        Long style = styleRepository.save(com.qtech.linebalancing.style.entity.Style.builder().styleNo("TST-DAY").active(true).build()).getId();
        assertThatThrownBy(() -> outputService.save(new LineDayOutputRequest(LocalDate.now().plusDays(1), a.getId(), style, 10, 5, 0, null)))
                .isInstanceOf(BusinessRuleException.class).hasMessageContaining("future");
        assertThatThrownBy(() -> outputService.save(new LineDayOutputRequest(LocalDate.now(), a.getId(), style, 10, null, 0, null)))
                .isInstanceOf(BusinessRuleException.class).hasMessageContaining("tailors");
        LineDayOutputRow saved = outputService.save(new LineDayOutputRequest(LocalDate.now(), a.getId(), style, 10, 5, 0, null));
        assertThat(saved.getOutputQty()).isEqualTo(10);
        assertThat(outputService.getDay(LocalDate.now())).anyMatch(r -> r.getLineId().equals(a.getId()) && r.getOutputQty() == 10);
    }
}
