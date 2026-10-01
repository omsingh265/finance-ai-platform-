-- No unique constraint on (vendor, invoice_number): duplicates are allowed on purpose,
-- the AI fraud agent detects them (DUPLICATE_INVOICE).
CREATE TABLE IF NOT EXISTS invoice.invoices (
    id                      BIGSERIAL PRIMARY KEY,
    invoice_number          VARCHAR(100)  NOT NULL,
    vendor_id               BIGINT,
    vendor_name             VARCHAR(255)  NOT NULL,
    issue_date              DATE,
    due_date                DATE,
    currency                VARCHAR(3)    NOT NULL DEFAULT 'USD',
    subtotal                NUMERIC(14,2) NOT NULL DEFAULT 0,
    tax_amount              NUMERIC(14,2) NOT NULL DEFAULT 0,
    total_amount            NUMERIC(14,2) NOT NULL DEFAULT 0,
    status                  VARCHAR(20)   NOT NULL DEFAULT 'PENDING',
    source                  VARCHAR(20)   NOT NULL DEFAULT 'MANUAL',
    document_key            VARCHAR(500),
    document_name           VARCHAR(255),
    document_content_type   VARCHAR(100),
    extraction_confidence   DOUBLE PRECISION,
    risk_score              INTEGER,
    risk_level              VARCHAR(10),
    ai_summary              TEXT,
    risk_flags              TEXT,
    compliance_ok           BOOLEAN,
    compliance_issues       TEXT,
    rejection_reason        TEXT,
    approved_by             VARCHAR(255),
    approved_at             TIMESTAMPTZ,
    paid_at                 TIMESTAMPTZ,
    payment_id              BIGINT,
    created_by              VARCHAR(255)  NOT NULL,
    created_at              TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS invoice.invoice_items (
    id           BIGSERIAL PRIMARY KEY,
    invoice_id   BIGINT        NOT NULL REFERENCES invoice.invoices(id) ON DELETE CASCADE,
    description  VARCHAR(500)  NOT NULL,
    quantity     NUMERIC(12,3) NOT NULL,
    unit_price   NUMERIC(14,2) NOT NULL,
    line_total   NUMERIC(14,2) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_invoices_status      ON invoice.invoices(status);
CREATE INDEX IF NOT EXISTS idx_invoices_vendor_id   ON invoice.invoices(vendor_id);
CREATE INDEX IF NOT EXISTS idx_invoices_risk_level  ON invoice.invoices(risk_level);
CREATE INDEX IF NOT EXISTS idx_invoices_number      ON invoice.invoices(invoice_number);
CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice.invoice_items(invoice_id);
