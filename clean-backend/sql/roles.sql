-- =====================================================================
-- clean-backend — roles y privilegios mínimos (SEC-DB-005, NIST SP 800-53 AC-6)
-- Ejecutar con usuario SUPERUSER y el rol de migraciones:
--   npm run db:roles
-- Idempotente.
-- =====================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clean_migration') THEN
    CREATE ROLE clean_migration LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clean_app') THEN
    CREATE ROLE clean_app LOGIN;   -- password: definirlo fuera de este archivo
  END IF;
END
$$;

-- Rol de MIGRACIONES: DDL sobre el esquema público de esta base de datos.
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO clean_migration', current_database());
END
$$;
GRANT USAGE, CREATE ON SCHEMA public TO clean_migration;
GRANT ALL ON ALL TABLES IN SCHEMA public TO clean_migration;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO clean_migration;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES TO clean_migration;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON SEQUENCES TO clean_migration;

-- Rol de APLICACIÓN: solo DML. Sin CREATE/ALTER/DROP (sin DDL).
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO clean_app', current_database());
END
$$;
GRANT USAGE ON SCHEMA public TO clean_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO clean_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO clean_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE ON TABLES TO clean_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO clean_app;

-- Refuerzo: revocar DDL explícitamente por si acaso.
REVOKE CREATE ON SCHEMA public FROM clean_app;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM clean_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO clean_app;
