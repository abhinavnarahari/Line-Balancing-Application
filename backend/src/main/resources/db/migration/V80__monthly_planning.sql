-- Monthly planning (MRP → line-by-date production plan → fulfilment), day-end line output, SAP tally,
-- job orders and production losses. Additive only: new tables and nullable columns; no existing data is changed.

-- Lines: unit and product category, so the monthly plan can keep a line within its unit and category
ALTER TABLE sewing_lines ADD COLUMN IF NOT EXISTS unit_code VARCHAR(30);
ALTER TABLE sewing_lines ADD COLUMN IF NOT EXISTS product_category VARCHAR(60);

-- A planning month (e.g. M10 = 12-Dec to 14-Jan). Working days = the range minus Sundays (if off) and holidays.
CREATE TABLE IF NOT EXISTS planning_months (
    id                 BIGSERIAL PRIMARY KEY,
    code               VARCHAR(20)  NOT NULL,
    name               VARCHAR(100),
    start_date         DATE         NOT NULL,
    end_date           DATE         NOT NULL,
    planned_days       INTEGER,                       -- override of the working-day count (e.g. a 24-day plan)
    sunday_off         BOOLEAN      NOT NULL DEFAULT TRUE,
    over_plan_percent  NUMERIC(5,2) NOT NULL DEFAULT 0,
    status             VARCHAR(20)  NOT NULL DEFAULT 'DRAFT',
    notes              TEXT,
    created_at         TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at         TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_planning_month_range CHECK (end_date >= start_date),
    CONSTRAINT chk_planning_month_days CHECK (planned_days IS NULL OR planned_days > 0),
    CONSTRAINT chk_planning_month_over_plan CHECK (over_plan_percent >= 0 AND over_plan_percent <= 50)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_planning_months_code ON planning_months (LOWER(code));

CREATE TABLE IF NOT EXISTS planning_holidays (
    id            BIGSERIAL PRIMARY KEY,
    month_id      BIGINT       NOT NULL REFERENCES planning_months(id) ON DELETE CASCADE,
    holiday_date  DATE         NOT NULL,
    description   VARCHAR(150),
    CONSTRAINT uq_planning_holiday UNIQUE (month_id, holiday_date)
);

-- MRP lines imported from the PPC Excel sheet (one row per unit + style for the month)
CREATE TABLE IF NOT EXISTS mrp_lines (
    id                  BIGSERIAL PRIMARY KEY,
    month_id            BIGINT        NOT NULL REFERENCES planning_months(id) ON DELETE CASCADE,
    unit_code           VARCHAR(30)   NOT NULL DEFAULT '',
    style_id            BIGINT        NOT NULL REFERENCES styles(id),
    vertical            VARCHAR(60),
    prod_group          VARCHAR(30),
    changed_capacity    INTEGER,
    smv                 NUMERIC(8,3),
    available_minutes   INTEGER,
    efficiency_percent  NUMERIC(6,2),
    manpower            INTEGER,
    critical_qty        INTEGER,
    day_plan_4week      INTEGER,
    day_plan_5week      INTEGER,
    indicator           VARCHAR(255),
    created_at          TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at          TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_mrp_line UNIQUE (month_id, unit_code, style_id)
);
CREATE INDEX IF NOT EXISTS idx_mrp_lines_month ON mrp_lines (month_id);

-- Line × date production plan (auto-suggested, then edited by the IE)
CREATE TABLE IF NOT EXISTS production_plan_entries (
    id           BIGSERIAL PRIMARY KEY,
    month_id     BIGINT     NOT NULL REFERENCES planning_months(id) ON DELETE CASCADE,
    line_id      BIGINT     NOT NULL REFERENCES sewing_lines(id),
    style_id     BIGINT     NOT NULL REFERENCES styles(id),
    plan_date    DATE       NOT NULL,
    planned_qty  INTEGER    NOT NULL,
    changeover   BOOLEAN    NOT NULL DEFAULT FALSE,
    manual       BOOLEAN    NOT NULL DEFAULT FALSE,   -- set when the IE edited the cell; kept on re-suggest
    created_at   TIMESTAMP  NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at   TIMESTAMP  NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_plan_entry_qty CHECK (planned_qty >= 0),
    CONSTRAINT uq_plan_entry UNIQUE (month_id, line_id, style_id, plan_date)
);
CREATE INDEX IF NOT EXISTS idx_plan_entries_month_date ON production_plan_entries (month_id, plan_date);

-- Day-end line output entered by the supervisor (overrides the sum of recorded production runs for that line/style/day)
CREATE TABLE IF NOT EXISTS line_day_outputs (
    id           BIGSERIAL PRIMARY KEY,
    output_date  DATE          NOT NULL,
    line_id      BIGINT        NOT NULL REFERENCES sewing_lines(id),
    style_id     BIGINT        NOT NULL REFERENCES styles(id),
    output_qty   INTEGER       NOT NULL,
    tailors      INTEGER,
    helpers      INTEGER,
    remarks      VARCHAR(255),
    entered_by   VARCHAR(150),
    created_at   TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at   TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_line_day_output_qty CHECK (output_qty >= 0),
    CONSTRAINT chk_line_day_output_people CHECK ((tailors IS NULL OR tailors >= 0) AND (helpers IS NULL OR helpers >= 0)),
    CONSTRAINT uq_line_day_output UNIQUE (output_date, line_id, style_id)
);
CREATE INDEX IF NOT EXISTS idx_line_day_outputs_date ON line_day_outputs (output_date);

-- Style-wise output reported by SAP (no line split), to tally against the line totals
CREATE TABLE IF NOT EXISTS sap_style_outputs (
    id           BIGSERIAL PRIMARY KEY,
    output_date  DATE          NOT NULL,
    unit_code    VARCHAR(30)   NOT NULL DEFAULT '',
    style_id     BIGINT        NOT NULL REFERENCES styles(id),
    quantity     INTEGER       NOT NULL,
    created_at   TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at   TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_sap_style_output_qty CHECK (quantity >= 0),
    CONSTRAINT uq_sap_style_output UNIQUE (output_date, unit_code, style_id)
);

-- Job orders: a bulk order split into JOs released to production, tracked through cutting/printing to the supermarket
CREATE TABLE IF NOT EXISTS job_orders (
    id            BIGSERIAL PRIMARY KEY,
    jo_number     VARCHAR(50)   NOT NULL,
    style_id      BIGINT        NOT NULL REFERENCES styles(id),
    order_id      BIGINT        REFERENCES orders(id) ON DELETE SET NULL,
    unit_code     VARCHAR(30),
    plant         VARCHAR(50),
    material      VARCHAR(100),
    order_type    VARCHAR(50),
    quantity      INTEGER       NOT NULL,
    release_date  DATE,
    status        VARCHAR(20)   NOT NULL DEFAULT 'RELEASED',
    remarks       VARCHAR(255),
    created_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_job_order_qty CHECK (quantity > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_job_orders_number ON job_orders (LOWER(jo_number));

-- Production lost on a line for a reason outside the line (JO release, printing, cutting delays…)
CREATE TABLE IF NOT EXISTS line_losses (
    id            BIGSERIAL PRIMARY KEY,
    loss_date     DATE          NOT NULL,
    line_id       BIGINT        NOT NULL REFERENCES sewing_lines(id),
    style_id      BIGINT        REFERENCES styles(id),
    reason        VARCHAR(30)   NOT NULL,
    lost_qty      INTEGER,
    lost_minutes  INTEGER,
    remarks       VARCHAR(255),
    entered_by    VARCHAR(150),
    created_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_line_loss_values CHECK ((lost_qty IS NULL OR lost_qty >= 0) AND (lost_minutes IS NULL OR lost_minutes >= 0))
);
CREATE INDEX IF NOT EXISTS idx_line_losses_date ON line_losses (loss_date);
