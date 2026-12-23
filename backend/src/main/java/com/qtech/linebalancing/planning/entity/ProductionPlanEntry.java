package com.qtech.linebalancing.planning.entity;

import com.qtech.linebalancing.common.audit.AuditableEntity;
import jakarta.persistence.*;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;

/** Planned quantity of one style on one line on one day. */
@Entity
@Table(name = "production_plan_entries")
@Getter @Setter @NoArgsConstructor @AllArgsConstructor @Builder
public class ProductionPlanEntry extends AuditableEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "month_id", nullable = false)
    private PlanningMonth month;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "line_id", nullable = false)
    private com.qtech.linebalancing.line.entity.SewingLine line;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "style_id", nullable = false)
    private com.qtech.linebalancing.style.entity.Style style;

    @Column(name = "plan_date", nullable = false)
    private LocalDate planDate;

    @Column(name = "planned_qty", nullable = false)
    private Integer plannedQty;

    @Column(nullable = false)
    @Builder.Default
    private boolean changeover = false;

    /** The IE edited this cell; a re-suggest keeps it */
    @Column(nullable = false)
    @Builder.Default
    private boolean manual = false;
}
