package com.qtech.linebalancing.planning.entity;

import com.qtech.linebalancing.common.audit.AuditableEntity;
import jakarta.persistence.*;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;

/** A job order (JO) released to production, tracked from release through cutting/printing to the supermarket and line. */
@Entity
@Table(name = "job_orders")
@Getter @Setter @NoArgsConstructor @AllArgsConstructor @Builder
public class JobOrder extends AuditableEntity {

    public static final java.util.List<String> STATUSES =
            java.util.List.of("RELEASED", "CUT", "PRINTED", "IN_SUPERMARKET", "ISSUED_TO_LINE", "COMPLETED");

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "jo_number", nullable = false, length = 50)
    private String joNumber;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "style_id", nullable = false)
    private com.qtech.linebalancing.style.entity.Style style;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "order_id")
    private com.qtech.linebalancing.order.entity.Order order;

    @Column(name = "unit_code", length = 30)
    private String unitCode;

    @Column(length = 50)
    private String plant;

    @Column(length = 100)
    private String material;

    @Column(name = "order_type", length = 50)
    private String orderType;

    @Column(nullable = false)
    private Integer quantity;

    @Column(name = "release_date")
    private LocalDate releaseDate;

    @Column(nullable = false, length = 20)
    @Builder.Default
    private String status = "RELEASED";

    @Column(length = 255)
    private String remarks;
}
