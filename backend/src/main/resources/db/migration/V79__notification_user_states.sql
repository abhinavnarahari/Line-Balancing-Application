-- Per-user read / dismissed state for notifications (previously one shared is_read flag for everyone).
-- Additive only: no existing rows are changed or removed.
CREATE TABLE IF NOT EXISTS notification_user_states (
    notification_id BIGINT    NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
    user_id         BIGINT    NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    read_at         TIMESTAMP NULL,
    dismissed_at    TIMESTAMP NULL,
    PRIMARY KEY (notification_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_notif_user_states_user ON notification_user_states(user_id);

-- Keep what people see today: notifications already marked read stay read for every existing user.
INSERT INTO notification_user_states (notification_id, user_id, read_at)
SELECT n.id, u.id, COALESCE(n.read_at, NOW())
FROM notifications n
CROSS JOIN app_users u
WHERE n.is_read = TRUE
ON CONFLICT DO NOTHING;
