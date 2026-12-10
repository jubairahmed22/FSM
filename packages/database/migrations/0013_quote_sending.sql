CREATE TABLE "quote_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_by_user_id" uuid,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quote_links_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "quote_links_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "quote_links_token_hash_check" CHECK ("quote_links"."token_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "quote_responses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"link_id" uuid NOT NULL,
	"action" text NOT NULL,
	"signer_name" text NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quote_responses_action_check" CHECK ("quote_responses"."action" in ('approved', 'changes_requested', 'declined')),
	CONSTRAINT "quote_responses_signer_check" CHECK (length("quote_responses"."signer_name") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "quote_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"total_minor" bigint NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"issued_by_user_id" uuid,
	CONSTRAINT "quote_revisions_number_unique" UNIQUE("organization_id","quote_id","revision"),
	CONSTRAINT "quote_revisions_revision_check" CHECK ("quote_revisions"."revision" >= 1)
);
--> statement-breakpoint
ALTER TABLE "quote_links" ADD CONSTRAINT "quote_links_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_links" ADD CONSTRAINT "quote_links_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_links" ADD CONSTRAINT "quote_links_quote_fk" FOREIGN KEY ("organization_id","quote_id") REFERENCES "public"."quotes"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_responses" ADD CONSTRAINT "quote_responses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_responses" ADD CONSTRAINT "quote_responses_revision_fk" FOREIGN KEY ("organization_id","quote_id","revision") REFERENCES "public"."quote_revisions"("organization_id","quote_id","revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_responses" ADD CONSTRAINT "quote_responses_link_fk" FOREIGN KEY ("organization_id","link_id") REFERENCES "public"."quote_links"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_revisions" ADD CONSTRAINT "quote_revisions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_revisions" ADD CONSTRAINT "quote_revisions_issued_by_user_id_users_id_fk" FOREIGN KEY ("issued_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_revisions" ADD CONSTRAINT "quote_revisions_quote_fk" FOREIGN KEY ("organization_id","quote_id") REFERENCES "public"."quotes"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quote_links_quote_idx" ON "quote_links" USING btree ("organization_id","quote_id");--> statement-breakpoint
CREATE INDEX "quote_responses_quote_idx" ON "quote_responses" USING btree ("organization_id","quote_id");--> statement-breakpoint
CREATE TRIGGER quote_links_set_updated_at BEFORE UPDATE ON quote_links
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- C-1: issued revisions and customer responses are immutable evidence.
REVOKE UPDATE, DELETE, TRUNCATE ON quote_revisions, quote_responses FROM fsm_app, fsm_worker;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON quote_links FROM fsm_app, fsm_worker;
--> statement-breakpoint
ALTER TABLE quote_revisions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON quote_revisions TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint
ALTER TABLE quote_links ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON quote_links TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint
ALTER TABLE quote_responses ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON quote_responses TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint
-- QUO-003: the anonymous customer page has no tenant context yet. This reveals only the
-- organization and quote of an active link for an exact token hash; the rest runs under RLS.
CREATE FUNCTION quote_link_lookup(p_token_hash text)
  RETURNS TABLE (organization_id uuid, quote_id uuid, link_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT organization_id, quote_id, id FROM quote_links
      WHERE token_hash = p_token_hash AND revoked_at IS NULL $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION quote_link_lookup(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION quote_link_lookup(text) TO fsm_app;
