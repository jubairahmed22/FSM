CREATE TABLE "project_group_members" (
	"organization_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"added_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_group_members_organization_id_group_id_project_id_pk" PRIMARY KEY("organization_id","group_id","project_id")
);
--> statement-breakpoint
CREATE TABLE "project_groups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"created_by_user_id" uuid,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_groups_org_id_unique" UNIQUE("organization_id","id")
);
--> statement-breakpoint
ALTER TABLE "project_group_members" ADD CONSTRAINT "project_group_members_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_group_members" ADD CONSTRAINT "project_group_members_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_group_members" ADD CONSTRAINT "project_group_members_group_fk" FOREIGN KEY ("organization_id","group_id") REFERENCES "public"."project_groups"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_group_members" ADD CONSTRAINT "project_group_members_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."work_projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_groups" ADD CONSTRAINT "project_groups_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_groups" ADD CONSTRAINT "project_groups_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_group_members_project_idx" ON "project_group_members" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_groups_live_name_unique" ON "project_groups" USING btree ("organization_id",lower("name")) WHERE "project_groups"."archived_at" is null;--> statement-breakpoint
CREATE TRIGGER project_groups_set_updated_at BEFORE UPDATE ON project_groups
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON project_groups FROM fsm_app, fsm_worker;--> statement-breakpoint
REVOKE TRUNCATE ON project_group_members FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE project_groups ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON project_groups TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE project_group_members ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON project_group_members TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
