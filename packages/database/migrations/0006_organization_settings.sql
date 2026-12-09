CREATE TABLE "organization_settings" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"business_hours" jsonb NOT NULL,
	"service_address" jsonb,
	"contact_email" "citext",
	"contact_phone" text,
	"invoice_email" "citext",
	"invoice_phone" text,
	"tax_registration_number" text,
	"date_format" text DEFAULT 'locale' NOT NULL,
	"time_format" text DEFAULT 'locale' NOT NULL,
	"default_visit_minutes" integer DEFAULT 60 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_settings_business_hours_check" CHECK (jsonb_array_length("organization_settings"."business_hours") = 7),
	CONSTRAINT "organization_settings_date_format_check" CHECK ("organization_settings"."date_format" in ('locale', 'dmy', 'mdy', 'ymd')),
	CONSTRAINT "organization_settings_time_format_check" CHECK ("organization_settings"."time_format" in ('locale', '12h', '24h')),
	CONSTRAINT "organization_settings_visit_minutes_check" CHECK ("organization_settings"."default_visit_minutes" between 5 and 1440)
);
--> statement-breakpoint
ALTER TABLE "organization_settings" ADD CONSTRAINT "organization_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Hand-written below: trigger, RLS, and default settings for organizations created before 0006.
CREATE TRIGGER organization_settings_set_updated_at BEFORE UPDATE ON organization_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE organization_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON organization_settings TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint
-- Same defaults as @fsm/domain DEFAULT_BUSINESS_HOURS: Monday–Friday, 08:00–17:00.
INSERT INTO organization_settings (organization_id, business_hours)
SELECT o.id, (
  SELECT jsonb_agg(jsonb_build_object('day', d, 'open', d <= 5, 'start', '08:00', 'end', '17:00') ORDER BY d)
  FROM generate_series(1, 7) AS d
)
FROM organizations o
ON CONFLICT (organization_id) DO NOTHING;
