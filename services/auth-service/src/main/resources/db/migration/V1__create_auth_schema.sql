CREATE TABLE IF NOT EXISTS auth.roles (
    id   BIGSERIAL PRIMARY KEY,
    name VARCHAR(50) NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS auth.users (
    id           BIGSERIAL PRIMARY KEY,
    email        VARCHAR(255) NOT NULL UNIQUE,
    password     VARCHAR(255) NOT NULL,
    enabled      BOOLEAN      NOT NULL DEFAULT true,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth.user_roles (
    user_id BIGINT NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role_id BIGINT NOT NULL REFERENCES auth.roles(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, role_id)
);

-- Seed roles
INSERT INTO auth.roles (name) VALUES
    ('EMPLOYEE'),
    ('FINANCE_MANAGER'),
    ('AUDITOR'),
    ('CFO'),
    ('ADMIN')
ON CONFLICT (name) DO NOTHING;

-- Seed default admin user (password: admin123 — bcrypt, corrected by V2)
INSERT INTO auth.users (email, password) VALUES
    ('admin@financeai.com', '$2a$12$8qOyqpL1yYfEJkuRsETLb.UOdNMHT5zJl0KT84V.F7LTx0PJx.m5e')
ON CONFLICT (email) DO NOTHING;

-- Assign ADMIN role to default admin
INSERT INTO auth.user_roles (user_id, role_id)
SELECT u.id, r.id FROM auth.users u, auth.roles r
WHERE u.email = 'admin@financeai.com' AND r.name = 'ADMIN'
ON CONFLICT DO NOTHING;
