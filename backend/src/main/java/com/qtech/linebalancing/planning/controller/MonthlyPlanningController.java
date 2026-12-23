package com.qtech.linebalancing.planning.controller;

import com.qtech.linebalancing.common.response.ApiResponse;
import com.qtech.linebalancing.planning.dto.PlanningDtos.*;
import com.qtech.linebalancing.planning.service.*;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

/** Planning months, MRP, the line × date plan and fulfilment summaries. Reads: all roles; writes: planners. */
@RestController
@RequestMapping("/api/planning/months")
@RequiredArgsConstructor
public class MonthlyPlanningController {

    private final PlanningMonthService monthService;
    private final MrpService mrpService;
    private final ProductionPlanService planService;
    private final FulfilmentService fulfilmentService;
    private final com.qtech.linebalancing.planning.service.PlanReleaseService releaseService;

    @GetMapping
    public ResponseEntity<ApiResponse<List<MonthResponse>>> getAll() {
        return ResponseEntity.ok(ApiResponse.success(monthService.getAll()));
    }

    @GetMapping("/{id}")
    public ResponseEntity<ApiResponse<MonthResponse>> getById(@PathVariable Long id) {
        return ResponseEntity.ok(ApiResponse.success(monthService.getById(id)));
    }

    @PostMapping
    public ResponseEntity<ApiResponse<MonthResponse>> create(@Valid @RequestBody MonthRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(ApiResponse.success("Planning month created", monthService.create(request)));
    }

    @PutMapping("/{id}")
    public ResponseEntity<ApiResponse<MonthResponse>> update(@PathVariable Long id, @Valid @RequestBody MonthRequest request) {
        return ResponseEntity.ok(ApiResponse.success("Planning month updated", monthService.update(id, request)));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<ApiResponse<Void>> delete(@PathVariable Long id) {
        monthService.delete(id);
        return ResponseEntity.ok(ApiResponse.success("Planning month deleted", null));
    }

    @GetMapping("/{id}/mrp")
    public ResponseEntity<ApiResponse<List<MrpLineResponse>>> getMrp(@PathVariable Long id) {
        return ResponseEntity.ok(ApiResponse.success(mrpService.getForMonth(id)));
    }

    @PostMapping("/{id}/mrp/import")
    public ResponseEntity<ApiResponse<MrpImportResult>> importMrp(@PathVariable Long id, @Valid @RequestBody MrpImportRequest request) {
        return ResponseEntity.ok(ApiResponse.success("MRP imported", mrpService.importRows(id, request.getRows())));
    }

    @DeleteMapping("/{id}/mrp/{mrpLineId}")
    public ResponseEntity<ApiResponse<Void>> deleteMrpLine(@PathVariable Long id, @PathVariable Long mrpLineId) {
        mrpService.delete(id, mrpLineId);
        return ResponseEntity.ok(ApiResponse.success("MRP row deleted", null));
    }

    @GetMapping("/{id}/plan")
    public ResponseEntity<ApiResponse<PlanGridResponse>> getPlan(@PathVariable Long id) {
        return ResponseEntity.ok(ApiResponse.success(planService.getGrid(id)));
    }

    @PostMapping("/{id}/plan/suggest")
    public ResponseEntity<ApiResponse<SuggestResult>> suggest(@PathVariable Long id, @RequestBody(required = false) SuggestRequest request) {
        return ResponseEntity.ok(ApiResponse.success("Plan suggested", planService.suggest(id, request != null ? request : new SuggestRequest())));
    }

    @PutMapping("/{id}/plan/cells")
    public ResponseEntity<ApiResponse<PlanEntryResponse>> saveCell(@PathVariable Long id, @Valid @RequestBody PlanCellRequest request) {
        return ResponseEntity.ok(ApiResponse.success("Plan updated", planService.saveCell(id, request)));
    }

    @PutMapping("/{id}/plan/rows")
    public ResponseEntity<ApiResponse<PlanFillResult>> fillRow(@PathVariable Long id, @Valid @RequestBody PlanFillRequest request) {
        return ResponseEntity.ok(ApiResponse.success("Plan updated", planService.fill(id, request)));
    }

    @DeleteMapping("/{id}/plan")
    public ResponseEntity<ApiResponse<Map<String, Integer>>> clearPlan(@PathVariable Long id,
                                                                     @RequestParam(required = false) String unitCode,
                                                                     @RequestParam(defaultValue = "false") boolean onlySuggested) {
        return ResponseEntity.ok(ApiResponse.success("Plan cleared", Map.of("deleted", planService.clear(id, unitCode, onlySuggested))));
    }

    @GetMapping("/{id}/style-summary")
    public ResponseEntity<ApiResponse<StyleSummaryResponse>> styleSummary(@PathVariable Long id,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate asOf,
            @RequestParam(required = false) String unitCode) {
        return ResponseEntity.ok(ApiResponse.success(fulfilmentService.styleSummary(id, asOf, unitCode)));
    }

    @GetMapping("/{id}/line-summary")
    public ResponseEntity<ApiResponse<LineSummaryResponse>> lineSummary(@PathVariable Long id,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate asOf,
            @RequestParam(required = false) String unitCode) {
        return ResponseEntity.ok(ApiResponse.success(fulfilmentService.lineSummary(id, asOf, unitCode)));
    }

    /* ── Release to Planned Lines & Balancing ── */

    @GetMapping("/{id}/release")
    public ResponseEntity<ApiResponse<List<com.qtech.linebalancing.planning.dto.PlanningDtos.ReleaseRow>>> releasePreview(@PathVariable Long id) {
        return ResponseEntity.ok(ApiResponse.success(releaseService.preview(id)));
    }

    @PostMapping("/{id}/release")
    public ResponseEntity<ApiResponse<com.qtech.linebalancing.planning.dto.PlanningDtos.ReleaseResult>> release(
            @PathVariable Long id,
            @Valid @RequestBody(required = false) com.qtech.linebalancing.planning.dto.PlanningDtos.ReleaseRequest request) {
        var result = releaseService.release(id, request);
        String msg = result.getCreated() + " created, " + result.getUpdated() + " updated"
                + (result.getSkipped() > 0 ? ", " + result.getSkipped() + " skipped" : "");
        return ResponseEntity.ok(ApiResponse.success(msg, result));
    }
}
