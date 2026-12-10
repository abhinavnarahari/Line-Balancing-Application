package com.qtech.linebalancing.linedesign.dto;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.util.List;

@Data
public class LineDesignRequest {

    private String designCode;

    private Long capacityPlanId;

    @NotNull(message = "Order ID is required")
    private Long orderId;

    private Long bulletinId;
    private Long lineId;
    private Long shiftId;

    @Min(value = 1, message = "Workstations must be at least 1")
    private Integer totalWorkstations = 1;
    @Min(value = 1, message = "Sewing operators must be at least 1")
    private Integer totalOperators = 1;
    @Min(value = 0, message = "Helpers cannot be negative")
    private Integer totalHelpers = 0;
    @Min(value = 0, message = "QC cannot be negative")
    private Integer totalQc = 0;
    @Min(value = 0, message = "Machines cannot be negative")
    private Integer totalMachines = 0;

    @NotNull(message = "Target hourly output is required")
    @Min(value = 1, message = "Target hourly output must be at least 1")
    private Integer targetHourlyOutput;

    private Double plannedEfficiency = 80.0;
    private Double designedPitchSecs;
    private Double lineBalanceEfficiency;
    private String strategyName;
    private String stationAllocations;
    private String workstationsJson;

    private String status = "DRAFT"; // DRAFT, BALANCED, APPROVED, RELEASED, ACTIVE, CLOSED
    private Integer version = 1;

    private String createdBy;
    private String approvedBy;
    private String releasedBy;

    private List<LineDesignMachineRequest> machines;

    @Data
    public static class LineDesignMachineRequest {
        private String machineType;
        private Integer requiredQty;
        private Integer availableQty;
        private String notes;
    }
}
