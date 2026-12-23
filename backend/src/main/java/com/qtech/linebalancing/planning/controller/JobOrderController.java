package com.qtech.linebalancing.planning.controller;

import com.qtech.linebalancing.common.response.ApiResponse;
import com.qtech.linebalancing.planning.dto.PlanningDtos.*;
import com.qtech.linebalancing.planning.entity.JobOrder;
import com.qtech.linebalancing.planning.service.JobOrderService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/planning/job-orders")
@RequiredArgsConstructor
public class JobOrderController {

    private final JobOrderService service;

    @GetMapping
    public ResponseEntity<ApiResponse<List<JobOrderResponse>>> getAll() {
        return ResponseEntity.ok(ApiResponse.success(service.getAll()));
    }

    @GetMapping("/statuses")
    public ResponseEntity<ApiResponse<List<String>>> getStatuses() {
        return ResponseEntity.ok(ApiResponse.success(JobOrder.STATUSES));
    }

    @PostMapping
    public ResponseEntity<ApiResponse<JobOrderResponse>> create(@Valid @RequestBody JobOrderRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(ApiResponse.success("Job order created", service.create(request)));
    }

    @PutMapping("/{id}")
    public ResponseEntity<ApiResponse<JobOrderResponse>> update(@PathVariable Long id, @Valid @RequestBody JobOrderRequest request) {
        return ResponseEntity.ok(ApiResponse.success("Job order updated", service.update(id, request)));
    }

    @PatchMapping("/{id}/status")
    public ResponseEntity<ApiResponse<JobOrderResponse>> updateStatus(@PathVariable Long id, @RequestBody Map<String, String> body) {
        return ResponseEntity.ok(ApiResponse.success("Job order status updated", service.updateStatus(id, body.get("status"))));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<ApiResponse<Void>> delete(@PathVariable Long id) {
        service.delete(id);
        return ResponseEntity.ok(ApiResponse.success("Job order deleted", null));
    }

    @PostMapping("/import")
    public ResponseEntity<ApiResponse<JobOrderImportResult>> importRows(@Valid @RequestBody JobOrderImportRequest request) {
        return ResponseEntity.ok(ApiResponse.success("Job orders imported", service.importRows(request.getRows())));
    }
}
