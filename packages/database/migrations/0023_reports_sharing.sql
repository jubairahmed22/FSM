CREATE TABLE "project_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"template" text NOT NULL,
	"title" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"include_job_facts" boolean DEFAULT true NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_reports_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "project_reports_template_check" CHECK ("project_reports"."template" in ('completion', 'inspection', 'progress', 'damage')),
	CONSTRAINT "project_reports_title_check" CHECK (length("project_reports"."title") between 1 and 200),
	CONSTRAINT "project_reports_summary_check" CHECK (length("project_reports"."summary") <= 10000)
);
--> statement-breakpoint
CREATE TABLE "report_items" (
	"organization_id" uuid NOT NULL,
	"report_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"asset_id" uuid,
	"comparison_id" uuid,
	"caption" text DEFAULT '' NOT NULL,
	CONSTRAINT "report_items_organization_id_report_id_position_pk" PRIMARY KEY("organization_id","report_id","position"),
	CONSTRAINT "report_items_position_check" CHECK ("report_items"."position" between 0 and 59),
	CONSTRAINT "report_items_kind_check" CHECK (("report_items"."kind" = 'photo' and "report_items"."asset_id" is not null and "report_items"."comparison_id" is null) or ("report_items"."kind" = 'comparison' and "report_items"."comparison_id" is not null and "report_items"."asset_id" is null)),
	CONSTRAINT "report_items_caption_check" CHECK (length("report_items"."caption") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "report_revision_media" (
	"organization_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	CONSTRAINT "report_revision_media_organization_id_revision_id_asset_id_pk" PRIMARY KEY("organization_id","revision_id","asset_id")
);
--> statement-breakpoint
CREATE TABLE "report_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"report_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"state" text DEFAULT 'pending_review' NOT NULL,
	"content" jsonb NOT NULL,
	"pdf_status" text DEFAULT 'pending' NOT NULL,
	"pdf_key" text,
	"pdf_sha256" text,
	"pdf_size_bytes" bigint,
	"pdf_failure" text,
	"created_by_user_id" uuid NOT NULL,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	"revoked_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_revisions_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "report_revisions_report_revision_unique" UNIQUE("organization_id","report_id","revision"),
	CONSTRAINT "report_revisions_revision_check" CHECK ("report_revisions"."revision" >= 1),
	CONSTRAINT "report_revisions_state_check" CHECK ("report_revisions"."state" in ('pending_review', 'approved', 'superseded', 'revoked')),
	CONSTRAINT "report_revisions_pdf_status_check" CHECK ("report_revisions"."pdf_status" in ('pending', 'ready', 'failed')),
	CONSTRAINT "report_revisions_pdf_ready_check" CHECK (("report_revisions"."pdf_status" = 'ready') = ("report_revisions"."pdf_key" is not null and "report_revisions"."pdf_sha256" is not null)),
	CONSTRAINT "report_revisions_pdf_key_check" CHECK ("report_revisions"."pdf_key" is null or "report_revisions"."pdf_key" = 'organizations/' || "report_revisions"."organization_id"::text || '/reports/' || "report_revisions"."report_id"::text || '/r' || "report_revisions"."revision"::text || '.pdf'),
	CONSTRAINT "report_revisions_approved_check" CHECK ("report_revisions"."state" = 'pending_review' or "report_revisions"."state" = 'revoked' or ("report_revisions"."reviewed_by_user_id" is not null and "report_revisions"."reviewed_at" is not null and "report_revisions"."pdf_status" = 'ready')),
	CONSTRAINT "report_revisions_revoked_check" CHECK (("report_revisions"."state" = 'revoked') = ("report_revisions"."revoked_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "share_access_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"outcome" text NOT NULL,
	"client_hash" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "share_access_events_outcome_check" CHECK ("share_access_events"."outcome" in ('viewed', 'downloaded', 'denied_expired', 'denied_revoked', 'denied_passcode')),
	CONSTRAINT "share_access_events_user_agent_check" CHECK (length("share_access_events"."user_agent") <= 300)
);
--> statement-breakpoint
CREATE TABLE "share_link_media" (
	"organization_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"asset_id" uuid NOT NULL,
	"caption" text DEFAULT '' NOT NULL,
	"annotation_revision" integer,
	CONSTRAINT "share_link_media_organization_id_link_id_position_pk" PRIMARY KEY("organization_id","link_id","position"),
	CONSTRAINT "share_link_media_asset_unique" UNIQUE("organization_id","link_id","asset_id"),
	CONSTRAINT "share_link_media_position_check" CHECK ("share_link_media"."position" between 0 and 99)
);
--> statement-breakpoint
CREATE TABLE "share_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"report_revision_id" uuid,
	"title" text NOT NULL,
	"recipient_email" text,
	"token_hash" text NOT NULL,
	"passcode_hash" text,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"last_accessed_at" timestamp with time zone,
	"access_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "share_links_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "share_links_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "share_links_kind_check" CHECK ("share_links"."kind" in ('report', 'gallery')),
	CONSTRAINT "share_links_target_check" CHECK (("share_links"."kind" = 'report') = ("share_links"."report_revision_id" is not null)),
	CONSTRAINT "share_links_title_check" CHECK (length("share_links"."title") between 1 and 200),
	CONSTRAINT "share_links_token_hash_check" CHECK ("share_links"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "share_links_expiry_check" CHECK ("share_links"."expires_at" > "share_links"."created_at" and "share_links"."expires_at" <= "share_links"."created_at" + interval '366 days'),
	CONSTRAINT "share_links_revoked_check" CHECK (("share_links"."revoked_at" is null) = ("share_links"."revoked_by_user_id" is null))
);
--> statement-breakpoint
ALTER TABLE "project_reports" ADD CONSTRAINT "project_reports_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_reports" ADD CONSTRAINT "project_reports_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."work_projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_reports" ADD CONSTRAINT "project_reports_creator_fk" FOREIGN KEY ("organization_id","created_by_user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_items" ADD CONSTRAINT "report_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_items" ADD CONSTRAINT "report_items_report_fk" FOREIGN KEY ("organization_id","report_id") REFERENCES "public"."project_reports"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_items" ADD CONSTRAINT "report_items_asset_fk" FOREIGN KEY ("organization_id","asset_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_items" ADD CONSTRAINT "report_items_comparison_fk" FOREIGN KEY ("organization_id","comparison_id") REFERENCES "public"."media_comparisons"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_revision_media" ADD CONSTRAINT "report_revision_media_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_revision_media" ADD CONSTRAINT "report_revision_media_revision_fk" FOREIGN KEY ("organization_id","revision_id") REFERENCES "public"."report_revisions"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_revision_media" ADD CONSTRAINT "report_revision_media_asset_fk" FOREIGN KEY ("organization_id","asset_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_revisions" ADD CONSTRAINT "report_revisions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_revisions" ADD CONSTRAINT "report_revisions_report_fk" FOREIGN KEY ("organization_id","report_id") REFERENCES "public"."project_reports"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_revisions" ADD CONSTRAINT "report_revisions_creator_fk" FOREIGN KEY ("organization_id","created_by_user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_revisions" ADD CONSTRAINT "report_revisions_reviewer_fk" FOREIGN KEY ("organization_id","reviewed_by_user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_access_events" ADD CONSTRAINT "share_access_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_access_events" ADD CONSTRAINT "share_access_events_link_fk" FOREIGN KEY ("organization_id","link_id") REFERENCES "public"."share_links"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_link_media" ADD CONSTRAINT "share_link_media_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_link_media" ADD CONSTRAINT "share_link_media_link_fk" FOREIGN KEY ("organization_id","link_id") REFERENCES "public"."share_links"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_link_media" ADD CONSTRAINT "share_link_media_asset_fk" FOREIGN KEY ("organization_id","asset_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."work_projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_revision_fk" FOREIGN KEY ("organization_id","report_revision_id") REFERENCES "public"."report_revisions"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_creator_fk" FOREIGN KEY ("organization_id","created_by_user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_revoker_fk" FOREIGN KEY ("organization_id","revoked_by_user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_reports_project_idx" ON "project_reports" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE INDEX "report_revision_media_asset_idx" ON "report_revision_media" USING btree ("organization_id","asset_id");--> statement-breakpoint
CREATE INDEX "share_access_events_link_idx" ON "share_access_events" USING btree ("organization_id","link_id","created_at");--> statement-breakpoint
CREATE INDEX "share_links_project_idx" ON "share_links" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE INDEX "share_links_revision_idx" ON "share_links" USING btree ("organization_id","report_revision_id");--> statement-breakpoint
CREATE TRIGGER project_reports_set_updated_at BEFORE UPDATE ON project_reports
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER report_revisions_set_updated_at BEFORE UPDATE ON report_revisions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER share_links_set_updated_at BEFORE UPDATE ON share_links
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- VIS-021 (C.5.7): a generated revision is frozen. Only its review state and PDF result change,
-- and the state moves only forward (pending_review → approved → superseded; any → revoked).
CREATE FUNCTION report_revisions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.organization_id, NEW.report_id, NEW.revision, NEW.content, NEW.created_by_user_id)
     IS DISTINCT FROM
     (OLD.organization_id, OLD.report_id, OLD.revision, OLD.content, OLD.created_by_user_id) THEN
    RAISE EXCEPTION 'report revision % is generated and cannot be changed', OLD.revision
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.pdf_status = 'ready' AND (NEW.pdf_status, NEW.pdf_key, NEW.pdf_sha256)
     IS DISTINCT FROM (OLD.pdf_status, OLD.pdf_key, OLD.pdf_sha256) THEN
    RAISE EXCEPTION 'the PDF of report revision % cannot be replaced', OLD.revision
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state AND NOT (
    (OLD.state = 'pending_review' AND NEW.state IN ('approved', 'revoked')) OR
    (OLD.state = 'approved' AND NEW.state IN ('superseded', 'revoked')) OR
    (OLD.state = 'superseded' AND NEW.state = 'revoked')
  ) THEN
    RAISE EXCEPTION 'report revision cannot move from % to %', OLD.state, NEW.state
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER report_revisions_guard BEFORE UPDATE ON report_revisions
  FOR EACH ROW EXECUTE FUNCTION report_revisions_guard();--> statement-breakpoint
-- At most one approved revision per report.
CREATE UNIQUE INDEX report_revisions_one_approved ON report_revisions (organization_id, report_id)
  WHERE state = 'approved';--> statement-breakpoint
-- VIS-019: what a link exposes never changes after it is created; it can only be revoked.
CREATE FUNCTION share_links_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.organization_id, NEW.project_id, NEW.kind, NEW.report_revision_id, NEW.title,
      NEW.recipient_email, NEW.token_hash, NEW.passcode_hash, NEW.expires_at,
      NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.organization_id, OLD.project_id, OLD.kind, OLD.report_revision_id, OLD.title,
      OLD.recipient_email, OLD.token_hash, OLD.passcode_hash, OLD.expires_at,
      OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a share link cannot be changed; revoke it and create a new one'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    RAISE EXCEPTION 'a revoked share link stays revoked' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER share_links_guard BEFORE UPDATE ON share_links
  FOR EACH ROW EXECUTE FUNCTION share_links_guard();--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON report_revision_media, share_link_media, share_access_events
  FROM fsm_app, fsm_worker;--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON report_revisions, share_links FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE project_reports ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON project_reports TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE report_items ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON report_items TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE report_revisions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON report_revisions TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE report_revision_media ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON report_revision_media TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE share_links ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON share_links TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE share_link_media ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON share_link_media TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE share_access_events ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON share_access_events TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- VIS-019: the anonymous share page has no tenant context yet. This reveals only the organization
-- and link id for an exact token hash, revoked and expired included so the attempt can be logged
-- against the right link; everything else runs under RLS.
CREATE FUNCTION share_link_lookup(p_token_hash text)
  RETURNS TABLE (organization_id uuid, link_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT organization_id, id FROM share_links WHERE token_hash = p_token_hash $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION share_link_lookup(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION share_link_lookup(text) TO fsm_app;--> statement-breakpoint
-- Plan §12.4 permissions for existing organizations' system roles (matches ROLE_TEMPLATES).
INSERT INTO role_permissions (organization_id, role_id, permission_key)
SELECT r.organization_id, r.id, p.key
FROM roles r
JOIN (VALUES
  ('owner', 'report.create'), ('owner', 'report.approve'), ('owner', 'share.manage'),
  ('admin', 'report.create'), ('admin', 'report.approve'), ('admin', 'share.manage'),
  ('dispatcher', 'report.create'), ('dispatcher', 'share.manage'),
  ('technician', 'report.create'),
  ('finance', 'report.create'), ('finance', 'report.approve'), ('finance', 'share.manage')
) AS p(system_key, key) ON p.system_key = r.system_key
ON CONFLICT DO NOTHING;
