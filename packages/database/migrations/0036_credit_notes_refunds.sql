CREATE TABLE "credit_notes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"number" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"issued_on" date NOT NULL,
	"reason" text NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_notes_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "credit_notes_invoice_sequence_unique" UNIQUE("organization_id","invoice_id","sequence"),
	CONSTRAINT "credit_notes_number_unique" UNIQUE("organization_id","number"),
	CONSTRAINT "credit_notes_amount_check" CHECK ("credit_notes"."amount_minor" > 0),
	CONSTRAINT "credit_notes_sequence_check" CHECK ("credit_notes"."sequence" >= 1),
	CONSTRAINT "credit_notes_currency_check" CHECK ("credit_notes"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "credit_notes_reason_check" CHECK (length("credit_notes"."reason") between 1 and 2000)
);
--> statement-breakpoint
CREATE TABLE "payment_refunds" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"method" text,
	"refunded_on" date NOT NULL,
	"reason" text NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"recorded_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_refunds_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "payment_refunds_kind_check" CHECK ("payment_refunds"."kind" in ('refund', 'reversal')),
	CONSTRAINT "payment_refunds_amount_check" CHECK ("payment_refunds"."amount_minor" > 0),
	CONSTRAINT "payment_refunds_currency_check" CHECK ("payment_refunds"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "payment_refunds_method_check" CHECK (("payment_refunds"."kind" = 'refund') = ("payment_refunds"."method" is not null) and ("payment_refunds"."method" is null or "payment_refunds"."method" in ('cash', 'check', 'bank_transfer', 'card', 'other'))),
	CONSTRAINT "payment_refunds_reason_check" CHECK (length("payment_refunds"."reason") between 1 and 2000),
	CONSTRAINT "payment_refunds_reference_check" CHECK (length("payment_refunds"."reference") <= 200)
);
--> statement-breakpoint
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_void_unpaid_check";--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_org_id_unique" UNIQUE("organization_id","id");--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "credited_minor" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."invoices"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_payment_fk" FOREIGN KEY ("organization_id","payment_id") REFERENCES "public"."payments"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."invoices"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_refunds_invoice_idx" ON "payment_refunds" USING btree ("organization_id","invoice_id");--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_credited_check" CHECK ("invoices"."credited_minor" >= 0 and "invoices"."paid_minor" + "invoices"."credited_minor" <= "invoices"."total_minor");--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_void_unpaid_check" CHECK ("invoices"."lifecycle" <> 'void' or ("invoices"."paid_minor" = 0 and "invoices"."credited_minor" = 0));--> statement-breakpoint
-- FIN-007: a refund or reversal belongs to a payment of the same issued invoice, never takes more
-- than is left of that payment, and lowers the invoice's paid amount in the same statement.
CREATE FUNCTION payment_refunds_apply() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inv record;
  pay record;
  already bigint;
BEGIN
  SELECT lifecycle, currency INTO inv FROM invoices
    WHERE organization_id = NEW.organization_id AND id = NEW.invoice_id FOR UPDATE;
  IF inv.lifecycle IS DISTINCT FROM 'issued' THEN
    RAISE EXCEPTION 'refunds can only be recorded on issued invoices'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT invoice_id, amount_minor, currency INTO pay FROM payments
    WHERE organization_id = NEW.organization_id AND id = NEW.payment_id;
  IF pay.invoice_id IS DISTINCT FROM NEW.invoice_id OR pay.currency <> NEW.currency THEN
    RAISE EXCEPTION 'a refund must match its payment''s invoice and currency'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(amount_minor), 0) INTO already FROM payment_refunds
    WHERE organization_id = NEW.organization_id AND payment_id = NEW.payment_id AND id <> NEW.id;
  IF already + NEW.amount_minor > pay.amount_minor THEN
    RAISE EXCEPTION 'refunds cannot exceed the payment' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE invoices SET paid_minor = paid_minor - NEW.amount_minor, version = version + 1
    WHERE organization_id = NEW.organization_id AND id = NEW.invoice_id;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER payment_refunds_apply AFTER INSERT ON payment_refunds
  FOR EACH ROW EXECUTE FUNCTION payment_refunds_apply();--> statement-breakpoint
-- FIN-007: a credit note belongs to an issued invoice in the same currency and raises its
-- credited amount; invoices_credited_check refuses credits beyond what is unpaid.
CREATE FUNCTION credit_notes_apply() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inv record;
BEGIN
  SELECT lifecycle, currency INTO inv FROM invoices
    WHERE organization_id = NEW.organization_id AND id = NEW.invoice_id FOR UPDATE;
  IF inv.lifecycle IS DISTINCT FROM 'issued' THEN
    RAISE EXCEPTION 'credit notes can only be issued on issued invoices'
      USING ERRCODE = 'check_violation';
  END IF;
  IF inv.currency <> NEW.currency THEN
    RAISE EXCEPTION 'credit note currency % does not match the invoice (%)', NEW.currency, inv.currency
      USING ERRCODE = 'check_violation';
  END IF;
  UPDATE invoices SET credited_minor = credited_minor + NEW.amount_minor, version = version + 1
    WHERE organization_id = NEW.organization_id AND id = NEW.invoice_id;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER credit_notes_apply AFTER INSERT ON credit_notes
  FOR EACH ROW EXECUTE FUNCTION credit_notes_apply();--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON payment_refunds, credit_notes FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE payment_refunds ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON payment_refunds TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE credit_notes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON credit_notes TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
