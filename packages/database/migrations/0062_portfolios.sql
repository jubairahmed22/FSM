CREATE TABLE "portfolios" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"public_token" text NOT NULL,
	"headline" text DEFAULT '' NOT NULL,
	"intro" text DEFAULT '' NOT NULL,
	"indexable" boolean DEFAULT false NOT NULL,
	"embed_origins" text[] DEFAULT '{}'::text[] NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "portfolios_org_unique" UNIQUE("organization_id"),
	CONSTRAINT "portfolios_public_token_unique" UNIQUE("public_token"),
	CONSTRAINT "portfolios_headline_check" CHECK (length("portfolios"."headline") <= 120),
	CONSTRAINT "portfolios_intro_check" CHECK (length("portfolios"."intro") <= 1000),
	CONSTRAINT "portfolios_embed_origins_check" CHECK (cardinality("portfolios"."embed_origins") <= 10)
);
--> statement-breakpoint
ALTER TABLE "showcases" ADD COLUMN "in_portfolio" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "portfolios" ADD CONSTRAINT "portfolios_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portfolios" ADD CONSTRAINT "portfolios_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE TRIGGER portfolios_set_updated_at BEFORE UPDATE ON portfolios
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- A portfolio is turned off, never deleted.
REVOKE DELETE, TRUNCATE ON portfolios FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE portfolios ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON portfolios TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- VIS-029: the public portfolio has no tenant context. This reveals only which active
-- organization a switched-on portfolio belongs to; everything else is read under RLS.
CREATE FUNCTION portfolio_lookup(p_token text)
  RETURNS TABLE (organization_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT p.organization_id FROM portfolios p
       JOIN organizations o ON o.id = p.organization_id AND o.status = 'active'
      WHERE p.public_token = p_token AND p.enabled $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION portfolio_lookup(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION portfolio_lookup(text) TO fsm_app;
