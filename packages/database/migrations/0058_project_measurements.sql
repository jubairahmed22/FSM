CREATE TABLE "project_measurements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"label" text NOT NULL,
	"value" double precision NOT NULL,
	"unit" text NOT NULL,
	"method" text NOT NULL,
	"device" text,
	"note" text,
	"source_media_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"updated_by_user_id" uuid,
	"archived_at" timestamp with time zone,
	"archived_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_measurements_value_check" CHECK ("project_measurements"."value" > 0 and "project_measurements"."value" <= 1000000),
	CONSTRAINT "project_measurements_unit_check" CHECK (unit in ('mm', 'cm', 'm', 'in', 'ft', 'yd', 'm2', 'ft2', 'm3', 'ft3')),
	CONSTRAINT "project_measurements_method_check" CHECK (method in ('tape', 'laser', 'wheel', 'lidar_scan', 'ar_estimate', 'plan_drawing', 'other')),
	CONSTRAINT "project_measurements_device_check" CHECK ("project_measurements"."method" not in ('laser', 'lidar_scan', 'ar_estimate') or "project_measurements"."device" is not null),
	CONSTRAINT "project_measurements_label_check" CHECK (length("project_measurements"."label") between 1 and 120)
);
--> statement-breakpoint
ALTER TABLE "project_measurements" ADD CONSTRAINT "project_measurements_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_measurements" ADD CONSTRAINT "project_measurements_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_measurements" ADD CONSTRAINT "project_measurements_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_measurements" ADD CONSTRAINT "project_measurements_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_measurements" ADD CONSTRAINT "project_measurements_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."work_projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_measurements" ADD CONSTRAINT "project_measurements_source_media_fk" FOREIGN KEY ("organization_id","source_media_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_measurements_org_project_idx" ON "project_measurements" USING btree ("organization_id","project_id","id");--> statement-breakpoint
CREATE TRIGGER project_measurements_set_updated_at BEFORE UPDATE ON project_measurements
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- VIS-028: measurements are archived, never deleted.
REVOKE DELETE, TRUNCATE ON project_measurements FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE project_measurements ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON project_measurements TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
