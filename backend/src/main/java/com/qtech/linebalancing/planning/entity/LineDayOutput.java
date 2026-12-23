package com.qtech.linebalancing.planning.entity;

import com.qtech.linebalancing.common.audit.AuditableEntity;
import jakarta.persistence.*;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;

/** Day-end output of one style on one line, entered by the supervisor. Overrides the recorded production runs. */
@Entity
@Table(name = "line_day_outputs")
@Getter @Setter @NoArgsConstructor @AllArgsConstructor @Builder
public class LineDayOutput extends AuditableEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "output_date", nullable = false)
    private LocalDate outputDate;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "line_id", nullable = false)
    private com.qtech.linebalancing.line.entity.SewingLine line;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "style_id", nullable = false)
    private com.qtech.linebalancing.style.entity.Style style;

    @Column(name = "output_qty", nullable = false)
    private Integer outputQty;

    private Integer tailors;

    private Integer helpers;

    @Column(length = 255)
    private String remarks;

    @Column(name = "entered_by", length = 150)
    private String enteredBy;
}
