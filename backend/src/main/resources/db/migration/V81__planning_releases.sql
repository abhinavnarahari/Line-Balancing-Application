-- V81: Release of the monthly line x date plan to Planned Lines & Balancing.
-- One row per (planning month, line, style): the production order and line plan created for it.
-- Additive only: a new table, no change to existing data.
CREATE TABLE IF NOT EXISTS planning_releases (
    id            BIGSERIAL PRIMARY KEY,
    month_id      BIGINT    NOT NULL REFERENCES planning_months(id) ON DELETE CASCADE,
    line_id       BIGINT    NOT NULL REFERENCES sewing_lines(id) ON DELETE CASCADE,
    style_id      BIGINT    NOT NULL REFERENCES styles(id) ON DELETE CASCADE,
    order_id      BIGINT    NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    line_plan_id  BIGINT    REFERENCES line_plans(id) ON DELETE SET NULL,
    released_qty  INTEGER   NOT NULL DEFAULT 0,
    daily_target  INTEGER   NOT NULL DEFAULT 0,
    released_by   VARCHAR(150),
    created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_planning_release UNIQUE (month_id, line_id, style_id),
    CONSTRAINT uq_planning_release_order UNIQUE (order_id)
);
CREATE INDEX IF NOT EXISTS idx_planning_releases_month ON planning_releases (month_id);
