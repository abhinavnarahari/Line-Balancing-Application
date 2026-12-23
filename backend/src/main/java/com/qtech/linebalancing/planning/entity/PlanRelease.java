package com.qtech.linebalancing.planning.entity;

import com.qtech.linebalancing.common.audit.AuditableEntity;
import com.qtech.linebalancing.line.entity.SewingLine;
import com.qtech.linebalancing.lineplan.entity.LinePlan;
import com.qtech.linebalancing.order.entity.Order;
import com.qtech.linebalancing.style.entity.Style;
import jakarta.persistence.*;
import lombok.*;

/** A line × style of a planning month released to Planned Lines & Balancing: the order and line plan made for it. */
@Entity
@Table(name = "planning_releases")
@Getter @Setter @NoArgsConstructor @AllArgsConstructor @Builder
public class PlanRelease extends AuditableEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "month_id", nullable = false)
    private PlanningMonth month;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "line_id", nullable = false)
    private SewingLine line;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "style_id", nullable = false)
    private Style style;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "order_id", nullable = false)
    private Order order;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "line_plan_id")
    private LinePlan linePlan;

    /** Month quantity on the line when last released (the order quantity). */
    @Column(name = "released_qty", nullable = false)
    @Builder.Default
    private Integer releasedQty = 0;

    /** Average pieces per planned day when last released (the line plan's target). */
    @Column(name = "daily_target", nullable = false)
    @Builder.Default
    private Integer dailyTarget = 0;

    @Column(name = "released_by", length = 150)
    private String releasedBy;
}
