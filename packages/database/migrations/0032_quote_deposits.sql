CREATE TABLE "quote_deposits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"method" text NOT NULL,
	"received_on" date NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"recorded_by_user_id" uuid,
	"applied_invoice_id" uuid,
	"applied_payment_id" uuid,
	"applied_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quote_deposits_quote_unique" UNIQUE("organization_id","quote_id"),
	CONSTRAINT "quote_deposits_amount_check" CHECK ("quote_deposits"."amount_minor" > 0),
	CONSTRAINT "quote_deposits_currency_check" CHECK ("quote_deposits"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "quote_deposits_method_check" CHECK ("quote_deposits"."method" in ('cash', 'check', 'bank_transfer', 'card', 'other')),
	CONSTRAINT "quote_deposits_reference_check" CHECK (length("quote_deposits"."reference") <= 200),
	CONSTRAINT "quote_deposits_applied_check" CHECK (("quote_deposits"."applied_invoice_id" is null) = ("quote_deposits"."applied_payment_id" is null) and ("quote_deposits"."applied_invoice_id" is null) = ("quote_deposits"."applied_at" is null))
);
--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "deposit_policy" text DEFAULT 'advisory' NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_responses" ADD COLUMN "deposit_minor" bigint;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "deposit_type" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "deposit_percent" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "deposit_amount_minor" bigint;--> statement-breakpoint
ALTER TABLE "quote_deposits" ADD CONSTRAINT "quote_deposits_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_deposits" ADD CONSTRAINT "quote_deposits_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_deposits" ADD CONSTRAINT "quote_deposits_quote_fk" FOREIGN KEY ("organization_id","quote_id") REFERENCES "public"."quotes"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_deposits" ADD CONSTRAINT "quote_deposits_invoice_fk" FOREIGN KEY ("organization_id","applied_invoice_id") REFERENCES "public"."invoices"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_deposits" ADD CONSTRAINT "quote_deposits_payment_fk" FOREIGN KEY ("applied_payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_deposit_check" CHECK (("quotes"."deposit_type" = 'none' and "quotes"."deposit_percent" is null and "quotes"."deposit_amount_minor" is null) or ("quotes"."deposit_type" = 'percent' and "quotes"."deposit_percent" > 0 and "quotes"."deposit_percent" <= 100 and "quotes"."deposit_amount_minor" is null) or ("quotes"."deposit_type" = 'fixed' and "quotes"."deposit_percent" is null and "quotes"."deposit_amount_minor" > 0));--> statement-breakpoint
ALTER TABLE quote_deposits ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON quote_deposits TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- An applied deposit is part of an invoice's payments: it cannot be removed or moved.
CREATE FUNCTION quote_deposits_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.applied_invoice_id IS NOT NULL THEN
    RAISE EXCEPTION 'an applied deposit cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER quote_deposits_guard BEFORE UPDATE OR DELETE ON quote_deposits
  FOR EACH ROW EXECUTE FUNCTION quote_deposits_guard();
