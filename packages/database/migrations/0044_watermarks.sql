CREATE TABLE "media_watermark_profiles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"position" text DEFAULT 'bottom_right' NOT NULL,
	"scale_percent" integer DEFAULT 20 NOT NULL,
	"opacity_percent" integer DEFAULT 70 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_watermark_profiles_org_unique" UNIQUE("organization_id"),
	CONSTRAINT "media_watermark_profiles_position_check" CHECK ("media_watermark_profiles"."position" in ('top_left', 'top_right', 'center', 'bottom_left', 'bottom_right')),
	CONSTRAINT "media_watermark_profiles_scale_check" CHECK ("media_watermark_profiles"."scale_percent" between 5 and 50),
	CONSTRAINT "media_watermark_profiles_opacity_check" CHECK ("media_watermark_profiles"."opacity_percent" between 10 and 100)
);
--> statement-breakpoint
ALTER TABLE "project_reports" ADD COLUMN "watermark" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "media_watermark_profiles" ADD CONSTRAINT "media_watermark_profiles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE TRIGGER media_watermark_profiles_set_updated_at BEFORE UPDATE ON media_watermark_profiles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON media_watermark_profiles FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE media_watermark_profiles ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON media_watermark_profiles TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
