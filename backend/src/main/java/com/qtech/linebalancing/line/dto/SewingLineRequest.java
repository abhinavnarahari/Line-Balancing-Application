package com.qtech.linebalancing.line.dto;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.*;

import java.math.BigDecimal;

@Getter @Setter @NoArgsConstructor @AllArgsConstructor @Builder
public class SewingLineRequest {

    @Size(max = 30, message = "Line code can be at most 30 characters")
    private String lineCode;

    @NotBlank(message = "Line name is required")
    @Size(max = 100, message = "Line name can be at most 100 characters")
    private String lineName;

    @Size(max = 40, message = "Line type can be at most 40 characters")
    private String lineType;
    @Size(max = 50, message = "Floor / location can be at most 50 characters")
    private String floor;
    @Size(max = 100, message = "Department can be at most 100 characters")
    private String department;
    @Size(max = 30, message = "Unit can be at most 30 characters")
    private String unitCode;
    @Size(max = 60, message = "Product category can be at most 60 characters")
    private String productCategory;
    @Size(max = 150, message = "Line supervisor can be at most 150 characters")
    private String supervisorName;
    @Size(max = 150, message = "IE in-charge can be at most 150 characters")
    private String ieInCharge;
    @Size(max = 150, message = "QC lead can be at most 150 characters")
    private String qcInspector;

    @Min(value = 1, message = "Workstation count must be at least 1")
    private Integer workstationCount;

    @NotNull(message = "Number of operators is required")
    @Min(value = 1, message = "Operator count must be at least 1")
    private Integer operatorCount;

    @Min(value = 0, message = "Helper count cannot be negative")
    private Integer helperCount;

    @NotNull(message = "Number of machines is required")
    @Min(value = 1, message = "Machine count must be at least 1")
    private Integer machineCount;

    @NotNull(message = "Working hours is required")
    @DecimalMin(value = "0.5", message = "Working hours must be at least 0.5")
    @DecimalMax(value = "24.0", message = "Working hours cannot exceed 24")
    private BigDecimal workingHours;

    @NotNull(message = "Capacity per day is required")
    @Min(value = 1, message = "Capacity per day must be at least 1")
    private Integer capacityPerDay;

    @DecimalMin(value = "0.00", message = "Target efficiency must be >= 0")
    @DecimalMax(value = "100.00", message = "Target efficiency must be <= 100")
    private BigDecimal targetEfficiencyPercent;

    @Size(max = 30, message = "Operational status can be at most 30 characters")
    private String operationalStatus;
    @Size(max = 100, message = "Active style can be at most 100 characters")
    private String currentStyle;
    @Size(max = 100, message = "Active bulletin can be at most 100 characters")
    private String currentBulletin;
    private Boolean active;
    private String notes;
}
