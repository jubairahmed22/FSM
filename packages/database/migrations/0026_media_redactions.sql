CREATE TABLE "media_redactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"regions" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"object_key" text NOT NULL,
	"width" integer,
	"height" integer,
	"size_bytes" bigint,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"failure_reason" text,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_redactions_revision_unique" UNIQUE("organization_id","asset_id","revision"),
	CONSTRAINT "media_redactions_status_check" CHECK ("media_redactions"."status" in ('pending', 'ready', 'failed')),
	CONSTRAINT "media_redactions_regions_check" CHECK (jsonb_typeof("media_redactions"."regions") = 'array' and jsonb_array_length("media_redactions"."regions") between 1 and 200),
	CONSTRAINT "media_redactions_ready_check" CHECK ("media_redactions"."status" <> 'ready' or ("media_redactions"."width" is not null and "media_redactions"."height" is not null and "media_redactions"."size_bytes" is not null)),
	CONSTRAINT "media_redactions_key_check" CHECK ("media_redactions"."object_key" like 'organizations/' || "media_redactions"."organization_id"::text || '/media/' || "media_redactions"."asset_id"::text || '/%')
);
--> statement-breakpoint
ALTER TABLE "share_link_media" ADD COLUMN "redaction_revision" integer;--> statement-breakpoint
ALTER TABLE "media_redactions" ADD CONSTRAINT "media_redactions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_redactions" ADD CONSTRAINT "media_redactions_revision_fk" FOREIGN KEY ("organization_id","asset_id","revision") REFERENCES "public"."media_annotation_revisions"("organization_id","asset_id","revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_link_media" ADD CONSTRAINT "share_link_media_redaction_fk" FOREIGN KEY ("organization_id","asset_id","redaction_revision") REFERENCES "public"."media_redactions"("organization_id","asset_id","revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE TRIGGER media_redactions_set_updated_at BEFORE UPDATE ON media_redactions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- VIS-009 (C.5.3, C.10): what a redacted derivative hides and where it is stored never change,
-- and it moves only from pending to ready or failed, so a shared copy cannot be swapped.
CREATE FUNCTION media_redactions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.organization_id, NEW.asset_id, NEW.revision, NEW.regions, NEW.object_key, NEW.created_at)
     IS DISTINCT FROM
     (OLD.organization_id, OLD.asset_id, OLD.revision, OLD.regions, OLD.object_key, OLD.created_at)
  THEN
    RAISE EXCEPTION 'redaction of revision % cannot be changed', OLD.revision
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'pending' AND (NEW.status, NEW.width, NEW.height, NEW.size_bytes, NEW.settings)
     IS DISTINCT FROM (OLD.status, OLD.width, OLD.height, OLD.size_bytes, OLD.settings) THEN
    RAISE EXCEPTION 'redaction of revision % is already %', OLD.revision, OLD.status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER media_redactions_guard BEFORE UPDATE ON media_redactions
  FOR EACH ROW EXECUTE FUNCTION media_redactions_guard();--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON media_redactions FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE media_redactions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON media_redactions TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
