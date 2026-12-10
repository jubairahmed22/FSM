CREATE TABLE "media_assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"job_id" uuid,
	"visit_id" uuid,
	"kind" text NOT NULL,
	"status" text DEFAULT 'uploading' NOT NULL,
	"failure_reason" text,
	"category" text,
	"caption" text DEFAULT '' NOT NULL,
	"original_filename" text NOT NULL,
	"object_key" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"checksum_sha256" text NOT NULL,
	"width" integer,
	"height" integer,
	"captured_at" timestamp with time zone,
	"captured_tz_offset_minutes" integer,
	"latitude" numeric(9, 6),
	"longitude" numeric(9, 6),
	"location_accuracy_m" numeric(9, 2),
	"location_source" text,
	"device" text,
	"uploaded_by_user_id" uuid NOT NULL,
	"upload_expires_at" timestamp with time zone,
	"uploaded_at" timestamp with time zone,
	"processed_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"archived_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_assets_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "media_assets_object_key_unique" UNIQUE("object_key"),
	CONSTRAINT "media_assets_kind_check" CHECK ("media_assets"."kind" in ('photo', 'video', 'document')),
	CONSTRAINT "media_assets_status_check" CHECK ("media_assets"."status" in ('uploading', 'processing', 'ready', 'failed')),
	CONSTRAINT "media_assets_category_check" CHECK ("media_assets"."category" is null or "media_assets"."category" in ('before', 'during', 'after', 'issue', 'completed_work', 'serial_label', 'safety', 'other')),
	CONSTRAINT "media_assets_location_check" CHECK (("media_assets"."latitude" is null) = ("media_assets"."longitude" is null)
        and ("media_assets"."latitude" is null or ("media_assets"."latitude" between -90 and 90 and "media_assets"."longitude" between -180 and 180))
        and ("media_assets"."latitude" is null or "media_assets"."location_source" is not null)),
	CONSTRAINT "media_assets_location_source_check" CHECK ("media_assets"."location_source" is null or "media_assets"."location_source" in ('device', 'exif', 'manual')),
	CONSTRAINT "media_assets_checksum_check" CHECK ("media_assets"."checksum_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "media_assets_size_check" CHECK ("media_assets"."size_bytes" > 0),
	CONSTRAINT "media_assets_key_check" CHECK ("media_assets"."object_key" = 'organizations/' || "media_assets"."organization_id"::text || '/media/' || "media_assets"."id"::text || '/original'),
	CONSTRAINT "media_assets_caption_check" CHECK (length("media_assets"."caption") <= 2000),
	CONSTRAINT "media_assets_failed_check" CHECK (("media_assets"."status" = 'failed') = ("media_assets"."failure_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "media_variants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"object_key" text NOT NULL,
	"content_type" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"size_bytes" bigint NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_variants_asset_purpose_unique" UNIQUE("organization_id","asset_id","purpose"),
	CONSTRAINT "media_variants_purpose_check" CHECK ("media_variants"."purpose" in ('thumbnail', 'preview')),
	CONSTRAINT "media_variants_key_check" CHECK ("media_variants"."object_key" like 'organizations/' || "media_variants"."organization_id"::text || '/media/' || "media_variants"."asset_id"::text || '/%')
);
--> statement-breakpoint
CREATE TABLE "work_projects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"customer_id" uuid NOT NULL,
	"service_location_id" uuid,
	"job_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"timezone" text NOT NULL,
	"created_by_user_id" uuid,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_projects_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "work_projects_status_check" CHECK ("work_projects"."status" in ('active', 'completed')),
	CONSTRAINT "work_projects_name_check" CHECK (length("work_projects"."name") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."work_projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_job_fk" FOREIGN KEY ("organization_id","job_id") REFERENCES "public"."jobs"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_visit_fk" FOREIGN KEY ("organization_id","visit_id") REFERENCES "public"."job_visits"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_uploader_fk" FOREIGN KEY ("organization_id","uploaded_by_user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_variants" ADD CONSTRAINT "media_variants_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_variants" ADD CONSTRAINT "media_variants_asset_fk" FOREIGN KEY ("organization_id","asset_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_projects" ADD CONSTRAINT "work_projects_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_projects" ADD CONSTRAINT "work_projects_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_projects" ADD CONSTRAINT "work_projects_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "public"."customers"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_projects" ADD CONSTRAINT "work_projects_location_fk" FOREIGN KEY ("organization_id","service_location_id") REFERENCES "public"."service_locations"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_projects" ADD CONSTRAINT "work_projects_job_fk" FOREIGN KEY ("organization_id","job_id") REFERENCES "public"."jobs"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_assets_org_project_idx" ON "media_assets" USING btree ("organization_id","project_id","id");--> statement-breakpoint
CREATE INDEX "media_assets_org_job_idx" ON "media_assets" USING btree ("organization_id","job_id");--> statement-breakpoint
CREATE INDEX "media_assets_upload_expiry_idx" ON "media_assets" USING btree ("upload_expires_at") WHERE "media_assets"."status" = 'uploading';--> statement-breakpoint
CREATE UNIQUE INDEX "work_projects_org_job_unique" ON "work_projects" USING btree ("organization_id","job_id") WHERE "work_projects"."job_id" is not null;--> statement-breakpoint
CREATE INDEX "work_projects_org_customer_idx" ON "work_projects" USING btree ("organization_id","customer_id");--> statement-breakpoint
CREATE INDEX "work_projects_org_archived_idx" ON "work_projects" USING btree ("organization_id","archived_at","id");--> statement-breakpoint
CREATE TRIGGER work_projects_set_updated_at BEFORE UPDATE ON work_projects
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER media_assets_set_updated_at BEFORE UPDATE ON media_assets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER media_variants_set_updated_at BEFORE UPDATE ON media_variants
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- VIS-005: once an upload is confirmed the original is evidence. Its object, type, size and
-- checksum can never change, and nothing moves it back to "uploading".
CREATE FUNCTION media_assets_original_immutable() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'uploading' AND (
       NEW.object_key IS DISTINCT FROM OLD.object_key
    OR NEW.content_type IS DISTINCT FROM OLD.content_type
    OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
    OR NEW.checksum_sha256 IS DISTINCT FROM OLD.checksum_sha256
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.uploaded_by_user_id IS DISTINCT FROM OLD.uploaded_by_user_id
    OR NEW.status = 'uploading'
  ) THEN
    RAISE EXCEPTION 'media original is immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER media_assets_original_immutable BEFORE UPDATE ON media_assets
  FOR EACH ROW EXECUTE FUNCTION media_assets_original_immutable();--> statement-breakpoint
-- Projects and media are archived, never deleted. Derivatives may be regenerated.
REVOKE DELETE, TRUNCATE ON work_projects, media_assets FROM fsm_app, fsm_worker;--> statement-breakpoint
REVOKE TRUNCATE ON media_variants FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE work_projects ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON work_projects TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE media_assets ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON media_assets TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE media_variants ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON media_variants TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- C.1: every existing job gets its primary Work Project.
INSERT INTO work_projects (id, organization_id, name, customer_id, service_location_id, job_id, timezone, created_by_user_id, created_at)
SELECT uuidv7(), j.organization_id, j.number || ' · ' || left(j.title, 180), j.customer_id,
       j.service_location_id, j.id, o.timezone, j.created_by_user_id, j.created_at
FROM jobs j JOIN organizations o ON o.id = j.organization_id
WHERE NOT EXISTS (SELECT 1 FROM work_projects p WHERE p.organization_id = j.organization_id AND p.job_id = j.id);--> statement-breakpoint
-- Appendix C.9 permissions for existing organizations' system roles (matches @fsm/domain ROLE_TEMPLATES).
INSERT INTO role_permissions (organization_id, role_id, permission_key)
SELECT r.organization_id, r.id, p.key
FROM roles r
JOIN (VALUES
  ('owner', 'project.read'), ('owner', 'project.read_assigned'), ('owner', 'project.manage'),
  ('owner', 'media.upload'), ('owner', 'media.manage'), ('owner', 'media.delete'),
  ('admin', 'project.read'), ('admin', 'project.read_assigned'), ('admin', 'project.manage'),
  ('admin', 'media.upload'), ('admin', 'media.manage'), ('admin', 'media.delete'),
  ('dispatcher', 'project.read'), ('dispatcher', 'project.manage'), ('dispatcher', 'media.upload'),
  ('dispatcher', 'media.manage'),
  ('technician', 'project.read_assigned'), ('technician', 'media.upload'),
  ('finance', 'project.read'), ('finance', 'media.upload'),
  ('read_only', 'project.read')
) AS p(system_key, key) ON p.system_key = r.system_key
ON CONFLICT DO NOTHING;
