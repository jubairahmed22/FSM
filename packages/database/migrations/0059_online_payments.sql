CREATE TABLE "online_payments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_reference" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"allocated_minor" bigint DEFAULT 0 NOT NULL,
	"checkout_url" text NOT NULL,
	"failure_reason" text DEFAULT '' NOT NULL,
	"checked_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "online_payments_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "online_payments_provider_reference_unique" UNIQUE("provider","provider_reference"),
	CONSTRAINT "online_payments_amount_check" CHECK ("online_payments"."amount_minor" > 0),
	CONSTRAINT "online_payments_allocated_check" CHECK ("online_payments"."allocated_minor" >= 0 and "online_payments"."allocated_minor" <= "online_payments"."amount_minor"),
	CONSTRAINT "online_payments_currency_check" CHECK ("online_payments"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "online_payments_status_check" CHECK ("online_payments"."status" in ('pending', 'succeeded', 'failed', 'cancelled', 'expired')),
	CONSTRAINT "online_payments_provider_check" CHECK ("online_payments"."provider" in ('sandbox')),
	CONSTRAINT "online_payments_reference_check" CHECK (length("online_payments"."provider_reference") between 1 and 200),
	CONSTRAINT "online_payments_completed_check" CHECK (("online_payments"."status" = 'pending') = ("online_payments"."completed_at" is null))
);
--> statement-breakpoint
CREATE TABLE "payment_provider_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"online_payment_id" uuid NOT NULL,
	"reported_status" text NOT NULL,
	"outcome" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_provider_events_event_unique" UNIQUE("provider","provider_event_id"),
	CONSTRAINT "payment_provider_events_id_check" CHECK (length("payment_provider_events"."provider_event_id") between 1 and 200),
	CONSTRAINT "payment_provider_events_outcome_check" CHECK ("payment_provider_events"."outcome" in ('applied', 'ignored'))
);
--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "online_payments" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "online_payment_id" uuid;--> statement-breakpoint
ALTER TABLE "online_payments" ADD CONSTRAINT "online_payments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_payments" ADD CONSTRAINT "online_payments_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."invoices"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_provider_events" ADD CONSTRAINT "payment_provider_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_provider_events" ADD CONSTRAINT "payment_provider_events_payment_fk" FOREIGN KEY ("organization_id","online_payment_id") REFERENCES "public"."online_payments"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "online_payments_invoice_idx" ON "online_payments" USING btree ("organization_id","invoice_id");--> statement-breakpoint
CREATE INDEX "payment_provider_events_payment_idx" ON "payment_provider_events" USING btree ("organization_id","online_payment_id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_online_payment_fk" FOREIGN KEY ("organization_id","online_payment_id") REFERENCES "public"."online_payments"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_online_payment_unique" UNIQUE("online_payment_id");--> statement-breakpoint
CREATE TRIGGER online_payments_set_updated_at BEFORE UPDATE ON online_payments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- FIN-006: payment attempts and provider events are records of money; never deleted, and
-- provider events are never changed either.
REVOKE DELETE, TRUNCATE ON online_payments FROM fsm_app, fsm_worker;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON payment_provider_events FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE online_payments ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON online_payments TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE payment_provider_events ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON payment_provider_events TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- A provider event names only the provider's reference; this finds the organization and attempt
-- it belongs to before tenant context exists (like invoice_link_lookup).
CREATE FUNCTION online_payment_lookup(p_provider text, p_reference text)
  RETURNS TABLE (organization_id uuid, online_payment_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT organization_id, id FROM online_payments
      WHERE provider = p_provider AND provider_reference = p_reference $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION online_payment_lookup(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION online_payment_lookup(text, text) TO fsm_app;
