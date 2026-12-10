CREATE TABLE "media_album_items" (
	"organization_id" uuid NOT NULL,
	"album_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"added_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_album_items_organization_id_album_id_asset_id_pk" PRIMARY KEY("organization_id","album_id","asset_id")
);
--> statement-breakpoint
CREATE TABLE "media_albums" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_albums_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "media_albums_name_check" CHECK (length("media_albums"."name") between 1 and 80),
	CONSTRAINT "media_albums_description_check" CHECK (length("media_albums"."description") <= 1000)
);
--> statement-breakpoint
ALTER TABLE "media_album_items" ADD CONSTRAINT "media_album_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_album_items" ADD CONSTRAINT "media_album_items_album_fk" FOREIGN KEY ("organization_id","album_id") REFERENCES "public"."media_albums"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_album_items" ADD CONSTRAINT "media_album_items_asset_fk" FOREIGN KEY ("organization_id","asset_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_album_items" ADD CONSTRAINT "media_album_items_adder_fk" FOREIGN KEY ("organization_id","added_by_user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_albums" ADD CONSTRAINT "media_albums_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_albums" ADD CONSTRAINT "media_albums_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."work_projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_albums" ADD CONSTRAINT "media_albums_creator_fk" FOREIGN KEY ("organization_id","created_by_user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_album_items_asset_idx" ON "media_album_items" USING btree ("organization_id","asset_id");--> statement-breakpoint
CREATE INDEX "media_albums_project_idx" ON "media_albums" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE TRIGGER media_albums_set_updated_at BEFORE UPDATE ON media_albums
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- Albums are archived, not deleted; membership is a removable set.
REVOKE DELETE, TRUNCATE ON media_albums FROM fsm_app, fsm_worker;--> statement-breakpoint
REVOKE TRUNCATE ON media_album_items FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE media_albums ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON media_albums TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE media_album_items ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON media_album_items TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- The company feed (C.5.5) pages through recent uploads.
CREATE INDEX media_assets_feed_idx ON media_assets (organization_id, id DESC)
  WHERE archived_at IS NULL AND status IN ('processing', 'ready');
