package com.qtech.linebalancing.machine.dto;

import com.qtech.linebalancing.machine.entity.Machine.MachineStatus;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.*;

@Getter @Setter @NoArgsConstructor @AllArgsConstructor @Builder
public class MachineRequest {

    @NotBlank(message = "Machine code is required")
    @Size(max = 50, message = "Machine code can be at most 50 characters")
    private String machineCode;

    @NotBlank(message = "Machine type is required")
    @Size(max = 100, message = "Machine type can be at most 100 characters")
    private String machineType;

    @Size(max = 100, message = "Brand can be at most 100 characters")
    private String brand;
    @Size(max = 100, message = "Model can be at most 100 characters")
    private String model;
    @Size(max = 100, message = "Serial number can be at most 100 characters")
    private String serialNo;
    private Long lineId;
    private MachineStatus status;
    private Integer quantity;
    private Boolean active;
}
