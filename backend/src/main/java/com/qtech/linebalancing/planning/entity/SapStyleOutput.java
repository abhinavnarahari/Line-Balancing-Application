package com.qtech.linebalancing.planning.entity;

import com.qtech.linebalancing.common.audit.AuditableEntity;
import jakarta.persistence.*;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;

/** Style-wise output reported by SAP for a day (SAP has no line split). */
@Entity
@Table(name = "sap_style_outputs")
@Getter @Setter @NoArgsConstructor @AllArgsConstructor @Builder
public class SapStyleOutput extends AuditableEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "output_date", nullable = false)
    private LocalDate outputDate;

    @Column(name = "unit_code", nullable = false, length = 30)
    @Builder.Default
    private String unitCode = "";

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "style_id", nullable = false)
    private com.qtech.linebalancing.style.entity.Style style;

    @Column(nullable = false)
    private Integer quantity;
}
