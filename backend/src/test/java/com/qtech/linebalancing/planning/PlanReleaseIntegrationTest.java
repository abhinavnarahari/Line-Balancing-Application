package com.qtech.linebalancing.planning;

import com.qtech.linebalancing.common.exception.BusinessRuleException;
import com.qtech.linebalancing.line.entity.SewingLine;
import com.qtech.linebalancing.line.repository.SewingLineRepository;
import com.qtech.linebalancing.lineplan.entity.LinePlan;
import com.qtech.linebalancing.lineplan.repository.LinePlanRepository;
import com.qtech.linebalancing.operationbulletin.entity.OperationBulletin;
import com.qtech.linebalancing.operationbulletin.repository.OperationBulletinRepository;
import com.qtech.linebalancing.order.entity.Order;
import com.qtech.linebalancing.order.repository.OrderRepository;
import com.qtech.linebalancing.planning.dto.PlanningDtos.*;
import com.qtech.linebalancing.planning.service.MrpService;
import com.qtech.linebalancing.planning.service.PlanReleaseService;
import com.qtech.linebalancing.planning.service.PlanningMonthService;
import com.qtech.linebalancing.planning.service.ProductionPlanService;
import com.qtech.linebalancing.shift.entity.Shift;
import com.qtech.linebalancing.shift.repository.ShiftRepository;
import com.qtech.linebalancing.style.entity.Style;
import com.qtech.linebalancing.style.repository.StyleRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Release of the monthly line × date plan to Planned Lines & Balancing: one order and one draft line plan per
 * line × style, updated on re-release. Requires the local PostgreSQL used by the other integration tests; all
 * changes are rolled back.
 */
@SpringBootTest
@Transactional
class PlanReleaseIntegrationTest {

    @Autowired private PlanningMonthService monthService;
    @Autowired private MrpService mrpService;
    @Autowired private ProductionPlanService planService;
    @Autowired private PlanReleaseService releaseService;
    @Autowired private SewingLineRepository lineRepository;
    @Autowired private StyleRepository styleRepository;
    @Autowired private ShiftRepository shiftRepository;
    @Autowired private OperationBulletinRepository bulletinRepository;
    @Autowired private OrderRepository orderRepository;
    @Autowired private LinePlanRepository linePlanRepository;

    private SewingLine line(String code) {
        return lineRepository.save(SewingLine.builder().lineCode(code).lineName("Test " + code).unitCode("UT8")
                .productCategory("Sports").operatorCount(16).helperCount(1).workingHours(new BigDecimal("8.00")).build());
    }

    private Long styleId(String styleNo) {
        return styleRepository.findAll().stream().filter(s -> s.getStyleNo().equals(styleNo)).findFirst().orElseThrow().getId();
    }

    private ReleaseRow row(List<ReleaseRow> rows, Long lineId, Long styleId) {
        return rows.stream().filter(r -> r.getLineId().equals(lineId) && r.getStyleId().equals(styleId)).findFirst().orElseThrow();
    }

    @Test
    void releaseCreatesAnOrderAndDraftPlanPerLineStyleAndUpdatesThemOnReRelease() {
        // October 2031: the 1st is a Wednesday; Sundays 5, 12, 19, 26
        MonthRequest mr = new MonthRequest();
        mr.setCode("TREL");
        mr.setStartDate(LocalDate.of(2031, 10, 1));
        mr.setEndDate(LocalDate.of(2031, 10, 31));
        mr.setHolidays(new ArrayList<>());
        MonthResponse m = monthService.create(mr);
        SewingLine a = line("TRL-A");
        SewingLine b = line("TRL-B");
        mrpService.importRows(m.getId(), List.of(
                MrpRow.builder().unitCode("UT8").styleNo("TRL-1").vertical("Sports").smv(new BigDecimal("4.76"))
                        .efficiencyPercent(new BigDecimal("65")).availableMinutes(480).dayPlan5Week(1000).build(),
                MrpRow.builder().unitCode("UT8").styleNo("TRL-2").vertical("Sports").smv(new BigDecimal("4.49"))
                        .efficiencyPercent(new BigDecimal("73")).availableMinutes(480).dayPlan5Week(300).build()));
        Long s1 = styleId("TRL-1");
        Long s2 = styleId("TRL-2");

        // Line A: TRL-1 on 1–10 Oct (9 working days × 600), then TRL-2 on 13–15 Oct; line B: TRL-1 on 1–4 Oct
        planService.fill(m.getId(), new PlanFillRequest(a.getId(), s1, LocalDate.of(2031, 10, 1), LocalDate.of(2031, 10, 10), 600, true));
        planService.fill(m.getId(), new PlanFillRequest(a.getId(), s2, LocalDate.of(2031, 10, 13), LocalDate.of(2031, 10, 15), 400, true));
        planService.fill(m.getId(), new PlanFillRequest(b.getId(), s1, LocalDate.of(2031, 10, 1), LocalDate.of(2031, 10, 4), 700, true));

        shiftRepository.save(Shift.builder().shiftCode("TRLS").shiftName("Test shift").startTime(LocalTime.of(9, 0))
                .endTime(LocalTime.of(17, 0)).breakDurationMinutes(60).build());
        Style style1 = styleRepository.findById(s1).orElseThrow();
        OperationBulletin bulletin = bulletinRepository.save(OperationBulletin.builder().bulletinCode("OB-TRL-1")
                .name("Test bulletin").status(OperationBulletin.Status.PUBLISHED).styles(new java.util.HashSet<>(Set.of(style1))).build());

        List<ReleaseRow> preview = releaseService.preview(m.getId());
        assertThat(preview).hasSize(3);
        assertThat(row(preview, a.getId(), s1).getState()).isEqualTo("NOT_RELEASED");
        assertThat(row(preview, a.getId(), s1).getPlannedQty()).isEqualTo(5400);
        assertThat(row(preview, a.getId(), s1).getDailyTarget()).isEqualTo(600);
        assertThat(row(preview, a.getId(), s1).getBulletinId()).isEqualTo(bulletin.getId());
        assertThat(row(preview, a.getId(), s2).getState()).isEqualTo("NO_BULLETIN");

        // Release everything: the two TRL-1 rows go, TRL-2 has no bulletin and is skipped with a reason
        ReleaseResult first = releaseService.release(m.getId(), new ReleaseRequest());
        assertThat(first.getCreated()).isEqualTo(2);
        assertThat(first.getSkipped()).isEqualTo(1);
        assertThat(first.getMessages()).anyMatch(s -> s.contains("TRL-2") && s.contains("no operation bulletin"));

        ReleaseRow ra = row(first.getRows(), a.getId(), s1);
        assertThat(ra.getState()).isEqualTo("UP_TO_DATE");
        assertThat(ra.getOrderNo()).isEqualTo("TREL-TRL-1-TRL-A");
        Order order = orderRepository.findById(ra.getOrderId()).orElseThrow();
        assertThat(order.getTotalQuantity()).isEqualTo(5400);
        assertThat(order.getStyle().getId()).isEqualTo(s1);
        assertThat(order.getOrderDate()).isEqualTo(LocalDate.of(2031, 10, 1));
        assertThat(order.getDeliveryDate()).isEqualTo(LocalDate.of(2031, 10, 10));
        LinePlan plan = linePlanRepository.findById(ra.getLinePlanId()).orElseThrow();
        assertThat(plan.getStatus()).isEqualTo("draft");
        assertThat(plan.getLine().getId()).isEqualTo(a.getId());
        assertThat(plan.getTargetOutput()).isEqualTo(600);
        assertThat(plan.getPlannedEfficiency()).isEqualTo(65.0);
        assertThat(plan.getShift()).isNotNull();
        ReleaseRow rb = row(first.getRows(), b.getId(), s1);
        assertThat(orderRepository.findById(rb.getOrderId()).orElseThrow().getTotalQuantity()).isEqualTo(2800);

        // Nothing changed: releasing again touches nothing
        ReleaseResult again = releaseService.release(m.getId(), new ReleaseRequest());
        assertThat(again.getCreated()).isZero();
        assertThat(again.getUpdated()).isZero();

        // The IE released line A's plan to the floor, then the monthly plan changed: re-release updates the order and
        // target, keeps the same plan and its status
        plan.setStatus("active");
        linePlanRepository.save(plan);
        planService.saveCell(m.getId(), new PlanCellRequest(a.getId(), s1, LocalDate.of(2031, 10, 11), 600, false));
        assertThat(row(releaseService.preview(m.getId()), a.getId(), s1).getState()).isEqualTo("CHANGED");

        ReleaseResult second = releaseService.release(m.getId(),
                new ReleaseRequest(new ArrayList<>(List.of(new ReleaseKey(a.getId(), s1)))));
        assertThat(second.getUpdated()).isEqualTo(1);
        assertThat(second.getCreated()).isZero();
        Order updated = orderRepository.findById(ra.getOrderId()).orElseThrow();
        assertThat(updated.getTotalQuantity()).isEqualTo(6000);
        assertThat(updated.getDeliveryDate()).isEqualTo(LocalDate.of(2031, 10, 11));
        LinePlan samePlan = linePlanRepository.findById(ra.getLinePlanId()).orElseThrow();
        assertThat(samePlan.getStatus()).isEqualTo("active");
        assertThat(row(second.getRows(), a.getId(), s1).getState()).isEqualTo("UP_TO_DATE");

        // A row that isn't in the plan can't be released
        assertThatThrownBy(() -> releaseService.release(m.getId(),
                new ReleaseRequest(new ArrayList<>(List.of(new ReleaseKey(b.getId(), s2))))))
                .isInstanceOf(BusinessRuleException.class).hasMessageContaining("nothing planned");
    }
}
