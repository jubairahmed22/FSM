-- 0000 platform base (hand-written, reviewed).
-- Runs as fsm_migrator, which owns the schema. Runtime roles get DML only (PRD 11.2).
CREATE EXTENSION IF NOT EXISTS citext;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO fsm_app, fsm_worker;
--> statement-breakpoint
-- Tables created by later migrations (owned by fsm_migrator) are readable/writable by runtime roles.
ALTER DEFAULT PRIVILEGES FOR ROLE fsm_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO fsm_app, fsm_worker;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES FOR ROLE fsm_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO fsm_app, fsm_worker;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION reject_modification() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
