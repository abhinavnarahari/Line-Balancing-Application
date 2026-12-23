package com.qtech.linebalancing.planning.entity;

import com.qtech.linebalancing.common.audit.AuditableEntity;
import jakarta.persistence.*;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;

/** Production lost on a line for a reason outside the line (JO release, printing, cutting delays…). */
@Entity
@Table(name = "line_losses")
@Getter @Setter @NoArgsConstructor @AllArgsConstructor @Builder
public class LineLoss extends AuditableEntity {

    public static final java.util.List<String> REASONS =
            java.util.List.of("JO_RELEASE_DELAY", "PRINTING_DELAY", "CUTTING_DELAY", "MATERIAL_SHORTAGE",
                    "MACHINE_BREAKDOWN", "ABSENTEEISM", "STYLE_CHANGEOVER", "OTHER");

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "loss_date", nullable = false)
    private LocalDate lossDate;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "line_id", nullable = false)
    private com.qtech.linebalancing.line.entity.SewingLine line;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "style_id")
    private com.qtech.linebalancing.style.entity.Style style;

    @Column(nullable = false, length = 30)
    private String reason;

    @Column(name = "lost_qty")
    private Integer lostQty;

    @Column(name = "lost_minutes")
    private Integer lostMinutes;

    @Column(length = 255)
    private String remarks;

    @Column(name = "entered_by", length = 150)
    private String enteredBy;
}
