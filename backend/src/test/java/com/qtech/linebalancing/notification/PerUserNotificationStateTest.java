package com.qtech.linebalancing.notification;

import com.qtech.linebalancing.auth.entity.AppUser;
import com.qtech.linebalancing.auth.entity.UserRole;
import com.qtech.linebalancing.auth.repository.AppUserRepository;
import com.qtech.linebalancing.notification.dto.NotificationResponse;
import com.qtech.linebalancing.notification.entity.Notification;
import com.qtech.linebalancing.notification.repository.NotificationRepository;
import com.qtech.linebalancing.notification.service.NotificationService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Read / dismissed state is per user: one person marking alerts read or dismissing one must not hide them
 * from everyone else. Requires the local PostgreSQL used by the other integration tests; all changes are rolled back.
 */
@SpringBootTest
@Transactional
class PerUserNotificationStateTest {

    @Autowired private NotificationService service;
    @Autowired private NotificationRepository notificationRepository;
    @Autowired private AppUserRepository userRepository;

    private Long user(String email) {
        return userRepository.save(AppUser.builder().email(email).fullName("Test " + email).role(UserRole.PRODUCTION_MANAGER)
                .passwordHash("x").active(true).build()).getId();
    }

    private Long notification() {
        return notificationRepository.save(Notification.builder().title("Test alert").message("Per-user state")
                .type("SYSTEM").severity("INFO").isRead(false).build()).getId();
    }

    private boolean visible(Long notificationId, Long userId) {
        return service.getAllNotifications(false, userId).stream().anyMatch(n -> n.getId().equals(notificationId));
    }

    private Boolean readFor(Long notificationId, Long userId) {
        return service.getAllNotifications(false, userId).stream().filter(n -> n.getId().equals(notificationId))
                .findFirst().map(NotificationResponse::getIsRead).orElse(null);
    }

    @Test
    void readAndDismissAffectOnlyTheUserWhoDidIt() {
        Long a = user("notif-a@test.local");
        Long b = user("notif-b@test.local");
        Long n = notification();
        long bUnreadBefore = service.getUnreadCount(b).get("unreadCount");

        service.markAllAsRead(a);
        assertThat(service.getUnreadCount(a).get("unreadCount")).isZero();
        assertThat(service.getUnreadCount(b).get("unreadCount")).isEqualTo(bUnreadBefore);
        assertThat(readFor(n, a)).isTrue();
        assertThat(readFor(n, b)).isFalse();

        service.deleteNotification(n, a);
        assertThat(visible(n, a)).isFalse();
        assertThat(visible(n, b)).isTrue();
        assertThat(notificationRepository.existsById(n)).isTrue();

        service.markAsRead(n, b);
        assertThat(readFor(n, b)).isTrue();
        assertThat(service.getUnreadCount(b).get("unreadCount")).isEqualTo(bUnreadBefore - 1);
    }
}
