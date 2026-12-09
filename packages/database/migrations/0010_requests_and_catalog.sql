CREATE TABLE "catalog_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"category_id" uuid,
	"item_type" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"unit" text DEFAULT 'each' NOT NULL,
	"unit_price" numeric(18, 6) NOT NULL,
	"internal_cost" numeric(18, 6),
	"tax_treatment" text DEFAULT 'taxable' NOT NULL,
	"default_duration_minutes" integer,
	"status" text DEFAULT 'active' NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_items_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "catalog_items_type_check" CHECK ("catalog_items"."item_type" in ('service', 'material', 'fee', 'discount')),
	CONSTRAINT "catalog_items_tax_check" CHECK ("catalog_items"."tax_treatment" in ('taxable', 'exempt')),
	CONSTRAINT "catalog_items_status_check" CHECK ("catalog_items"."status" in ('active', 'archived')),
	CONSTRAINT "catalog_items_name_check" CHECK (length("catalog_items"."name") between 1 and 200),
	CONSTRAINT "catalog_items_price_check" CHECK ("catalog_items"."unit_price" >= 0),
	CONSTRAINT "catalog_items_cost_check" CHECK ("catalog_items"."internal_cost" is null or "catalog_items"."internal_cost" >= 0),
	CONSTRAINT "catalog_items_duration_check" CHECK ("catalog_items"."default_duration_minutes" is null or "catalog_items"."default_duration_minutes" between 1 and 10080)
);
--> statement-breakpoint
CREATE TABLE "service_categories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_categories_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "service_categories_org_name_unique" UNIQUE("organization_id","name"),
	CONSTRAINT "service_categories_status_check" CHECK ("service_categories"."status" in ('active', 'archived')),
	CONSTRAINT "service_categories_name_check" CHECK (length("service_categories"."name") between 1 and 120)
);
--> statement-breakpoint
CREATE TABLE "requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"number" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"service_location_id" uuid,
	"service_category_id" uuid,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"source" text NOT NULL,
	"preferred_date" date,
	"preferred_window" text DEFAULT 'any' NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"assignee_user_id" uuid,
	"created_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "requests_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "requests_org_number_unique" UNIQUE("organization_id","number"),
	CONSTRAINT "requests_status_check" CHECK ("requests"."status" in ('new', 'contacted', 'qualified', 'quoted', 'converted', 'declined', 'closed')),
	CONSTRAINT "requests_source_check" CHECK ("requests"."source" in ('phone', 'email', 'walk_in', 'website', 'referral', 'public_form', 'other')),
	CONSTRAINT "requests_window_check" CHECK ("requests"."preferred_window" in ('any', 'morning', 'afternoon', 'evening')),
	CONSTRAINT "requests_title_check" CHECK (length("requests"."title") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "catalog_items" ADD CONSTRAINT "catalog_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_items" ADD CONSTRAINT "catalog_items_category_fk" FOREIGN KEY ("organization_id","category_id") REFERENCES "public"."service_categories"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_categories" ADD CONSTRAINT "service_categories_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "public"."branches"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "public"."customers"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_location_fk" FOREIGN KEY ("organization_id","service_location_id") REFERENCES "public"."service_locations"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_category_fk" FOREIGN KEY ("organization_id","service_category_id") REFERENCES "public"."service_categories"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_assignee_fk" FOREIGN KEY ("organization_id","assignee_user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_items_org_name_idx" ON "catalog_items" USING btree ("organization_id","name");--> statement-breakpoint
CREATE INDEX "catalog_items_category_idx" ON "catalog_items" USING btree ("organization_id","category_id");--> statement-breakpoint
CREATE INDEX "requests_org_status_idx" ON "requests" USING btree ("organization_id","status","id");--> statement-breakpoint
CREATE INDEX "requests_org_customer_idx" ON "requests" USING btree ("organization_id","customer_id");--> statement-breakpoint
CREATE INDEX "requests_org_assignee_idx" ON "requests" USING btree ("organization_id","assignee_user_id");--> statement-breakpoint
CREATE TRIGGER service_categories_set_updated_at BEFORE UPDATE ON service_categories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER catalog_items_set_updated_at BEFORE UPDATE ON catalog_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER requests_set_updated_at BEFORE UPDATE ON requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- Catalog items and requests are archived or closed, never deleted, so history stays intact.
REVOKE DELETE, TRUNCATE ON service_categories, catalog_items, requests FROM fsm_app, fsm_worker;
--> statement-breakpoint
ALTER TABLE service_categories ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON service_categories TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint
ALTER TABLE catalog_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON catalog_items TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint
ALTER TABLE requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON requests TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
