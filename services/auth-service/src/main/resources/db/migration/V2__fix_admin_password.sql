-- Fix admin password hash (admin123, bcrypt $2b$12)
UPDATE auth.users
SET password = '$2b$12$MqHvdZKNrDE8fWzxrVHkQOgahPMZ82YrAgxJ8z7ejgRjn7GudaB2u'
WHERE email = 'admin@financeai.com';
