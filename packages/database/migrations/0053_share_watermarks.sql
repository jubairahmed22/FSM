CREATE TABLE "share_link_watermarks" (
	"organization_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"object_key" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"width" integer,
	"height" integer,
	"size_bytes" bigint,
	"failure_reason" text,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "share_link_watermarks_organization_id_link_id_asset_id_pk" PRIMARY KEY("organization_id","link_id","asset_id"),
	CONSTRAINT "share_link_watermarks_key_unique" UNIQUE("object_key"),
	CONSTRAINT "share_link_watermarks_status_check" CHECK ("share_link_watermarks"."status" in ('pending', 'ready', 'failed')),
	CONSTRAINT "share_link_watermarks_key_check" CHECK ("share_link_watermarks"."object_key" = 'organizations/' || "share_link_watermarks"."organization_id"::text || '/shares/' || "share_link_watermarks"."link_id"::text || '/' || "share_link_watermarks"."asset_id"::text || '.jpg'),
	CONSTRAINT "share_link_watermarks_result_check" CHECK (("share_link_watermarks"."status" = 'failed') = ("share_link_watermarks"."failure_reason" is not null)
        and ("share_link_watermarks"."status" <> 'ready' or ("share_link_watermarks"."width" is not null and "share_link_watermarks"."height" is not null and "share_link_watermarks"."size_bytes" is not null)))
);
--> statement-breakpoint
ALTER TABLE "share_links" ADD COLUMN "watermark" jsonb;--> statement-breakpoint
ALTER TABLE "share_link_watermarks" ADD CONSTRAINT "share_link_watermarks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_link_watermarks" ADD CONSTRAINT "share_link_watermarks_item_fk" FOREIGN KEY ("organization_id","link_id","asset_id") REFERENCES "public"."share_link_media"("organization_id","link_id","asset_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "share_link_watermarks_pending_idx" ON "share_link_watermarks" USING btree ("organization_id","link_id") WHERE "share_link_watermarks"."status" = 'pending';--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_watermark_check" CHECK ("share_links"."watermark" is null or "share_links"."kind" = 'gallery');--> statement-breakpoint
CREATE TRIGGER share_link_watermarks_set_updated_at BEFORE UPDATE ON share_link_watermarks
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON share_link_watermarks FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE share_link_watermarks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON share_link_watermarks TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
