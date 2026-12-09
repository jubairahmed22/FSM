-- Cluster-level roles for LOCAL DEVELOPMENT AND CI ONLY.
-- Production roles and passwords are provisioned by infrastructure tooling and a secrets manager,
-- never by this file. Idempotent so it can run on every CI/test bootstrap.
--   fsm_migrator : owns the schema, runs reviewed migrations (PRD 11.2).
--   fsm_app      : API runtime. Not owner, NOBYPASSRLS, DML only.
--   fsm_worker   : background worker runtime. Same grants as fsm_app until tenant RLS lands (Sprint 2).
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'fsm_migrator') THEN
    CREATE ROLE fsm_migrator LOGIN PASSWORD 'fsm_migrator_dev' CREATEDB;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'fsm_app') THEN
    CREATE ROLE fsm_app LOGIN PASSWORD 'fsm_app_dev' NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'fsm_worker') THEN
    CREATE ROLE fsm_worker LOGIN PASSWORD 'fsm_worker_dev' NOBYPASSRLS;
  END IF;
END
$$;
