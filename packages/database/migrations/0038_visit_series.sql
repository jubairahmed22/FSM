CREATE TABLE "visit_series" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"frequency" text NOT NULL,
	"interval" integer NOT NULL,
	"weekdays" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"start_date" date NOT NULL,
	"start_time" text NOT NULL,
	"duration_minutes" integer NOT NULL,
	"timezone" text NOT NULL,
	"end_count" integer,
	"end_until" date,
	"instructions" text DEFAULT '' NOT NULL,
	"ended_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_series_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "visit_series_frequency_check" CHECK ("visit_series"."frequency" in ('daily', 'weekly', 'monthly')),
	CONSTRAINT "visit_series_interval_check" CHECK ("visit_series"."interval" between 1 and 52),
	CONSTRAINT "visit_series_time_check" CHECK ("visit_series"."start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "visit_series_duration_check" CHECK ("visit_series"."duration_minutes" between 5 and 1440),
	CONSTRAINT "visit_series_end_check" CHECK (("visit_series"."end_count" is null) <> ("visit_series"."end_until" is null)),
	CONSTRAINT "visit_series_count_check" CHECK ("visit_series"."end_count" is null or "visit_series"."end_count" between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "job_visits" ADD COLUMN "series_id" uuid;--> statement-breakpoint
ALTER TABLE "job_visits" ADD COLUMN "occurrence_date" date;--> statement-breakpoint
ALTER TABLE "job_visits" ADD COLUMN "detached" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "visit_series" ADD CONSTRAINT "visit_series_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_series" ADD CONSTRAINT "visit_series_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_series" ADD CONSTRAINT "visit_series_job_fk" FOREIGN KEY ("organization_id","job_id") REFERENCES "public"."jobs"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "visit_series_org_job_idx" ON "visit_series" USING btree ("organization_id","job_id");--> statement-breakpoint
ALTER TABLE "job_visits" ADD CONSTRAINT "job_visits_series_fk" FOREIGN KEY ("organization_id","series_id") REFERENCES "public"."visit_series"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "job_visits_series_occurrence_unique" ON "job_visits" USING btree ("organization_id","series_id","occurrence_date") WHERE "job_visits"."series_id" is not null;--> statement-breakpoint
ALTER TABLE "job_visits" ADD CONSTRAINT "job_visits_series_check" CHECK (("job_visits"."series_id" is null) = ("job_visits"."occurrence_date" is null));--> statement-breakpoint
CREATE TRIGGER visit_series_set_updated_at BEFORE UPDATE ON visit_series
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE visit_series ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON visit_series TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON visit_series FROM fsm_app, fsm_worker;
