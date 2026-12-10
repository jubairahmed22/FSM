CREATE TABLE "invoice_line_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"catalog_item_id" uuid,
	"item_type" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"unit" text DEFAULT 'each' NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"unit_price" numeric(18, 6) NOT NULL,
	"unit_cost" numeric(18, 6),
	"tax_treatment" text NOT NULL,
	"line_total_minor" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_line_items_position_unique" UNIQUE("organization_id","invoice_id","position"),
	CONSTRAINT "invoice_line_items_type_check" CHECK ("invoice_line_items"."item_type" in ('service', 'material', 'fee', 'discount')),
	CONSTRAINT "invoice_line_items_tax_check" CHECK ("invoice_line_items"."tax_treatment" in ('taxable', 'exempt')),
	CONSTRAINT "invoice_line_items_name_check" CHECK (length("invoice_line_items"."name") between 1 and 200),
	CONSTRAINT "invoice_line_items_quantity_check" CHECK ("invoice_line_items"."quantity" > 0),
	CONSTRAINT "invoice_line_items_price_check" CHECK ("invoice_line_items"."unit_price" >= 0),
	CONSTRAINT "invoice_line_items_position_check" CHECK ("invoice_line_items"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "invoice_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_by_user_id" uuid,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_links_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "invoice_links_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "invoice_links_token_hash_check" CHECK ("invoice_links"."token_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"number" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"service_location_id" uuid NOT NULL,
	"job_id" uuid,
	"visit_id" uuid,
	"title" text NOT NULL,
	"lifecycle" text DEFAULT 'draft' NOT NULL,
	"currency" text NOT NULL,
	"issue_date" date,
	"due_date" date NOT NULL,
	"tax_rate" numeric(7, 4) DEFAULT '0' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"terms" text DEFAULT '' NOT NULL,
	"internal_notes" text DEFAULT '' NOT NULL,
	"subtotal_minor" bigint DEFAULT 0 NOT NULL,
	"discount_minor" bigint DEFAULT 0 NOT NULL,
	"tax_minor" bigint DEFAULT 0 NOT NULL,
	"total_minor" bigint DEFAULT 0 NOT NULL,
	"paid_minor" bigint DEFAULT 0 NOT NULL,
	"document" jsonb,
	"issued_at" timestamp with time zone,
	"issued_by_user_id" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"first_viewed_at" timestamp with time zone,
	"last_viewed_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "invoices_org_number_unique" UNIQUE("organization_id","number"),
	CONSTRAINT "invoices_lifecycle_check" CHECK ("invoices"."lifecycle" in ('draft', 'issued', 'void')),
	CONSTRAINT "invoices_title_check" CHECK (length("invoices"."title") between 1 and 200),
	CONSTRAINT "invoices_currency_check" CHECK ("invoices"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "invoices_tax_rate_check" CHECK ("invoices"."tax_rate" between 0 and 100),
	CONSTRAINT "invoices_totals_check" CHECK ("invoices"."subtotal_minor" >= 0 and "invoices"."discount_minor" >= 0 and "invoices"."tax_minor" >= 0 and "invoices"."total_minor" = "invoices"."subtotal_minor" - "invoices"."discount_minor" + "invoices"."tax_minor"),
	CONSTRAINT "invoices_paid_check" CHECK ("invoices"."paid_minor" between 0 and "invoices"."total_minor"),
	CONSTRAINT "invoices_visit_needs_job_check" CHECK ("invoices"."visit_id" is null or "invoices"."job_id" is not null),
	CONSTRAINT "invoices_issued_check" CHECK (("invoices"."lifecycle" = 'draft') = ("invoices"."issue_date" is null and "invoices"."document" is null) or "invoices"."lifecycle" = 'void'),
	CONSTRAINT "invoices_due_check" CHECK ("invoices"."issue_date" is null or "invoices"."due_date" >= "invoices"."issue_date"),
	CONSTRAINT "invoices_void_check" CHECK (("invoices"."lifecycle" = 'void') = ("invoices"."void_reason" is not null and "invoices"."voided_at" is not null)),
	CONSTRAINT "invoices_void_unpaid_check" CHECK ("invoices"."lifecycle" <> 'void' or "invoices"."paid_minor" = 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"method" text NOT NULL,
	"received_on" date NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"recorded_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "payments_amount_check" CHECK ("payments"."amount_minor" > 0),
	CONSTRAINT "payments_currency_check" CHECK ("payments"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "payments_method_check" CHECK ("payments"."method" in ('cash', 'check', 'bank_transfer', 'card', 'other')),
	CONSTRAINT "payments_reference_check" CHECK (length("payments"."reference") <= 200),
	CONSTRAINT "payments_notes_check" CHECK (length("payments"."notes") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "invoice_due_days" integer DEFAULT 14 NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_line_items" ADD CONSTRAINT "invoice_line_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line_items" ADD CONSTRAINT "invoice_line_items_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."invoices"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line_items" ADD CONSTRAINT "invoice_line_items_catalog_fk" FOREIGN KEY ("organization_id","catalog_item_id") REFERENCES "public"."catalog_items"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_links" ADD CONSTRAINT "invoice_links_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_links" ADD CONSTRAINT "invoice_links_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_links" ADD CONSTRAINT "invoice_links_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."invoices"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_issued_by_user_id_users_id_fk" FOREIGN KEY ("issued_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "public"."branches"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "public"."customers"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_location_fk" FOREIGN KEY ("organization_id","service_location_id") REFERENCES "public"."service_locations"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_job_fk" FOREIGN KEY ("organization_id","job_id") REFERENCES "public"."jobs"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_visit_fk" FOREIGN KEY ("organization_id","visit_id") REFERENCES "public"."job_visits"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."invoices"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_links_invoice_idx" ON "invoice_links" USING btree ("organization_id","invoice_id");--> statement-breakpoint
CREATE INDEX "invoices_org_lifecycle_idx" ON "invoices" USING btree ("organization_id","lifecycle","id");--> statement-breakpoint
CREATE INDEX "invoices_org_customer_idx" ON "invoices" USING btree ("organization_id","customer_id");--> statement-breakpoint
CREATE INDEX "invoices_org_job_idx" ON "invoices" USING btree ("organization_id","job_id");--> statement-breakpoint
CREATE INDEX "payments_invoice_idx" ON "payments" USING btree ("organization_id","invoice_id");--> statement-breakpoint
ALTER TABLE "organization_settings" ADD CONSTRAINT "organization_settings_invoice_due_days_check" CHECK ("organization_settings"."invoice_due_days" between 0 and 365);--> statement-breakpoint
CREATE TRIGGER invoices_set_updated_at BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER invoice_line_items_set_updated_at BEFORE UPDATE ON invoice_line_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER invoice_links_set_updated_at BEFORE UPDATE ON invoice_links
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- FIN-002: once issued, an invoice's content never changes, and the lifecycle only moves
-- forward (draft → issued → void). Payments, views and the void itself are the only changes.
CREATE FUNCTION invoices_guard_issued() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.lifecycle <> 'draft' AND (
    NEW.number, NEW.customer_id, NEW.service_location_id, NEW.job_id, NEW.visit_id, NEW.title,
    NEW.currency, NEW.issue_date, NEW.due_date, NEW.tax_rate, NEW.message, NEW.terms,
    NEW.subtotal_minor, NEW.discount_minor, NEW.tax_minor, NEW.total_minor, NEW.document
  ) IS DISTINCT FROM (
    OLD.number, OLD.customer_id, OLD.service_location_id, OLD.job_id, OLD.visit_id, OLD.title,
    OLD.currency, OLD.issue_date, OLD.due_date, OLD.tax_rate, OLD.message, OLD.terms,
    OLD.subtotal_minor, OLD.discount_minor, OLD.tax_minor, OLD.total_minor, OLD.document
  ) THEN
    RAISE EXCEPTION 'invoice % is issued and cannot be changed', OLD.number
      USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD.lifecycle = 'issued' AND NEW.lifecycle = 'draft') OR
     (OLD.lifecycle = 'void' AND NEW.lifecycle <> 'void') THEN
    RAISE EXCEPTION 'invoice % cannot move from % to %', OLD.number, OLD.lifecycle, NEW.lifecycle
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER invoices_guard_issued BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_guard_issued();--> statement-breakpoint
CREATE FUNCTION invoice_line_items_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent_lifecycle text;
BEGIN
  SELECT lifecycle INTO parent_lifecycle FROM invoices
    WHERE organization_id = COALESCE(NEW.organization_id, OLD.organization_id)
      AND id = COALESCE(NEW.invoice_id, OLD.invoice_id);
  IF parent_lifecycle IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'lines of an issued or void invoice cannot change'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;--> statement-breakpoint
CREATE TRIGGER invoice_line_items_guard BEFORE INSERT OR UPDATE OR DELETE ON invoice_line_items
  FOR EACH ROW EXECUTE FUNCTION invoice_line_items_guard();--> statement-breakpoint
-- FIN-003/005: a payment belongs to an issued invoice in the same currency and raises its paid
-- amount in the same statement; the invoices_paid_check constraint refuses overpayment.
CREATE FUNCTION payments_apply() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  inv record;
BEGIN
  SELECT lifecycle, currency INTO inv FROM invoices
    WHERE organization_id = NEW.organization_id AND id = NEW.invoice_id FOR UPDATE;
  IF inv.lifecycle IS DISTINCT FROM 'issued' THEN
    RAISE EXCEPTION 'payments can only be recorded against issued invoices'
      USING ERRCODE = 'check_violation';
  END IF;
  IF inv.currency <> NEW.currency THEN
    RAISE EXCEPTION 'payment currency % does not match the invoice (%)', NEW.currency, inv.currency
      USING ERRCODE = 'check_violation';
  END IF;
  UPDATE invoices SET paid_minor = paid_minor + NEW.amount_minor, version = version + 1
    WHERE organization_id = NEW.organization_id AND id = NEW.invoice_id;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER payments_apply AFTER INSERT ON payments
  FOR EACH ROW EXECUTE FUNCTION payments_apply();--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON payments FROM fsm_app, fsm_worker;--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON invoices, invoice_links FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON invoices TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE invoice_line_items ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON invoice_line_items TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE invoice_links ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON invoice_links TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON payments TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- CUS-002: the anonymous customer page has no tenant context yet. This reveals only the
-- organization and invoice of an active link for an exact token hash; the rest runs under RLS.
CREATE FUNCTION invoice_link_lookup(p_token_hash text)
  RETURNS TABLE (organization_id uuid, invoice_id uuid, link_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT organization_id, invoice_id, id FROM invoice_links
      WHERE token_hash = p_token_hash AND revoked_at IS NULL $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION invoice_link_lookup(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION invoice_link_lookup(text) TO fsm_app;
