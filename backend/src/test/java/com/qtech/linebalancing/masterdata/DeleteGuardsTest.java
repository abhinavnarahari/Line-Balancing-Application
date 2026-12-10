package com.qtech.linebalancing.masterdata;

import com.qtech.linebalancing.common.exception.BusinessRuleException;
import com.qtech.linebalancing.line.service.SewingLineService;
import com.qtech.linebalancing.order.dto.OrderRequest;
import com.qtech.linebalancing.order.dto.OrderSizeLineRequest;
import com.qtech.linebalancing.order.entity.Order;
import com.qtech.linebalancing.order.repository.OrderRepository;
import com.qtech.linebalancing.order.service.OrderService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * UAT data-safety fixes: a line or an order that other records depend on is refused with the reason instead of being
 * deleted (the database would otherwise detach or delete those records). Requires the local PostgreSQL; rolled back.
 */
@SpringBootTest
@Transactional
class DeleteGuardsTest {

    @Autowired private SewingLineService lineService;
    @Autowired private OrderService orderService;
    @Autowired private OrderRepository orderRepository;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private jakarta.persistence.EntityManager em;

    private Long newLine(String code) {
        return jdbc.queryForObject("INSERT INTO sewing_lines (line_code, line_name) VALUES (?, ?) RETURNING id", Long.class, code, code + " name");
    }

    @Test
    void unusedLineCanStillBeDeleted() {
        Long id = newLine("ZZ-DEL-FREE");
        lineService.delete(id);
        em.flush();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sewing_lines WHERE id = ?", Long.class, id)).isZero();
    }

    @Test
    void lineUsedByAMachineIsRefusedAndKept() {
        Long id = newLine("ZZ-DEL-USED");
        jdbc.update("INSERT INTO machines (machine_code, machine_type, line_id) VALUES ('ZZ-DEL-MC', 'SNLS', ?)", id);

        assertThatThrownBy(() -> lineService.delete(id))
                .isInstanceOf(BusinessRuleException.class)
                .hasMessageContaining("1 machine")
                .hasMessageContaining("Deactivate");
        assertThat(jdbc.queryForObject("SELECT line_id FROM machines WHERE machine_code = 'ZZ-DEL-MC'", Long.class)).isEqualTo(id);
    }

    private Order newOrder() {
        Long styleId = jdbc.queryForObject("INSERT INTO styles (style_no) VALUES ('ZZ-DEL-STYLE') RETURNING id", Long.class);
        Long sizeId = jdbc.queryForObject("INSERT INTO sizes (code, label) VALUES ('ZZD', 'ZZ D') RETURNING id", Long.class);
        OrderSizeLineRequest line = new OrderSizeLineRequest();
        line.setSizeId(sizeId);
        line.setQuantity(100);
        OrderRequest r = new OrderRequest();
        r.setStyleId(styleId);
        r.setOrderType(Order.OrderType.SINGLE_COLOR);
        r.setColor("Navy");
        r.setOrderDate(LocalDate.now());
        r.setDeliveryDate(LocalDate.now().plusDays(20));
        r.setSizeLines(List.of(line));
        var created = orderService.create(r);
        return orderRepository.findById(created.getId()).orElseThrow();
    }

    @Test
    void orderWithoutPlanningCanStillBeDeleted() {
        Order order = newOrder();
        orderService.delete(order.getId());
        assertThat(orderRepository.existsById(order.getId())).isFalse();
    }

    @Test
    void orderWithACapacityPlanIsRefusedAndThePlanIsKept() {
        Order order = newOrder();
        jdbc.update("INSERT INTO capacity_plans (plan_code, order_id, order_quantity, target_hourly_output) VALUES ('ZZ-CAP-DEL', ?, 100, 10)",
                order.getId());

        assertThatThrownBy(() -> orderService.delete(order.getId()))
                .isInstanceOf(BusinessRuleException.class)
                .hasMessageContaining("1 capacity plan")
                .hasMessageContaining("ON_HOLD");
        assertThat(orderRepository.existsById(order.getId())).isTrue();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM capacity_plans WHERE plan_code = 'ZZ-CAP-DEL'", Long.class)).isEqualTo(1);
    }
}
