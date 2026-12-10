CREATE TABLE "checklist_responses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"field_key" text NOT NULL,
	"value" jsonb,
	"media_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"exception_reason" text,
	"exception_by_user_id" uuid,
	"answered_by_user_id" uuid,
	"answered_at" timestamp with time zone NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checklist_responses_field_unique" UNIQUE("organization_id","run_id","field_key"),
	CONSTRAINT "checklist_responses_media_check" CHECK (cardinality("checklist_responses"."media_ids") <= 20),
	CONSTRAINT "checklist_responses_exception_check" CHECK (("checklist_responses"."exception_reason" is null) = ("checklist_responses"."exception_by_user_id" is null))
);
--> statement-breakpoint
CREATE TABLE "checklist_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"visit_id" uuid,
	"template_version_id" uuid NOT NULL,
	"required" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"submitted_at" timestamp with time zone,
	"submitted_by_user_id" uuid,
	"cancelled_at" timestamp with time zone,
	"cancelled_by_user_id" uuid,
	"cancel_reason" text,
	"created_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checklist_runs_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "checklist_runs_status_check" CHECK ("checklist_runs"."status" in ('open', 'submitted', 'cancelled')),
	CONSTRAINT "checklist_runs_submitted_check" CHECK (("checklist_runs"."status" = 'submitted') = ("checklist_runs"."submitted_at" is not null)),
	CONSTRAINT "checklist_runs_cancelled_check" CHECK (("checklist_runs"."status" = 'cancelled') = ("checklist_runs"."cancelled_at" is not null and "checklist_runs"."cancel_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "checklist_template_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"name" text NOT NULL,
	"fields" jsonb NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_by_user_id" uuid,
	CONSTRAINT "checklist_template_versions_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "checklist_template_versions_number_unique" UNIQUE("organization_id","template_id","number"),
	CONSTRAINT "checklist_template_versions_number_check" CHECK ("checklist_template_versions"."number" >= 1)
);
--> statement-breakpoint
CREATE TABLE "checklist_templates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"draft_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"published_version" integer,
	"archived_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checklist_templates_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "checklist_templates_name_check" CHECK (char_length("checklist_templates"."name") between 1 and 120),
	CONSTRAINT "checklist_templates_fields_check" CHECK (jsonb_typeof("checklist_templates"."draft_fields") = 'array')
);
--> statement-breakpoint
CREATE TABLE "project_tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"visit_id" uuid,
	"media_id" uuid,
	"anchor_x" double precision,
	"anchor_y" double precision,
	"title" text NOT NULL,
	"details" text DEFAULT '' NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"assignee_user_id" uuid,
	"due_at" timestamp with time zone,
	"status" text DEFAULT 'open' NOT NULL,
	"completed_at" timestamp with time zone,
	"completed_by_user_id" uuid,
	"created_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_tasks_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "project_tasks_title_check" CHECK (char_length("project_tasks"."title") between 1 and 200),
	CONSTRAINT "project_tasks_details_check" CHECK (char_length("project_tasks"."details") <= 5000),
	CONSTRAINT "project_tasks_status_check" CHECK ("project_tasks"."status" in ('open', 'done', 'cancelled')),
	CONSTRAINT "project_tasks_priority_check" CHECK ("project_tasks"."priority" in ('low', 'normal', 'high', 'urgent')),
	CONSTRAINT "project_tasks_done_check" CHECK (("project_tasks"."status" = 'done') = ("project_tasks"."completed_at" is not null)),
	CONSTRAINT "project_tasks_anchor_check" CHECK (("project_tasks"."anchor_x" is null) = ("project_tasks"."anchor_y" is null)
        and ("project_tasks"."anchor_x" is null or ("project_tasks"."media_id" is not null
          and "project_tasks"."anchor_x" between 0 and 1 and "project_tasks"."anchor_y" between 0 and 1)))
);
--> statement-breakpoint
CREATE TABLE "signatures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"visit_id" uuid,
	"signer_name" text NOT NULL,
	"signer_role" text NOT NULL,
	"purpose" text NOT NULL,
	"statement" text NOT NULL,
	"image_png" "bytea" NOT NULL,
	"image_sha256" text NOT NULL,
	"signed_at" timestamp with time zone NOT NULL,
	"captured_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signatures_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "signatures_name_check" CHECK (char_length("signatures"."signer_name") between 1 and 120),
	CONSTRAINT "signatures_purpose_check" CHECK (char_length("signatures"."purpose") between 1 and 200),
	CONSTRAINT "signatures_statement_check" CHECK (char_length("signatures"."statement") <= 2000),
	CONSTRAINT "signatures_role_check" CHECK ("signatures"."signer_role" in ('customer', 'site_contact', 'other')),
	CONSTRAINT "signatures_image_check" CHECK (octet_length("signatures"."image_png") between 8 and 300000),
	CONSTRAINT "signatures_hash_check" CHECK ("signatures"."image_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "field_operations" DROP CONSTRAINT "field_operations_kind_check";--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "signature_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "checklist_responses" ADD CONSTRAINT "checklist_responses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_responses" ADD CONSTRAINT "checklist_responses_exception_by_user_id_users_id_fk" FOREIGN KEY ("exception_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_responses" ADD CONSTRAINT "checklist_responses_answered_by_user_id_users_id_fk" FOREIGN KEY ("answered_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_responses" ADD CONSTRAINT "checklist_responses_run_fk" FOREIGN KEY ("organization_id","run_id") REFERENCES "public"."checklist_runs"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_runs" ADD CONSTRAINT "checklist_runs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_runs" ADD CONSTRAINT "checklist_runs_submitted_by_user_id_users_id_fk" FOREIGN KEY ("submitted_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_runs" ADD CONSTRAINT "checklist_runs_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_runs" ADD CONSTRAINT "checklist_runs_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_runs" ADD CONSTRAINT "checklist_runs_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."work_projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_runs" ADD CONSTRAINT "checklist_runs_job_fk" FOREIGN KEY ("organization_id","job_id") REFERENCES "public"."jobs"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_runs" ADD CONSTRAINT "checklist_runs_visit_fk" FOREIGN KEY ("organization_id","visit_id") REFERENCES "public"."job_visits"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_runs" ADD CONSTRAINT "checklist_runs_version_fk" FOREIGN KEY ("organization_id","template_version_id") REFERENCES "public"."checklist_template_versions"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_template_versions" ADD CONSTRAINT "checklist_template_versions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_template_versions" ADD CONSTRAINT "checklist_template_versions_published_by_user_id_users_id_fk" FOREIGN KEY ("published_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_template_versions" ADD CONSTRAINT "checklist_template_versions_template_fk" FOREIGN KEY ("organization_id","template_id") REFERENCES "public"."checklist_templates"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_completed_by_user_id_users_id_fk" FOREIGN KEY ("completed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."work_projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_visit_fk" FOREIGN KEY ("organization_id","visit_id") REFERENCES "public"."job_visits"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_media_fk" FOREIGN KEY ("organization_id","media_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_assignee_fk" FOREIGN KEY ("organization_id","assignee_user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_captured_by_user_id_users_id_fk" FOREIGN KEY ("captured_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."work_projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_job_fk" FOREIGN KEY ("organization_id","job_id") REFERENCES "public"."jobs"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_visit_fk" FOREIGN KEY ("organization_id","visit_id") REFERENCES "public"."job_visits"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "checklist_runs_job_idx" ON "checklist_runs" USING btree ("organization_id","job_id");--> statement-breakpoint
CREATE INDEX "checklist_runs_visit_idx" ON "checklist_runs" USING btree ("organization_id","visit_id");--> statement-breakpoint
CREATE INDEX "checklist_templates_org_name_idx" ON "checklist_templates" USING btree ("organization_id","name");--> statement-breakpoint
CREATE INDEX "project_tasks_project_idx" ON "project_tasks" USING btree ("organization_id","project_id","status");--> statement-breakpoint
CREATE INDEX "project_tasks_assignee_idx" ON "project_tasks" USING btree ("organization_id","assignee_user_id","status");--> statement-breakpoint
CREATE INDEX "signatures_job_idx" ON "signatures" USING btree ("organization_id","job_id");--> statement-breakpoint
ALTER TABLE "field_operations" ADD CONSTRAINT "field_operations_kind_check" CHECK ("field_operations"."kind" in ('visit_action', 'visit_note', 'visit_checklist', 'visit_signature'));--> statement-breakpoint
CREATE TRIGGER checklist_templates_set_updated_at BEFORE UPDATE ON checklist_templates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER checklist_runs_set_updated_at BEFORE UPDATE ON checklist_runs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER checklist_responses_set_updated_at BEFORE UPDATE ON checklist_responses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER project_tasks_set_updated_at BEFORE UPDATE ON project_tasks
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- Published versions and signatures are evidence: never changed or removed (VIS-016, TEC-005).
REVOKE UPDATE, DELETE, TRUNCATE ON checklist_template_versions FROM fsm_app, fsm_worker;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON signatures FROM fsm_app, fsm_worker;--> statement-breakpoint
-- Templates are archived, runs and tasks cancelled, answers overwritten with audit; never deleted.
REVOKE DELETE, TRUNCATE ON checklist_templates, checklist_runs, checklist_responses, project_tasks FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE checklist_templates ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON checklist_templates TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE checklist_template_versions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON checklist_template_versions TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE checklist_runs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON checklist_runs TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE checklist_responses ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON checklist_responses TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE signatures ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON signatures TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE project_tasks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON project_tasks TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- New permissions for existing organizations' system roles (matches @fsm/domain ROLE_TEMPLATES).
INSERT INTO role_permissions (organization_id, role_id, permission_key)
SELECT r.organization_id, r.id, p.key
FROM roles r
JOIN (VALUES
  ('owner', 'task.manage'), ('owner', 'checklist.template.manage'),
  ('admin', 'task.manage'), ('admin', 'checklist.template.manage'),
  ('dispatcher', 'task.manage')
) AS p(system_key, key) ON p.system_key = r.system_key
ON CONFLICT DO NOTHING;
