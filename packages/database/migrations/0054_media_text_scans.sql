CREATE TABLE "media_text_scans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"engine" text,
	"raw_text" text,
	"text" text,
	"confidence" integer,
	"failure_reason" text,
	"requested_by_user_id" uuid NOT NULL,
	"edited_by_user_id" uuid,
	"edited_at" timestamp with time zone,
	"processed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_text_scans_asset_unique" UNIQUE("organization_id","asset_id"),
	CONSTRAINT "media_text_scans_status_check" CHECK ("media_text_scans"."status" in ('pending', 'ready', 'failed')),
	CONSTRAINT "media_text_scans_ready_check" CHECK ("media_text_scans"."status" <> 'ready' or ("media_text_scans"."text" is not null and "media_text_scans"."raw_text" is not null)),
	CONSTRAINT "media_text_scans_text_check" CHECK (("media_text_scans"."text" is null or length("media_text_scans"."text") <= 5000) and ("media_text_scans"."raw_text" is null or length("media_text_scans"."raw_text") <= 5000)),
	CONSTRAINT "media_text_scans_confidence_check" CHECK ("media_text_scans"."confidence" is null or "media_text_scans"."confidence" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "media_text_scans" ADD CONSTRAINT "media_text_scans_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_text_scans" ADD CONSTRAINT "media_text_scans_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_text_scans" ADD CONSTRAINT "media_text_scans_edited_by_user_id_users_id_fk" FOREIGN KEY ("edited_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_text_scans" ADD CONSTRAINT "media_text_scans_asset_fk" FOREIGN KEY ("organization_id","asset_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_text_scans_pending_idx" ON "media_text_scans" USING btree ("organization_id","created_at") WHERE "media_text_scans"."status" = 'pending';--> statement-breakpoint
CREATE TRIGGER media_text_scans_set_updated_at BEFORE UPDATE ON media_text_scans
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON media_text_scans FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE media_text_scans ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON media_text_scans TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
