package com.qtech.linebalancing.masterdata;

import com.qtech.linebalancing.common.exception.BusinessRuleException;
import com.qtech.linebalancing.lineplan.dto.LinePlanRequest;
import com.qtech.linebalancing.lineplan.entity.LinePlan;
import com.qtech.linebalancing.lineplan.repository.LinePlanRepository;
import com.qtech.linebalancing.lineplan.service.LinePlanService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assumptions.assumeThat;

/** UAT: one person can't be on two lines' released plans. Requires the local PostgreSQL; rolled back. */
@SpringBootTest
@Transactional
class LinePlanDoubleBookingTest {

    @Autowired private LinePlanService linePlanService;
    @Autowired private LinePlanRepository linePlanRepository;
    @Autowired private JdbcTemplate jdbc;

    @Test
    void operatorOnAnotherOrdersReleasedPlanIsRefused() {
        // Any released plan with an operator on it
        LinePlan released = linePlanRepository.findAll().stream()
                .filter(p -> "active".equals(p.getStatus()) && p.getAssignments().stream().anyMatch(a -> a.getOperator() != null))
                .findFirst().orElse(null);
        assumeThat(released).isNotNull();
        Long busyOperator = released.getAssignments().stream().filter(a -> a.getOperator() != null)
                .findFirst().orElseThrow().getOperator().getId();
        var anyOp = released.getAssignments().get(0).getOperation();

        // A new order (no plan yet) trying to use the same person
        Long styleId = jdbc.queryForObject("INSERT INTO styles (style_no) VALUES ('ZZ-DBL-STYLE') RETURNING id", Long.class);
        Long otherOrder = jdbc.queryForObject("""
                INSERT INTO orders (order_no, style_id, color, total_quantity, order_date, delivery_date, status)
                VALUES ('ZZ-DBL-ORDER', ?, 'Navy', 10, CURRENT_DATE, CURRENT_DATE + 30, 'PLANNED') RETURNING id""", Long.class, styleId);
        Long shiftId = jdbc.queryForObject("SELECT id FROM shifts ORDER BY id LIMIT 1", Long.class);

        LinePlanRequest.LinePlanAssignmentRequest a = new LinePlanRequest.LinePlanAssignmentRequest();
        a.setOperationId(anyOp.getId());
        a.setOperatorId(busyOperator);
        LinePlanRequest req = new LinePlanRequest();
        req.setOrderId(otherOrder);
        req.setShiftId(shiftId);
        req.setAssignments(List.of(a));

        assertThatThrownBy(() -> linePlanService.savePlan(req))
                .isInstanceOf(BusinessRuleException.class)
                .hasMessageContaining("can't work two lines");
    }
}
