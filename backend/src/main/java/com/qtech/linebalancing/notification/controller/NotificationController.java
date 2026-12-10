package com.qtech.linebalancing.notification.controller;

import com.qtech.linebalancing.common.response.ApiResponse;
import com.qtech.linebalancing.notification.dto.NotificationResponse;
import com.qtech.linebalancing.notification.service.NotificationService;
import lombok.RequiredArgsConstructor;
import com.qtech.linebalancing.auth.service.AppUserPrincipal;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/notifications")
@RequiredArgsConstructor
public class NotificationController {

    private final NotificationService notificationService;

    /** Read / dismissed state is kept per signed-in user. */
    private static Long userId(AppUserPrincipal principal) {
        return principal != null ? principal.getId() : null;
    }

    @GetMapping
    public ResponseEntity<ApiResponse<List<NotificationResponse>>> getAllNotifications(
            @RequestParam(required = false) Boolean unreadOnly,
            @AuthenticationPrincipal AppUserPrincipal principal) {
        return ResponseEntity.ok(ApiResponse.success(notificationService.getAllNotifications(unreadOnly, userId(principal))));
    }

    @GetMapping("/unread-count")
    public ResponseEntity<ApiResponse<Map<String, Long>>> getUnreadCount(@AuthenticationPrincipal AppUserPrincipal principal) {
        return ResponseEntity.ok(ApiResponse.success(notificationService.getUnreadCount(userId(principal))));
    }

    @PutMapping("/{id}/read")
    public ResponseEntity<ApiResponse<NotificationResponse>> markAsRead(@PathVariable Long id,
                                                                        @AuthenticationPrincipal AppUserPrincipal principal) {
        return ResponseEntity.ok(ApiResponse.success(notificationService.markAsRead(id, userId(principal))));
    }

    @PutMapping("/mark-all-read")
    public ResponseEntity<ApiResponse<Map<String, String>>> markAllAsRead(@AuthenticationPrincipal AppUserPrincipal principal) {
        notificationService.markAllAsRead(userId(principal));
        return ResponseEntity.ok(ApiResponse.success("All notifications marked as read", Map.of("status", "SUCCESS")));
    }

    @PostMapping("/bottleneck-alert")
    public ResponseEntity<ApiResponse<NotificationResponse>> triggerBottleneckAlert(
            @RequestBody com.qtech.linebalancing.notification.dto.BottleneckAlertRequest request) {
        var notification = notificationService.createBottleneckNotification(
                request.getLineName(),
                request.getOrderNo(),
                request.getBottleneckSummary(),
                request.getBottleneckCount(),
                request.getTaktTimeSecs(),
                request.getReferenceId()
        );
        return ResponseEntity.ok(ApiResponse.success("Bottleneck alert dispatched to manager", notificationService.toResponse(notification)));
    }

    @PostMapping("/unmarked-attendance-alert")
    public ResponseEntity<ApiResponse<NotificationResponse>> triggerUnmarkedAttendanceAlert(
            @RequestParam Long operatorId,
            @RequestParam(required = false) Long shiftId,
            @RequestParam long overdueMinutes) {
        var notification = notificationService.triggerUnmarkedAlert(operatorId, shiftId, overdueMinutes);
        return ResponseEntity.ok(ApiResponse.success("Unmarked attendance alert dispatched", notificationService.toResponse(notification)));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<ApiResponse<Void>> deleteNotification(@PathVariable Long id,
                                                                @AuthenticationPrincipal AppUserPrincipal principal) {
        notificationService.deleteNotification(id, userId(principal));
        return ResponseEntity.ok(ApiResponse.success("Notification deleted", null));
    }
}
