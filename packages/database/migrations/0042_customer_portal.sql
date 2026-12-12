CREATE TABLE "portal_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"email" "citext" NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "portal_sessions_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "portal_sessions_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "portal_sessions_token_hash_check" CHECK ("portal_sessions"."token_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "portal_sign_in_tokens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"email" "citext" NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "portal_sign_in_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "portal_sign_in_tokens_token_hash_check" CHECK ("portal_sign_in_tokens"."token_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "customer_portal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "portal_sessions" ADD CONSTRAINT "portal_sessions_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "public"."customers"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_sign_in_tokens" ADD CONSTRAINT "portal_sign_in_tokens_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "public"."customers"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "portal_sessions_customer_idx" ON "portal_sessions" USING btree ("organization_id","customer_id");--> statement-breakpoint
CREATE INDEX "portal_sign_in_tokens_customer_idx" ON "portal_sign_in_tokens" USING btree ("organization_id","customer_id");--> statement-breakpoint
ALTER TABLE notification_messages DROP CONSTRAINT notification_messages_template_check;--> statement-breakpoint
ALTER TABLE notification_messages ADD CONSTRAINT notification_messages_template_check CHECK (template IN ('invitation', 'quote', 'invoice', 'share', 'visit_staff', 'visit_customer', 'quote_response', 'request_acknowledgement', 'portal_sign_in', 'test'));--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON portal_sign_in_tokens, portal_sessions FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE portal_sign_in_tokens ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON portal_sign_in_tokens TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE portal_sessions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON portal_sessions TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- CUS-005: the portal starts without a tenant context. These reveal only an organization whose
-- portal is switched on (by its public address), or the organization of a live token for an
-- exact token hash while the portal stays on; everything else runs under RLS.
CREATE FUNCTION portal_organization(p_slug text)
  RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT o.id FROM organizations o
       JOIN organization_settings s ON s.organization_id = o.id
      WHERE o.slug = p_slug AND o.status = 'active' AND s.customer_portal $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION portal_organization(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION portal_organization(text) TO fsm_app;--> statement-breakpoint
CREATE FUNCTION portal_sign_in_lookup(p_token_hash text)
  RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT t.organization_id FROM portal_sign_in_tokens t
       JOIN organization_settings s ON s.organization_id = t.organization_id AND s.customer_portal
      WHERE t.token_hash = p_token_hash AND t.used_at IS NULL AND t.expires_at > now() $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION portal_sign_in_lookup(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION portal_sign_in_lookup(text) TO fsm_app;--> statement-breakpoint
CREATE FUNCTION portal_session_lookup(p_token_hash text)
  RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT p.organization_id FROM portal_sessions p
       JOIN organization_settings s ON s.organization_id = p.organization_id AND s.customer_portal
      WHERE p.token_hash = p_token_hash AND p.revoked_at IS NULL AND p.expires_at > now() $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION portal_session_lookup(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION portal_session_lookup(text) TO fsm_app;
