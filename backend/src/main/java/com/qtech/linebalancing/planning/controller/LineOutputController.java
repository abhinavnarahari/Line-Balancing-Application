package com.qtech.linebalancing.planning.controller;

import com.qtech.linebalancing.common.response.ApiResponse;
import com.qtech.linebalancing.planning.dto.PlanningDtos.*;
import com.qtech.linebalancing.planning.entity.LineLoss;
import com.qtech.linebalancing.planning.service.LineDayOutputService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;

/** Day-end line output and production losses. Supervisors may write here (see SecurityConfig). */
@RestController
@RequestMapping("/api/line-outputs")
@RequiredArgsConstructor
public class LineOutputController {

    private final LineDayOutputService service;

    @GetMapping
    public ResponseEntity<ApiResponse<List<LineDayOutputRow>>> getDay(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return ResponseEntity.ok(ApiResponse.success(service.getDay(date)));
    }

    @PutMapping
    public ResponseEntity<ApiResponse<LineDayOutputRow>> save(@Valid @RequestBody LineDayOutputRequest request) {
        return ResponseEntity.ok(ApiResponse.success("Day-end output saved", service.save(request)));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<ApiResponse<Void>> delete(@PathVariable Long id) {
        service.delete(id);
        return ResponseEntity.ok(ApiResponse.success("Day-end output removed", null));
    }

    @GetMapping("/losses")
    public ResponseEntity<ApiResponse<List<LossResponse>>> getLosses(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return ResponseEntity.ok(ApiResponse.success(service.getLosses(from, to)));
    }

    @GetMapping("/loss-reasons")
    public ResponseEntity<ApiResponse<List<String>>> getLossReasons() {
        return ResponseEntity.ok(ApiResponse.success(LineLoss.REASONS));
    }

    @PostMapping("/losses")
    public ResponseEntity<ApiResponse<LossResponse>> saveLoss(@Valid @RequestBody LossRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(ApiResponse.success("Loss recorded", service.saveLoss(request)));
    }

    @DeleteMapping("/losses/{id}")
    public ResponseEntity<ApiResponse<Void>> deleteLoss(@PathVariable Long id) {
        service.deleteLoss(id);
        return ResponseEntity.ok(ApiResponse.success("Loss removed", null));
    }
}
