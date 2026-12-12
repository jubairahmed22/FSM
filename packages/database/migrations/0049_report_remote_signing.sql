ALTER TABLE "share_access_events" DROP CONSTRAINT "share_access_events_outcome_check";--> statement-breakpoint
ALTER TABLE "report_signatures" ADD COLUMN "share_link_id" uuid;--> statement-breakpoint
ALTER TABLE "share_links" ADD COLUMN "signature_intent" text;--> statement-breakpoint
ALTER TABLE "report_signatures" ADD CONSTRAINT "report_signatures_share_link_fk" FOREIGN KEY ("organization_id","share_link_id") REFERENCES "public"."share_links"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "report_signatures_share_link_unique" ON "report_signatures" USING btree ("share_link_id") WHERE "report_signatures"."share_link_id" is not null;--> statement-breakpoint
ALTER TABLE "report_signatures" ADD CONSTRAINT "report_signatures_source_check" CHECK ("report_signatures"."captured_by_user_id" is null or "report_signatures"."share_link_id" is null);--> statement-breakpoint
ALTER TABLE "share_access_events" ADD CONSTRAINT "share_access_events_outcome_check" CHECK ("share_access_events"."outcome" in ('viewed', 'downloaded', 'denied_expired', 'denied_revoked', 'denied_passcode', 'signed'));--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_signature_check" CHECK ("share_links"."signature_intent" is null or ("share_links"."kind" = 'report' and "share_links"."signature_intent" in ('approve', 'acknowledge', 'accept_completion')));--> statement-breakpoint
-- VIS-025: a remote signature belongs to the revision its link shares, with the link's intent.
CREATE OR REPLACE FUNCTION report_signatures_check_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r report_revisions%ROWTYPE;
DECLARE l share_links%ROWTYPE;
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
  IF NEW.share_link_id IS NOT NULL THEN
    SELECT * INTO l FROM share_links
     WHERE organization_id = NEW.organization_id AND id = NEW.share_link_id;
    IF l.report_revision_id IS DISTINCT FROM NEW.revision_id
       OR l.signature_intent IS DISTINCT FROM NEW.intent THEN
      RAISE EXCEPTION 'this link does not ask for that signature' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
