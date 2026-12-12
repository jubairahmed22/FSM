CREATE TABLE "project_qr_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"token" text NOT NULL,
	"created_by_user_id" uuid,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_qr_codes_token_unique" UNIQUE("token")
);
--> statement-breakpoint
ALTER TABLE "project_qr_codes" ADD CONSTRAINT "project_qr_codes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_qr_codes" ADD CONSTRAINT "project_qr_codes_project_id_work_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."work_projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_qr_codes" ADD CONSTRAINT "project_qr_codes_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_qr_codes" ADD CONSTRAINT "project_qr_codes_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_qr_codes_live_unique" ON "project_qr_codes" USING btree ("project_id") WHERE "project_qr_codes"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "project_qr_codes_org_project_idx" ON "project_qr_codes" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE TRIGGER project_qr_codes_set_updated_at BEFORE UPDATE ON project_qr_codes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON project_qr_codes FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE project_qr_codes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON project_qr_codes TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
