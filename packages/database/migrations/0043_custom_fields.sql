CREATE TABLE "custom_field_definitions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"label" text NOT NULL,
	"field_type" text NOT NULL,
	"help_text" text DEFAULT '' NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"visibility" text DEFAULT 'office' NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "custom_field_definitions_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "custom_field_definitions_entity_check" CHECK ("custom_field_definitions"."entity" in ('customer', 'job')),
	CONSTRAINT "custom_field_definitions_type_check" CHECK ("custom_field_definitions"."field_type" in ('text', 'long_text', 'number', 'date', 'checkbox', 'select')),
	CONSTRAINT "custom_field_definitions_visibility_check" CHECK ("custom_field_definitions"."visibility" in ('office', 'field')),
	CONSTRAINT "custom_field_definitions_status_check" CHECK ("custom_field_definitions"."status" in ('active', 'archived')),
	CONSTRAINT "custom_field_definitions_label_check" CHECK (length("custom_field_definitions"."label") between 1 and 80),
	CONSTRAINT "custom_field_definitions_help_check" CHECK (length("custom_field_definitions"."help_text") <= 200),
	CONSTRAINT "custom_field_definitions_options_check" CHECK (jsonb_typeof("custom_field_definitions"."options") = 'array')
);
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "custom_fields" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "custom_fields" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "custom_field_definitions" ADD CONSTRAINT "custom_field_definitions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_custom_fields_check" CHECK (jsonb_typeof("customers"."custom_fields") = 'object');--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_custom_fields_check" CHECK (jsonb_typeof("jobs"."custom_fields") = 'object');--> statement-breakpoint
CREATE TRIGGER custom_field_definitions_set_updated_at BEFORE UPDATE ON custom_field_definitions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON custom_field_definitions FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE custom_field_definitions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON custom_field_definitions TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
