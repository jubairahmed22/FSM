CREATE TABLE "report_signatures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"report_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"document_sha256" text NOT NULL,
	"signer_name" text NOT NULL,
	"signer_role" text NOT NULL,
	"intent" text NOT NULL,
	"statement" text NOT NULL,
	"consent_text" text NOT NULL,
	"image_png" "bytea" NOT NULL,
	"image_sha256" text NOT NULL,
	"captured_by_user_id" uuid,
	"ip_address" text,
	"user_agent" text,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_signatures_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "report_signatures_name_check" CHECK (char_length("report_signatures"."signer_name") between 1 and 120),
	CONSTRAINT "report_signatures_role_check" CHECK ("report_signatures"."signer_role" in ('customer', 'site_contact', 'other')),
	CONSTRAINT "report_signatures_intent_check" CHECK ("report_signatures"."intent" in ('approve', 'acknowledge', 'accept_completion')),
	CONSTRAINT "report_signatures_statement_check" CHECK (char_length("report_signatures"."statement") between 1 and 2000),
	CONSTRAINT "report_signatures_consent_check" CHECK (char_length("report_signatures"."consent_text") between 1 and 1000),
	CONSTRAINT "report_signatures_image_check" CHECK (octet_length("report_signatures"."image_png") between 8 and 300000),
	CONSTRAINT "report_signatures_hash_check" CHECK ("report_signatures"."image_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "report_signatures_document_check" CHECK ("report_signatures"."document_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "report_signatures_user_agent_check" CHECK (char_length("report_signatures"."user_agent") <= 500)
);
--> statement-breakpoint
ALTER TABLE "report_signatures" ADD CONSTRAINT "report_signatures_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_signatures" ADD CONSTRAINT "report_signatures_captured_by_user_id_users_id_fk" FOREIGN KEY ("captured_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_signatures" ADD CONSTRAINT "report_signatures_report_fk" FOREIGN KEY ("organization_id","report_id") REFERENCES "public"."project_reports"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_signatures" ADD CONSTRAINT "report_signatures_revision_fk" FOREIGN KEY ("organization_id","revision_id") REFERENCES "public"."report_revisions"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_signatures_revision_idx" ON "report_signatures" USING btree ("organization_id","revision_id");--> statement-breakpoint
-- VIS-025: a signature is evidence of what was signed. It is only taken on an approved revision,
-- names that revision's number and PDF hash, and never changes or goes away.
CREATE FUNCTION report_signatures_check_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r report_revisions%ROWTYPE;
BEGIN
  SELECT * INTO r FROM report_revisions
   WHERE organization_id = NEW.organization_id AND id = NEW.revision_id;
  IF r.report_id IS DISTINCT FROM NEW.report_id OR r.revision IS DISTINCT FROM NEW.revision THEN
    RAISE EXCEPTION 'signature does not match its report revision' USING ERRCODE = 'check_violation';
  END IF;
  IF r.state <> 'approved' OR r.pdf_sha256 IS DISTINCT FROM NEW.document_sha256 THEN
    RAISE EXCEPTION 'only the approved PDF of report revision % can be signed', r.revision
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER report_signatures_check_revision BEFORE INSERT ON report_signatures
  FOR EACH ROW EXECUTE FUNCTION report_signatures_check_revision();--> statement-breakpoint
CREATE FUNCTION report_revisions_keep_signed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.state = 'revoked' AND OLD.state <> 'revoked' AND EXISTS (
    SELECT 1 FROM report_signatures s
     WHERE s.organization_id = OLD.organization_id AND s.revision_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'report revision % is signed and cannot be revoked', OLD.revision
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER report_revisions_keep_signed BEFORE UPDATE ON report_revisions
  FOR EACH ROW EXECUTE FUNCTION report_revisions_keep_signed();--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON report_signatures FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE report_signatures ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON report_signatures TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
