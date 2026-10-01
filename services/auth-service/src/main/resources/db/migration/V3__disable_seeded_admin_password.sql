-- The seeded admin used a well-known demo password (V1/V2). '!disabled' is not a valid BCrypt hash,
-- so it can never match any password. The real admin credentials come from ADMIN_EMAIL/ADMIN_PASSWORD
-- via AdminBootstrap at startup.
UPDATE auth.users
SET password = '!disabled', updated_at = now()
WHERE email = 'admin@financeai.com';
