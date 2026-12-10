CREATE TABLE "media_asset_tags" (
	"organization_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_asset_tags_organization_id_asset_id_tag_id_pk" PRIMARY KEY("organization_id","asset_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "media_tags" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" "citext" NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_tags_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "media_tags_org_name_unique" UNIQUE("organization_id","name"),
	CONSTRAINT "media_tags_name_check" CHECK (length("media_tags"."name") between 1 and 50)
);
--> statement-breakpoint
CREATE TABLE "project_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"asset_id" uuid,
	"body" text NOT NULL,
	"anchor_x" numeric(5, 4),
	"anchor_y" numeric(5, 4),
	"author_user_id" uuid NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_comments_body_check" CHECK (("project_comments"."withdrawn_at" is null and length("project_comments"."body") between 1 and 5000) or ("project_comments"."withdrawn_at" is not null and "project_comments"."body" = '')),
	CONSTRAINT "project_comments_anchor_check" CHECK (("project_comments"."anchor_x" is null) = ("project_comments"."anchor_y" is null)
        and ("project_comments"."anchor_x" is null or ("project_comments"."asset_id" is not null and "project_comments"."anchor_x" between 0 and 1 and "project_comments"."anchor_y" between 0 and 1)))
);
--> statement-breakpoint
CREATE TABLE "project_labels" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" "citext" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_labels_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "project_labels_org_name_unique" UNIQUE("organization_id","name"),
	CONSTRAINT "project_labels_name_check" CHECK (length("project_labels"."name") between 1 and 50)
);
--> statement-breakpoint
CREATE TABLE "work_project_labels" (
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_project_labels_organization_id_project_id_label_id_pk" PRIMARY KEY("organization_id","project_id","label_id")
);
--> statement-breakpoint
ALTER TABLE "media_asset_tags" ADD CONSTRAINT "media_asset_tags_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_asset_tags" ADD CONSTRAINT "media_asset_tags_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_asset_tags" ADD CONSTRAINT "media_asset_tags_asset_fk" FOREIGN KEY ("organization_id","asset_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_asset_tags" ADD CONSTRAINT "media_asset_tags_tag_fk" FOREIGN KEY ("organization_id","tag_id") REFERENCES "public"."media_tags"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_tags" ADD CONSTRAINT "media_tags_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_tags" ADD CONSTRAINT "media_tags_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_comments" ADD CONSTRAINT "project_comments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_comments" ADD CONSTRAINT "project_comments_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."work_projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_comments" ADD CONSTRAINT "project_comments_asset_fk" FOREIGN KEY ("organization_id","asset_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_comments" ADD CONSTRAINT "project_comments_author_fk" FOREIGN KEY ("organization_id","author_user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_labels" ADD CONSTRAINT "project_labels_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_project_labels" ADD CONSTRAINT "work_project_labels_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_project_labels" ADD CONSTRAINT "work_project_labels_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."work_projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_project_labels" ADD CONSTRAINT "work_project_labels_label_fk" FOREIGN KEY ("organization_id","label_id") REFERENCES "public"."project_labels"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_asset_tags_tag_idx" ON "media_asset_tags" USING btree ("organization_id","tag_id");--> statement-breakpoint
CREATE INDEX "project_comments_project_idx" ON "project_comments" USING btree ("organization_id","project_id","id");--> statement-breakpoint
CREATE INDEX "project_comments_asset_idx" ON "project_comments" USING btree ("organization_id","asset_id","id");--> statement-breakpoint
CREATE INDEX "work_project_labels_label_idx" ON "work_project_labels" USING btree ("organization_id","label_id");--> statement-breakpoint
CREATE TRIGGER media_tags_set_updated_at BEFORE UPDATE ON media_tags
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER project_labels_set_updated_at BEFORE UPDATE ON project_labels
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER project_comments_set_updated_at BEFORE UPDATE ON project_comments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- Comments are withdrawn, not deleted. Tag and label links are removable sets.
REVOKE DELETE, TRUNCATE ON project_comments, media_tags, project_labels FROM fsm_app, fsm_worker;--> statement-breakpoint
REVOKE TRUNCATE ON media_asset_tags, work_project_labels FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE media_tags ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON media_tags TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE media_asset_tags ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON media_asset_tags TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE project_labels ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON project_labels TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE work_project_labels ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON work_project_labels TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE project_comments ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON project_comments TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- VIS-033: word-prefix search over captions and file names.
CREATE INDEX media_assets_search_idx ON media_assets
  USING gin (to_tsvector('simple', caption || ' ' || original_filename));
