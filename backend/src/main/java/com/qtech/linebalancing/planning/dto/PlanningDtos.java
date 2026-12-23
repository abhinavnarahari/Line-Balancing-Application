package com.qtech.linebalancing.planning.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

/** Request / response shapes of the monthly planning module. */
public final class PlanningDtos {

    private PlanningDtos() {
    }

    /* ── Planning month & calendar ─────────────────────────────────────────── */

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class HolidayDto {
        @NotNull(message = "Holiday date is required")
        private LocalDate date;
        @Size(max = 150, message = "Holiday description can be at most 150 characters")
        private String description;
    }

    @Data @NoArgsConstructor @AllArgsConstructor
    public static class MonthRequest {
        @NotBlank(message = "Month code is required (e.g. M10)")
        @Size(max = 20, message = "Month code can be at most 20 characters")
        private String code;
        @Size(max = 100, message = "Name can be at most 100 characters")
        private String name;
        @NotNull(message = "Start date is required")
        private LocalDate startDate;
        @NotNull(message = "End date is required")
        private LocalDate endDate;
        @Min(value = 1, message = "Planned days must be at least 1")
        private Integer plannedDays;
        private Boolean sundayOff;
        @DecimalMin(value = "0", message = "Over-plan % cannot be negative")
        @DecimalMax(value = "50", message = "Over-plan % can be at most 50")
        private BigDecimal overPlanPercent;
        @Pattern(regexp = "DRAFT|ACTIVE|CLOSED", message = "Status must be DRAFT, ACTIVE or CLOSED")
        private String status;
        private String notes;
        @Valid
        private List<HolidayDto> holidays = new ArrayList<>();
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class MonthResponse {
        private Long id;
        private String code;
        private String name;
        private LocalDate startDate;
        private LocalDate endDate;
        private Integer plannedDaysOverride;
        /** Planned days used for the allocation: the override, else the working-day count */
        private int plannedDays;
        private int workingDays;
        private int calendarDays;
        private boolean sundayOff;
        private BigDecimal overPlanPercent;
        private String status;
        private String notes;
        private List<HolidayDto> holidays;
        private List<LocalDate> workingDates;
        private long mrpLineCount;
        /** Pieces per day × planned days, summed over the MRP rows */
        private long mrpAllocation;
        private long planEntryCount;
        private long plannedQuantity;
    }

    /* ── MRP ───────────────────────────────────────────────────────────────── */

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class MrpRow {
        /** Excel row number, for error messages */
        private Integer rowNumber;
        @Size(max = 30, message = "Unit can be at most 30 characters")
        private String unitCode;
        private String styleNo;
        private String vertical;
        private String prodGroup;
        private Integer changedCapacity;
        private BigDecimal smv;
        private Integer availableMinutes;
        private BigDecimal efficiencyPercent;
        private Integer manpower;
        private Integer criticalQty;
        private Integer dayPlan4Week;
        private Integer dayPlan5Week;
        private String indicator;
    }

    @Data @NoArgsConstructor @AllArgsConstructor
    public static class MrpImportRequest {
        @NotEmpty(message = "The file has no MRP rows")
        @Valid
        private List<MrpRow> rows = new ArrayList<>();
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class MrpImportResult {
        private int imported;
        private List<String> units;
        private int replaced;
        private List<String> createdStyles;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class MrpLineResponse {
        private Long id;
        private String unitCode;
        private Long styleId;
        private String styleNo;
        private String vertical;
        private String prodGroup;
        private Integer changedCapacity;
        private BigDecimal smv;
        private Integer availableMinutes;
        private BigDecimal efficiencyPercent;
        private Integer manpower;
        private Integer criticalQty;
        private Integer dayPlan4Week;
        private Integer dayPlan5Week;
        private int perDayAllocation;
        /** perDay × planned days */
        private int monthAllocation;
        private String indicator;
    }

    /* ── Line × date production plan ───────────────────────────────────────── */

    @Data @NoArgsConstructor @AllArgsConstructor
    public static class SuggestRequest {
        /** Plan only this unit's MRP rows and lines (blank = all) */
        private String unitCode;
        /** Keep cells the IE edited (default true) */
        private Boolean keepManual;
        /** Lower output on the first two days of a new style on a line (default true) */
        private Boolean rampUp;
        /** Re-plan from this date; earlier days keep their plan (default: today when the month has started, else its start) */
        private LocalDate fromDate;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class Shortfall {
        private String unitCode;
        private String styleNo;
        private int required;
        private int planned;
        private String reason;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class SuggestResult {
        private int entriesCreated;
        private int linesUsed;
        private int keptManualEntries;
        /** Planned cells before fromDate, left as they were */
        private int keptPastEntries;
        private LocalDate fromDate;
        private List<Shortfall> shortfalls;
    }

    @Data @NoArgsConstructor @AllArgsConstructor
    public static class PlanCellRequest {
        @NotNull(message = "Line is required")
        private Long lineId;
        @NotNull(message = "Style is required")
        private Long styleId;
        @NotNull(message = "Date is required")
        private LocalDate date;
        @NotNull(message = "Quantity is required")
        @Min(value = 0, message = "Quantity cannot be negative")
        private Integer quantity;
        private Boolean changeover;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class PlanEntryResponse {
        private Long id;
        private Long lineId;
        private Long styleId;
        private String styleNo;
        private LocalDate date;
        private int quantity;
        private boolean changeover;
        private boolean manual;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class PlanLine {
        private Long id;
        private String lineCode;
        private String lineName;
        private String unitCode;
        private String productCategory;
        private String supervisorName;
        private Integer operatorCount;
        private Integer helperCount;
        private Integer capacityPerDay;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class PlanGridResponse {
        private MonthResponse month;
        private List<PlanLine> lines;
        private List<PlanEntryResponse> entries;
        private List<MrpLineResponse> mrp;
        /** Pieces per day each line can make of each MRP style (tailors × shift minutes × efficiency ÷ SMV) */
        private List<PlanCapacity> capacities;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class PlanCapacity {
        private Long lineId;
        private Long styleId;
        private Integer perDay;
    }

    /** Fills one line + style with the same quantity on every working day of a date range (0 removes the cells) */
    @Data @NoArgsConstructor @AllArgsConstructor
    public static class PlanFillRequest {
        @NotNull(message = "Line is required")
        private Long lineId;
        @NotNull(message = "Style is required")
        private Long styleId;
        @NotNull(message = "From date is required")
        private LocalDate fromDate;
        @NotNull(message = "To date is required")
        private LocalDate toDate;
        @NotNull(message = "Quantity is required")
        @Min(value = 0, message = "Quantity cannot be negative")
        @Max(value = 100000, message = "Quantity per day looks too large")
        private Integer quantity;
        /** Mark the first day of the range as a changeover */
        private Boolean changeoverFirstDay;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class PlanFillResult {
        private int days;
        private int saved;
        private int removed;
    }

    /* ── Fulfilment summaries ──────────────────────────────────────────────── */

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class StyleSummaryRow {
        private String unitCode;
        private Long styleId;
        private String styleNo;
        private String vertical;
        private BigDecimal smv;
        private int perDayAllocation;
        /** perDay × planned days */
        private int allocation;
        /** Sum of the line plan */
        private int productionPlan;
        /** productionPlan ÷ allocation, % */
        private Double demandVsPlanPercent;
        /** perDay × worked days */
        private int mtdPlan;
        private int actual;
        /** actual ÷ MTD plan, % */
        private Double againstPlanPercent;
        /** actual ÷ allocation, % */
        private Double monthFulfilmentPercent;
        private Double actualPerDay;
        /** Pieces per day needed for the rest of the month to reach the allocation */
        private Double askPerDay;
        /** earned ÷ available minutes, % (days with tailors entered) */
        private Double actualEfficiencyPercent;
        private Integer sapQuantity;
        /** actual − SAP */
        private Integer sapDifference;
        private int linesPlanned;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class StyleSummaryResponse {
        private MonthResponse month;
        private LocalDate asOf;
        private int plannedDays;
        private int workedDays;
        private int balanceDays;
        private List<StyleSummaryRow> rows;
        private StyleSummaryRow total;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class LineDayCell {
        private LocalDate date;
        private Integer plan;
        private Integer actual;
        /** DAY_END (supervisor entry) or RUNS (recorded production runs) */
        private String source;
        private Integer tailors;
        private Integer helpers;
        private Double efficiencyPercent;
        private boolean changeover;
        private String remarks;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class LineSummaryRow {
        private Long lineId;
        private String lineCode;
        private String lineName;
        private String unitCode;
        private String supervisorName;
        private Long styleId;
        private String styleNo;
        private String vertical;
        private BigDecimal smv;
        private int productionPlan;
        private int tillDatePlan;
        private int actual;
        private Double averageEfficiencyPercent;
        private List<LineDayCell> days;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class LineSummaryResponse {
        private MonthResponse month;
        private LocalDate asOf;
        private int workedDays;
        private List<LineSummaryRow> rows;
    }

    /* ── Day-end line output & losses ──────────────────────────────────────── */

    @Data @NoArgsConstructor @AllArgsConstructor
    public static class LineDayOutputRequest {
        @NotNull(message = "Date is required")
        private LocalDate date;
        @NotNull(message = "Line is required")
        private Long lineId;
        @NotNull(message = "Style is required")
        private Long styleId;
        @NotNull(message = "Output is required")
        @Min(value = 0, message = "Output cannot be negative")
        private Integer outputQty;
        @Min(value = 0, message = "Tailors cannot be negative")
        private Integer tailors;
        @Min(value = 0, message = "Helpers cannot be negative")
        private Integer helpers;
        @Size(max = 255, message = "Remarks can be at most 255 characters")
        private String remarks;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class LineDayOutputRow {
        private Long id;
        private LocalDate date;
        private Long lineId;
        private String lineCode;
        private String lineName;
        private String unitCode;
        private String supervisorName;
        private Long styleId;
        private String styleNo;
        private Integer plannedQty;
        /** Finished garments worked out from the recorded production runs */
        private Integer runsQty;
        private Integer outputQty;
        private Integer tailors;
        private Integer helpers;
        private Double efficiencyPercent;
        private String remarks;
        private String enteredBy;
    }

    @Data @NoArgsConstructor @AllArgsConstructor
    public static class LossRequest {
        @NotNull(message = "Date is required")
        private LocalDate date;
        @NotNull(message = "Line is required")
        private Long lineId;
        private Long styleId;
        @NotBlank(message = "Reason is required")
        private String reason;
        @Min(value = 0, message = "Lost quantity cannot be negative")
        private Integer lostQty;
        @Min(value = 0, message = "Lost minutes cannot be negative")
        private Integer lostMinutes;
        @Size(max = 255, message = "Remarks can be at most 255 characters")
        private String remarks;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class LossResponse {
        private Long id;
        private LocalDate date;
        private Long lineId;
        private String lineCode;
        private Long styleId;
        private String styleNo;
        private String reason;
        private Integer lostQty;
        private Integer lostMinutes;
        private String remarks;
        private String enteredBy;
    }

    /* ── SAP style output ──────────────────────────────────────────────────── */

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class SapRow {
        private Integer rowNumber;
        private LocalDate date;
        private String unitCode;
        private String styleNo;
        private Integer quantity;
    }

    @Data @NoArgsConstructor @AllArgsConstructor
    public static class SapImportRequest {
        @NotEmpty(message = "The file has no SAP rows")
        private List<SapRow> rows = new ArrayList<>();
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class SapOutputResponse {
        private Long id;
        private LocalDate date;
        private String unitCode;
        private Long styleId;
        private String styleNo;
        private int quantity;
    }

    /* ── Job orders ────────────────────────────────────────────────────────── */

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class JobOrderRequest {
        private Integer rowNumber;
        @NotBlank(message = "JO number is required")
        @Size(max = 50, message = "JO number can be at most 50 characters")
        private String joNumber;
        @NotBlank(message = "Style is required")
        private String styleNo;
        private String orderNo;
        @Size(max = 30, message = "Unit can be at most 30 characters")
        private String unitCode;
        @Size(max = 50, message = "Plant can be at most 50 characters")
        private String plant;
        @Size(max = 100, message = "Material can be at most 100 characters")
        private String material;
        @Size(max = 50, message = "Order type can be at most 50 characters")
        private String orderType;
        @NotNull(message = "Quantity is required")
        @Min(value = 1, message = "Quantity must be at least 1")
        private Integer quantity;
        private LocalDate releaseDate;
        private String status;
        @Size(max = 255, message = "Remarks can be at most 255 characters")
        private String remarks;
    }

    @Data @NoArgsConstructor @AllArgsConstructor
    public static class JobOrderImportRequest {
        @NotEmpty(message = "The file has no job orders")
        @Valid
        private List<JobOrderRequest> rows = new ArrayList<>();
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class JobOrderImportResult {
        private int created;
        private int updated;
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class JobOrderResponse {
        private Long id;
        private String joNumber;
        private Long styleId;
        private String styleNo;
        private Long orderId;
        private String orderNo;
        private String unitCode;
        private String plant;
        private String material;
        private String orderType;
        private int quantity;
        private LocalDate releaseDate;
        private String status;
        private String remarks;
    }

    /* ── Release to Planned Lines & Balancing ──────────────────────────────── */

    /** One line × style of the month's plan and where it stands in Planned Lines & Balancing. */
    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class ReleaseRow {
        private Long lineId;
        private String lineCode;
        private String lineName;
        private Long styleId;
        private String styleNo;
        /** Pieces planned on the line for the style this month, and on how many days */
        private Integer plannedQty;
        private Integer plannedDays;
        private LocalDate firstDate;
        private LocalDate lastDate;
        /** Average pieces per planned day: the line plan's target */
        private Integer dailyTarget;
        private Long bulletinId;
        private String bulletinCode;
        private String bulletinStatus;
        private Long orderId;
        private String orderNo;
        private Long linePlanId;
        private String linePlanStatus;
        private Long shiftId;
        /** Quantity / target when last released */
        private Integer releasedQty;
        private Integer releasedDailyTarget;
        private String releasedBy;
        private java.time.LocalDateTime releasedAt;
        /** NOT_RELEASED, UP_TO_DATE, CHANGED (plan changed since release), NO_BULLETIN, REMOVED (no longer in the plan) */
        private String state;
        private String message;
    }

    @Data @NoArgsConstructor @AllArgsConstructor
    public static class ReleaseKey {
        @NotNull(message = "Line is required")
        private Long lineId;
        @NotNull(message = "Style is required")
        private Long styleId;
    }

    @Data @NoArgsConstructor @AllArgsConstructor
    public static class ReleaseRequest {
        /** Rows to release; empty = every row that can be released */
        @Valid
        private List<ReleaseKey> rows = new ArrayList<>();
    }

    @Data @NoArgsConstructor @AllArgsConstructor @Builder
    public static class ReleaseResult {
        private int created;
        private int updated;
        private int skipped;
        @Builder.Default
        private List<String> messages = new ArrayList<>();
        @Builder.Default
        private List<ReleaseRow> rows = new ArrayList<>();
    }
}
