CREATE TABLE "job_line_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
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
	CONSTRAINT "job_line_items_position_unique" UNIQUE("organization_id","job_id","position"),
	CONSTRAINT "job_line_items_type_check" CHECK ("job_line_items"."item_type" in ('service', 'material', 'fee', 'discount')),
	CONSTRAINT "job_line_items_tax_check" CHECK ("job_line_items"."tax_treatment" in ('taxable', 'exempt')),
	CONSTRAINT "job_line_items_name_check" CHECK (length("job_line_items"."name") between 1 and 200),
	CONSTRAINT "job_line_items_quantity_check" CHECK ("job_line_items"."quantity" > 0),
	CONSTRAINT "job_line_items_price_check" CHECK ("job_line_items"."unit_price" >= 0),
	CONSTRAINT "job_line_items_position_check" CHECK ("job_line_items"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "job_visits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"status" text DEFAULT 'unscheduled' NOT NULL,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"start_at" timestamp with time zone,
	"end_at" timestamp with time zone,
	"timezone" text NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"cancel_reason" text,
	"created_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_visits_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "job_visits_status_check" CHECK ("job_visits"."status" in ('unscheduled', 'scheduled', 'dispatched', 'en_route', 'on_site', 'in_progress', 'completed', 'cancelled', 'missed')),
	CONSTRAINT "job_visits_window_check" CHECK (("job_visits"."start_at" is null) = ("job_visits"."end_at" is null)),
	CONSTRAINT "job_visits_order_check" CHECK ("job_visits"."end_at" > "job_visits"."start_at"),
	CONSTRAINT "job_visits_unscheduled_check" CHECK ("job_visits"."status" <> 'unscheduled' or "job_visits"."start_at" is null),
	CONSTRAINT "job_visits_scheduled_check" CHECK ("job_visits"."status" not in ('scheduled', 'dispatched', 'en_route', 'on_site', 'in_progress') or "job_visits"."start_at" is not null),
	CONSTRAINT "job_visits_cancel_reason_check" CHECK (("job_visits"."status" = 'cancelled') = ("job_visits"."cancel_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"number" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"service_location_id" uuid NOT NULL,
	"request_id" uuid,
	"quote_id" uuid,
	"quote_revision" integer,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status_reason" text,
	"expected_duration_minutes" integer,
	"instructions" text DEFAULT '' NOT NULL,
	"instructions_shareable" boolean DEFAULT false NOT NULL,
	"currency" text NOT NULL,
	"tax_rate" numeric(7, 4) DEFAULT '0' NOT NULL,
	"terms" text DEFAULT '' NOT NULL,
	"subtotal_minor" bigint DEFAULT 0 NOT NULL,
	"discount_minor" bigint DEFAULT 0 NOT NULL,
	"tax_minor" bigint DEFAULT 0 NOT NULL,
	"total_minor" bigint DEFAULT 0 NOT NULL,
	"created_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "jobs_org_number_unique" UNIQUE("organization_id","number"),
	CONSTRAINT "jobs_status_check" CHECK ("jobs"."status" in ('draft', 'ready', 'scheduled', 'in_progress', 'on_hold', 'completed', 'cancelled')),
	CONSTRAINT "jobs_priority_check" CHECK ("jobs"."priority" in ('low', 'normal', 'high', 'urgent')),
	CONSTRAINT "jobs_title_check" CHECK (length("jobs"."title") between 1 and 200),
	CONSTRAINT "jobs_currency_check" CHECK ("jobs"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "jobs_tax_rate_check" CHECK ("jobs"."tax_rate" between 0 and 100),
	CONSTRAINT "jobs_duration_check" CHECK ("jobs"."expected_duration_minutes" is null or "jobs"."expected_duration_minutes" between 1 and 525600),
	CONSTRAINT "jobs_quote_revision_check" CHECK (("jobs"."quote_id" is null) = ("jobs"."quote_revision" is null)),
	CONSTRAINT "jobs_reason_check" CHECK ("jobs"."status" not in ('on_hold', 'cancelled') or "jobs"."status_reason" is not null),
	CONSTRAINT "jobs_totals_check" CHECK ("jobs"."subtotal_minor" >= 0 and "jobs"."discount_minor" >= 0 and "jobs"."tax_minor" >= 0 and "jobs"."total_minor" = "jobs"."subtotal_minor" - "jobs"."discount_minor" + "jobs"."tax_minor")
);
--> statement-breakpoint
CREATE TABLE "visit_assignments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" text DEFAULT 'assigned' NOT NULL,
	"assigned_by_user_id" uuid,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_assignments_status_check" CHECK ("visit_assignments"."status" in ('assigned', 'accepted', 'started', 'completed', 'removed')),
	CONSTRAINT "visit_assignments_removed_check" CHECK (("visit_assignments"."status" = 'removed') = ("visit_assignments"."removed_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "job_line_items" ADD CONSTRAINT "job_line_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_line_items" ADD CONSTRAINT "job_line_items_job_fk" FOREIGN KEY ("organization_id","job_id") REFERENCES "public"."jobs"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_line_items" ADD CONSTRAINT "job_line_items_catalog_fk" FOREIGN KEY ("organization_id","catalog_item_id") REFERENCES "public"."catalog_items"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_visits" ADD CONSTRAINT "job_visits_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_visits" ADD CONSTRAINT "job_visits_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_visits" ADD CONSTRAINT "job_visits_job_fk" FOREIGN KEY ("organization_id","job_id") REFERENCES "public"."jobs"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "public"."branches"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "public"."customers"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_location_fk" FOREIGN KEY ("organization_id","service_location_id") REFERENCES "public"."service_locations"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_request_fk" FOREIGN KEY ("organization_id","request_id") REFERENCES "public"."requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_quote_fk" FOREIGN KEY ("organization_id","quote_id") REFERENCES "public"."quotes"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_assignments" ADD CONSTRAINT "visit_assignments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_assignments" ADD CONSTRAINT "visit_assignments_assigned_by_user_id_users_id_fk" FOREIGN KEY ("assigned_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_assignments" ADD CONSTRAINT "visit_assignments_visit_fk" FOREIGN KEY ("organization_id","visit_id") REFERENCES "public"."job_visits"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_assignments" ADD CONSTRAINT "visit_assignments_member_fk" FOREIGN KEY ("organization_id","user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_visits_org_job_idx" ON "job_visits" USING btree ("organization_id","job_id");--> statement-breakpoint
CREATE INDEX "job_visits_org_start_idx" ON "job_visits" USING btree ("organization_id","start_at");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_org_quote_unique" ON "jobs" USING btree ("organization_id","quote_id") WHERE "jobs"."quote_id" is not null;--> statement-breakpoint
CREATE INDEX "jobs_org_status_idx" ON "jobs" USING btree ("organization_id","status","id");--> statement-breakpoint
CREATE INDEX "jobs_org_customer_idx" ON "jobs" USING btree ("organization_id","customer_id");--> statement-breakpoint
CREATE INDEX "jobs_org_request_idx" ON "jobs" USING btree ("organization_id","request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "visit_assignments_active_unique" ON "visit_assignments" USING btree ("organization_id","visit_id","user_id") WHERE "visit_assignments"."status" <> 'removed';--> statement-breakpoint
CREATE INDEX "visit_assignments_org_user_idx" ON "visit_assignments" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE TRIGGER jobs_set_updated_at BEFORE UPDATE ON jobs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER job_line_items_set_updated_at BEFORE UPDATE ON job_line_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER job_visits_set_updated_at BEFORE UPDATE ON job_visits
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER visit_assignments_set_updated_at BEFORE UPDATE ON visit_assignments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- Jobs and visits are cancelled, never deleted; removed assignments stay for history. Job lines
-- are replaced as a set while the job is open, so the application may delete them.
REVOKE DELETE, TRUNCATE ON jobs, job_visits, visit_assignments FROM fsm_app, fsm_worker;--> statement-breakpoint
REVOKE TRUNCATE ON job_line_items FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON jobs TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE job_line_items ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON job_line_items TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE job_visits ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON job_visits TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE visit_assignments ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON visit_assignments TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
