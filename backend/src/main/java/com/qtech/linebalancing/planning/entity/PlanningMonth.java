package com.qtech.linebalancing.planning.entity;

import com.qtech.linebalancing.common.audit.AuditableEntity;
import jakarta.persistence.*;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;

/** A planning month, e.g. M10 = 12-Dec to 14-Jan. Working days = the range minus Sundays (when off) and holidays. */
@Entity
@Table(name = "planning_months")
@Getter @Setter @NoArgsConstructor @AllArgsConstructor @Builder
public class PlanningMonth extends AuditableEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 20)
    private String code;

    @Column(length = 100)
    private String name;

    @Column(name = "start_date", nullable = false)
    private LocalDate startDate;

    @Column(name = "end_date", nullable = false)
    private LocalDate endDate;

    /** Optional override of the working-day count used for the allocation (e.g. a 24-day plan in a 29-day month) */
    @Column(name = "planned_days")
    private Integer plannedDays;

    @Column(name = "sunday_off", nullable = false)
    @Builder.Default
    private boolean sundayOff = true;

    @Column(name = "over_plan_percent", nullable = false, precision = 5, scale = 2)
    @Builder.Default
    private BigDecimal overPlanPercent = BigDecimal.ZERO;

    @Column(nullable = false, length = 20)
    @Builder.Default
    private String status = "DRAFT";

    @Column(columnDefinition = "TEXT")
    private String notes;
}
