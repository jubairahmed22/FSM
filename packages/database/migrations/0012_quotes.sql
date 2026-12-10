CREATE TABLE "quote_line_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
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
	CONSTRAINT "quote_line_items_position_unique" UNIQUE("organization_id","quote_id","position"),
	CONSTRAINT "quote_line_items_type_check" CHECK ("quote_line_items"."item_type" in ('service', 'material', 'fee', 'discount')),
	CONSTRAINT "quote_line_items_tax_check" CHECK ("quote_line_items"."tax_treatment" in ('taxable', 'exempt')),
	CONSTRAINT "quote_line_items_name_check" CHECK (length("quote_line_items"."name") between 1 and 200),
	CONSTRAINT "quote_line_items_quantity_check" CHECK ("quote_line_items"."quantity" > 0),
	CONSTRAINT "quote_line_items_price_check" CHECK ("quote_line_items"."unit_price" >= 0),
	CONSTRAINT "quote_line_items_position_check" CHECK ("quote_line_items"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"number" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"service_location_id" uuid NOT NULL,
	"request_id" uuid,
	"title" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"currency" text NOT NULL,
	"issue_date" date NOT NULL,
	"expiry_date" date NOT NULL,
	"tax_rate" numeric(7, 4) DEFAULT '0' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"terms" text DEFAULT '' NOT NULL,
	"internal_notes" text DEFAULT '' NOT NULL,
	"subtotal_minor" bigint DEFAULT 0 NOT NULL,
	"discount_minor" bigint DEFAULT 0 NOT NULL,
	"tax_minor" bigint DEFAULT 0 NOT NULL,
	"total_minor" bigint DEFAULT 0 NOT NULL,
	"issued_revision" integer DEFAULT 0 NOT NULL,
	"first_viewed_at" timestamp with time zone,
	"last_viewed_at" timestamp with time zone,
	"void_reason" text,
	"created_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotes_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "quotes_org_number_unique" UNIQUE("organization_id","number"),
	CONSTRAINT "quotes_status_check" CHECK ("quotes"."status" in ('draft', 'sent', 'changes_requested', 'approved', 'declined', 'expired', 'converted', 'voided')),
	CONSTRAINT "quotes_title_check" CHECK (length("quotes"."title") between 1 and 200),
	CONSTRAINT "quotes_currency_check" CHECK ("quotes"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "quotes_dates_check" CHECK ("quotes"."expiry_date" >= "quotes"."issue_date"),
	CONSTRAINT "quotes_tax_rate_check" CHECK ("quotes"."tax_rate" between 0 and 100),
	CONSTRAINT "quotes_totals_check" CHECK ("quotes"."subtotal_minor" >= 0 and "quotes"."discount_minor" >= 0 and "quotes"."tax_minor" >= 0 and "quotes"."total_minor" = "quotes"."subtotal_minor" - "quotes"."discount_minor" + "quotes"."tax_minor"),
	CONSTRAINT "quotes_void_reason_check" CHECK (("quotes"."status" = 'voided') = ("quotes"."void_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "default_tax_rate" numeric(7, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "quote_validity_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_line_items" ADD CONSTRAINT "quote_line_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_line_items" ADD CONSTRAINT "quote_line_items_quote_fk" FOREIGN KEY ("organization_id","quote_id") REFERENCES "public"."quotes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_line_items" ADD CONSTRAINT "quote_line_items_catalog_fk" FOREIGN KEY ("organization_id","catalog_item_id") REFERENCES "public"."catalog_items"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "public"."branches"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "public"."customers"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_location_fk" FOREIGN KEY ("organization_id","service_location_id") REFERENCES "public"."service_locations"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_request_fk" FOREIGN KEY ("organization_id","request_id") REFERENCES "public"."requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quotes_org_status_idx" ON "quotes" USING btree ("organization_id","status","id");--> statement-breakpoint
CREATE INDEX "quotes_org_customer_idx" ON "quotes" USING btree ("organization_id","customer_id");--> statement-breakpoint
CREATE INDEX "quotes_org_request_idx" ON "quotes" USING btree ("organization_id","request_id");--> statement-breakpoint
ALTER TABLE "organization_settings" ADD CONSTRAINT "organization_settings_tax_rate_check" CHECK ("organization_settings"."default_tax_rate" between 0 and 100);--> statement-breakpoint
ALTER TABLE "organization_settings" ADD CONSTRAINT "organization_settings_quote_validity_check" CHECK ("organization_settings"."quote_validity_days" between 1 and 365);--> statement-breakpoint
CREATE TRIGGER quotes_set_updated_at BEFORE UPDATE ON quotes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER quote_line_items_set_updated_at BEFORE UPDATE ON quote_line_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- Quotes are voided, never deleted. Draft lines are replaced as a set while editing, so the
-- application may delete them; the API only does so while the quote is a draft.
REVOKE DELETE, TRUNCATE ON quotes FROM fsm_app, fsm_worker;
--> statement-breakpoint
REVOKE TRUNCATE ON quote_line_items FROM fsm_app, fsm_worker;
--> statement-breakpoint
ALTER TABLE quotes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON quotes TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint
ALTER TABLE quote_line_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON quote_line_items TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
