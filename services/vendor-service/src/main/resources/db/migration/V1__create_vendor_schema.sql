CREATE TABLE IF NOT EXISTS vendor.vendors (
    id           BIGSERIAL PRIMARY KEY,
    name         VARCHAR(255) NOT NULL,
    email        VARCHAR(255) NOT NULL UNIQUE,
    phone        VARCHAR(50),
    address      TEXT,
    tax_id       VARCHAR(100) UNIQUE,
    status       VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE',
    category     VARCHAR(100),
    created_by   VARCHAR(255) NOT NULL,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vendors_status   ON vendor.vendors(status);
CREATE INDEX IF NOT EXISTS idx_vendors_category ON vendor.vendors(category);
