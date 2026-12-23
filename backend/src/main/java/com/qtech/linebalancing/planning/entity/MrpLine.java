package com.qtech.linebalancing.planning.entity;

import com.qtech.linebalancing.common.audit.AuditableEntity;
import jakarta.persistence.*;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;

/** One MRP row (unit + style) for a planning month, as imported from the PPC MRP sheet. */
@Entity
@Table(name = "mrp_lines")
@Getter @Setter @NoArgsConstructor @AllArgsConstructor @Builder
public class MrpLine extends AuditableEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "month_id", nullable = false)
    private PlanningMonth month;

    @Column(name = "unit_code", nullable = false, length = 30)
    @Builder.Default
    private String unitCode = "";

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "style_id", nullable = false)
    private com.qtech.linebalancing.style.entity.Style style;

    @Column(length = 60)
    private String vertical;

    @Column(name = "prod_group", length = 30)
    private String prodGroup;

    @Column(name = "changed_capacity")
    private Integer changedCapacity;

    @Column(precision = 8, scale = 3)
    private BigDecimal smv;

    @Column(name = "available_minutes")
    private Integer availableMinutes;

    @Column(name = "efficiency_percent", precision = 6, scale = 2)
    private BigDecimal efficiencyPercent;

    private Integer manpower;

    @Column(name = "critical_qty")
    private Integer criticalQty;

    @Column(name = "day_plan_4week")
    private Integer dayPlan4Week;

    @Column(name = "day_plan_5week")
    private Integer dayPlan5Week;

    @Column(length = 255)
    private String indicator;

    /** Pieces per day the MRP asks for: the 5-week day plan, else the 4-week one */
    public int perDayAllocation() {
        if (dayPlan5Week != null && dayPlan5Week > 0) return dayPlan5Week;
        return dayPlan4Week != null ? dayPlan4Week : 0;
    }
}
