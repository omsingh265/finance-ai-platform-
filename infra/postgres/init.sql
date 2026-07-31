-- Each service gets its own schema for isolation (schema-per-service pattern)
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS vendor;
CREATE SCHEMA IF NOT EXISTS invoice;
CREATE SCHEMA IF NOT EXISTS payment;
CREATE SCHEMA IF NOT EXISTS audit;
CREATE SCHEMA IF NOT EXISTS notification;

-- Grant all schemas to the app user
GRANT ALL ON SCHEMA auth       TO fap;
GRANT ALL ON SCHEMA vendor     TO fap;
GRANT ALL ON SCHEMA invoice    TO fap;
GRANT ALL ON SCHEMA payment    TO fap;
GRANT ALL ON SCHEMA audit      TO fap;
GRANT ALL ON SCHEMA notification TO fap;
