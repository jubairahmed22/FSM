CREATE TABLE "media_annotation_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"objects" jsonb NOT NULL,
	"shareable" boolean DEFAULT false NOT NULL,
	"author_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_annotation_revisions_asset_revision_unique" UNIQUE("organization_id","asset_id","revision"),
	CONSTRAINT "media_annotation_revisions_revision_check" CHECK ("media_annotation_revisions"."revision" >= 1),
	CONSTRAINT "media_annotation_revisions_objects_check" CHECK (jsonb_typeof("media_annotation_revisions"."objects") = 'array' and jsonb_array_length("media_annotation_revisions"."objects") <= 200)
);
--> statement-breakpoint
CREATE TABLE "media_comparisons" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"title" text NOT NULL,
	"caption" text DEFAULT '' NOT NULL,
	"before_asset_id" uuid NOT NULL,
	"after_asset_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"customer_visible" boolean DEFAULT false NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_comparisons_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "media_comparisons_distinct_check" CHECK ("media_comparisons"."before_asset_id" <> "media_comparisons"."after_asset_id"),
	CONSTRAINT "media_comparisons_title_check" CHECK (length("media_comparisons"."title") between 1 and 120),
	CONSTRAINT "media_comparisons_caption_check" CHECK (length("media_comparisons"."caption") <= 1000)
);
--> statement-breakpoint
ALTER TABLE "project_comments" ADD COLUMN "annotation_revision" integer;--> statement-breakpoint
ALTER TABLE "media_annotation_revisions" ADD CONSTRAINT "media_annotation_revisions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_annotation_revisions" ADD CONSTRAINT "media_annotation_revisions_asset_fk" FOREIGN KEY ("organization_id","asset_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_annotation_revisions" ADD CONSTRAINT "media_annotation_revisions_author_fk" FOREIGN KEY ("organization_id","author_user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_comparisons" ADD CONSTRAINT "media_comparisons_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_comparisons" ADD CONSTRAINT "media_comparisons_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."work_projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_comparisons" ADD CONSTRAINT "media_comparisons_before_fk" FOREIGN KEY ("organization_id","before_asset_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_comparisons" ADD CONSTRAINT "media_comparisons_after_fk" FOREIGN KEY ("organization_id","after_asset_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_comparisons" ADD CONSTRAINT "media_comparisons_creator_fk" FOREIGN KEY ("organization_id","created_by_user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_comparisons_project_idx" ON "media_comparisons" USING btree ("organization_id","project_id","position");--> statement-breakpoint
CREATE TRIGGER media_comparisons_set_updated_at BEFORE UPDATE ON media_comparisons
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- Markup revisions are append-only evidence; pairs are archived, not deleted.
REVOKE UPDATE, DELETE, TRUNCATE ON media_annotation_revisions FROM fsm_app, fsm_worker;--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON media_comparisons FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE media_annotation_revisions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON media_annotation_revisions TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE media_comparisons ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON media_comparisons TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
