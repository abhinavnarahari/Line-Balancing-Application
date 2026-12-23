package com.qtech.linebalancing.planning.controller;

import com.qtech.linebalancing.common.response.ApiResponse;
import com.qtech.linebalancing.planning.dto.PlanningDtos.SapImportRequest;
import com.qtech.linebalancing.planning.dto.PlanningDtos.SapOutputResponse;
import com.qtech.linebalancing.planning.service.SapOutputService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/planning/sap-outputs")
@RequiredArgsConstructor
public class SapOutputController {

    private final SapOutputService service;

    @GetMapping
    public ResponseEntity<ApiResponse<List<SapOutputResponse>>> get(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return ResponseEntity.ok(ApiResponse.success(service.get(from, to)));
    }

    @PostMapping("/import")
    public ResponseEntity<ApiResponse<Map<String, Integer>>> importRows(@Valid @RequestBody SapImportRequest request) {
        return ResponseEntity.ok(ApiResponse.success("SAP output imported", Map.of("imported", service.importRows(request.getRows()))));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<ApiResponse<Void>> delete(@PathVariable Long id) {
        service.delete(id);
        return ResponseEntity.ok(ApiResponse.success("SAP row deleted", null));
    }
}
