CREATE TABLE "job_custom_statuses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"base_status" text NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_custom_statuses_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "job_custom_statuses_org_id_status_unique" UNIQUE("organization_id","id","base_status"),
	CONSTRAINT "job_custom_statuses_base_check" CHECK ("job_custom_statuses"."base_status" in ('draft', 'ready', 'scheduled', 'in_progress', 'on_hold', 'completed', 'cancelled')),
	CONSTRAINT "job_custom_statuses_name_check" CHECK (length("job_custom_statuses"."name") between 1 and 40)
);
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "custom_status_id" uuid;--> statement-breakpoint
ALTER TABLE "job_custom_statuses" ADD CONSTRAINT "job_custom_statuses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_custom_statuses" ADD CONSTRAINT "job_custom_statuses_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "job_custom_statuses_name_unique" ON "job_custom_statuses" USING btree ("organization_id",lower("name")) WHERE "job_custom_statuses"."archived_at" is null;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_custom_status_fk" FOREIGN KEY ("organization_id","custom_status_id","status") REFERENCES "public"."job_custom_statuses"("organization_id","id","base_status") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "jobs_org_custom_status_idx" ON "jobs" USING btree ("organization_id","custom_status_id") WHERE "jobs"."custom_status_id" is not null;--> statement-breakpoint
CREATE TRIGGER job_custom_statuses_set_updated_at BEFORE UPDATE ON job_custom_statuses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON job_custom_statuses FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE job_custom_statuses ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON job_custom_statuses TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- A custom status keeps its base status for life, so jobs keep the meaning they had.
CREATE FUNCTION job_custom_status_base_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.base_status IS DISTINCT FROM OLD.base_status THEN
    RAISE EXCEPTION 'the base status of a custom job status cannot change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER job_custom_statuses_base_fixed BEFORE UPDATE OF base_status ON job_custom_statuses
  FOR EACH ROW EXECUTE FUNCTION job_custom_status_base_fixed();--> statement-breakpoint
-- When the system status moves (an action, a visit being booked, completion), the custom status
-- belonged to the old status and is cleared, unless the same update sets a new one.
CREATE FUNCTION jobs_clear_custom_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NEW.custom_status_id IS NOT DISTINCT FROM OLD.custom_status_id THEN
    NEW.custom_status_id := NULL;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER jobs_clear_custom_status BEFORE UPDATE OF status ON jobs
  FOR EACH ROW EXECUTE FUNCTION jobs_clear_custom_status();
