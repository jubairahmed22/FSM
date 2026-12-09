CREATE TABLE "request_forms" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"token" text NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"service_category_id" uuid,
	"intro_text" text DEFAULT '' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "request_forms_token_unique" UNIQUE("token"),
	CONSTRAINT "request_forms_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "request_forms_token_check" CHECK (length("request_forms"."token") >= 32),
	CONSTRAINT "request_forms_name_check" CHECK (length("request_forms"."name") between 1 and 120)
);
--> statement-breakpoint
ALTER TABLE "request_forms" ADD CONSTRAINT "request_forms_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_forms" ADD CONSTRAINT "request_forms_category_fk" FOREIGN KEY ("organization_id","service_category_id") REFERENCES "public"."service_categories"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE TRIGGER request_forms_set_updated_at BEFORE UPDATE ON request_forms
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON request_forms FROM fsm_app, fsm_worker;
--> statement-breakpoint
ALTER TABLE request_forms ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON request_forms TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint
-- REQ-004: the anonymous public endpoint has no tenant context yet. This reveals only the
-- organization of an enabled form for an exact token; everything else then runs under RLS.
CREATE FUNCTION request_form_organization_id(p_token text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT organization_id FROM request_forms WHERE token = p_token AND enabled $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION request_form_organization_id(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION request_form_organization_id(text) TO fsm_app;
