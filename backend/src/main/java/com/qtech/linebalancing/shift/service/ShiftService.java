package com.qtech.linebalancing.shift.service;

import com.qtech.linebalancing.common.audit.AuditLog;
import com.qtech.linebalancing.common.audit.AuditLogRepository;
import com.qtech.linebalancing.common.exception.BusinessRuleException;
import com.qtech.linebalancing.common.exception.ResourceNotFoundException;
import com.qtech.linebalancing.shift.dto.ShiftRequest;
import com.qtech.linebalancing.shift.dto.ShiftResponse;
import com.qtech.linebalancing.shift.entity.Shift;
import com.qtech.linebalancing.shift.repository.ShiftRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;

@Service
@RequiredArgsConstructor
@Slf4j
@Transactional(readOnly = true)
@SuppressWarnings("null")
public class ShiftService {

    private final ShiftRepository shiftRepository;
    private final AuditLogRepository auditLogRepository;
    private final org.springframework.jdbc.core.JdbcTemplate jdbcTemplate;

    public List<ShiftResponse> getAllShifts(Boolean active) {
        List<Shift> shifts = (active != null)
                ? shiftRepository.findByActiveOrderByShiftCodeAsc(active)
                : shiftRepository.findAllByOrderByShiftCodeAsc();
        return shifts.stream().map(this::toResponse).toList();
    }

    public ShiftResponse getById(Long id) {
        return toResponse(findOrThrow(id));
    }

    /** A shift must have some length; start = end would be a 0-hour (or ambiguous 24-hour) shift. */
    private static void checkTimes(ShiftRequest request) {
        if (request.getStartTime() != null && request.getStartTime().equals(request.getEndTime())) {
            throw new BusinessRuleException("Start time and end time can't be the same.");
        }
    }

    @Transactional
    public ShiftResponse create(ShiftRequest request) {
        checkTimes(request);
        if (shiftRepository.existsByShiftCodeIgnoreCase(request.getShiftCode())) {
            throw new BusinessRuleException(
                    "A shift with code '" + request.getShiftCode() + "' already exists.");
        }
        Shift shift = Shift.builder()
                .shiftCode(request.getShiftCode().toUpperCase())
                .shiftName(request.getShiftName())
                .startTime(request.getStartTime())
                .endTime(request.getEndTime())
                .breakDurationMinutes(request.getBreakDurationMinutes() != null ? request.getBreakDurationMinutes() : 60)
                .active(request.isActive())
                .build();
        Shift saved = shiftRepository.save(shift);

        try {
            auditLogRepository.save(AuditLog.builder()
                    .entityName("Shift")
                    .entityId(String.valueOf(saved.getId()))
                    .action("CREATED")
                    .details("Created Shift #" + saved.getId() + " (" + saved.getShiftName() + ") timing " + saved.getStartTime() + "–" + saved.getEndTime())
                    .performedBy(com.qtech.linebalancing.auth.service.CurrentUser.name())
                    .timestamp(LocalDateTime.now())
                    .build());
        } catch (Exception ignored) {}

        return toResponse(saved);
    }

    @Transactional
    public ShiftResponse update(Long id, ShiftRequest request) {
        checkTimes(request);
        Shift shift = findOrThrow(id);
        if (shiftRepository.existsByShiftCodeIgnoreCaseAndIdNot(request.getShiftCode(), id)) {
            throw new BusinessRuleException(
                    "A shift with code '" + request.getShiftCode() + "' already exists.");
        }
        LocalTime oldStart = shift.getStartTime();
        LocalTime oldEnd = shift.getEndTime();

        shift.setShiftCode(request.getShiftCode().toUpperCase());
        shift.setShiftName(request.getShiftName());
        shift.setStartTime(request.getStartTime());
        shift.setEndTime(request.getEndTime());
        if (request.getBreakDurationMinutes() != null) {
            shift.setBreakDurationMinutes(request.getBreakDurationMinutes());
        }
        shift.setActive(request.isActive());
        Shift updated = shiftRepository.save(shift);

        try {
            String details;
            if (!oldStart.equals(request.getStartTime()) || !oldEnd.equals(request.getEndTime())) {
                details = "Updated Shift #" + id + " timing from " + oldStart + "–" + oldEnd + " to " + request.getStartTime() + "–" + request.getEndTime();
            } else {
                details = "Updated Shift #" + id + " (" + updated.getShiftName() + ")";
            }

            auditLogRepository.save(AuditLog.builder()
                    .entityName("Shift")
                    .entityId(String.valueOf(id))
                    .action("UPDATED")
                    .details(details)
                    .performedBy(com.qtech.linebalancing.auth.service.CurrentUser.name())
                    .timestamp(LocalDateTime.now())
                    .build());
        } catch (Exception ignored) {}

        return toResponse(updated);
    }

    @Transactional
    public ShiftResponse toggleStatus(Long id) {
        Shift shift = findOrThrow(id);
        shift.setActive(!shift.isActive());
        Shift saved = shiftRepository.save(shift);
        log.info("Shift '{}' status toggled to active={}", shift.getShiftCode(), shift.isActive());

        try {
            auditLogRepository.save(AuditLog.builder()
                    .entityName("Shift")
                    .entityId(String.valueOf(id))
                    .action("UPDATED")
                    .details((saved.isActive() ? "Activated" : "Paused") + " Shift #" + id + " (" + saved.getShiftName() + ")")
                    .performedBy(com.qtech.linebalancing.auth.service.CurrentUser.name())
                    .timestamp(LocalDateTime.now())
                    .build());
        } catch (Exception ignored) {}

        return toResponse(saved);
    }

    @Transactional
    public void delete(Long id) {
        Shift shift = findOrThrow(id);
        String name = shift.getShiftName();
        assertNotInUse(shift);
        try {
            shiftRepository.delete(shift);
            shiftRepository.flush();
            log.info("Shift '{}' deleted", shift.getShiftCode());

            auditLogRepository.save(AuditLog.builder()
                    .entityName("Shift")
                    .entityId(String.valueOf(id))
                    .action("DELETED")
                    .details("Deleted Shift #" + id + " (" + name + ")")
                    .performedBy(com.qtech.linebalancing.auth.service.CurrentUser.name())
                    .timestamp(LocalDateTime.now())
                    .build());
        } catch (Exception e) {
            log.error("Failed to delete shift: ", e);
            throw e;
        }
    }

    // ── Helpers ────────────────────────────────────────────────────────────────

    /** Records whose foreign keys block deleting a shift (other references are set to null by the database). */
    private static final List<String[]> SHIFT_REFERENCES = List.of(
            new String[]{"shift_assignments", "shift assignment"},
            new String[]{"attendance_records", "attendance record"},
            new String[]{"line_plans", "line plan"});

    /**
     * A shift with history cannot be deleted without losing that history, so say exactly what uses it and point to
     * deactivation, which hides it from new planning but keeps the records.
     */
    private void assertNotInUse(Shift shift) {
        List<String> uses = new java.util.ArrayList<>();
        for (String[] ref : SHIFT_REFERENCES) {
            Long n = jdbcTemplate.queryForObject("SELECT COUNT(*) FROM " + ref[0] + " WHERE shift_id = ?", Long.class, shift.getId());
            if (n != null && n > 0) uses.add(n + " " + ref[1] + (n == 1 ? "" : "s"));
        }
        if (!uses.isEmpty()) {
            String list = uses.size() == 1 ? uses.get(0)
                    : String.join(", ", uses.subList(0, uses.size() - 1)) + " and " + uses.get(uses.size() - 1);
            throw new BusinessRuleException("\"" + shift.getShiftName() + "\" can't be deleted because it is used by "
                    + list + ". Deactivate it instead to stop using it for new planning while keeping its history.");
        }
    }

    private Shift findOrThrow(Long id) {
        return shiftRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Shift", "id", id));
    }

    private ShiftResponse toResponse(Shift shift) {
        ShiftResponse resp = new ShiftResponse();
        resp.setId(shift.getId());
        resp.setShiftCode(shift.getShiftCode());
        resp.setShiftName(shift.getShiftName());
        resp.setStartTime(shift.getStartTime());
        resp.setEndTime(shift.getEndTime());
        resp.setBreakDurationMinutes(shift.getBreakDurationMinutes() != null ? shift.getBreakDurationMinutes() : 60);
        resp.setActive(shift.isActive());
        resp.setOvernightShift(shift.isOvernightShift());
        resp.setCreatedAt(shift.getCreatedAt());
        resp.setUpdatedAt(shift.getUpdatedAt());
        return resp;
    }
}
