CREATE TABLE "job_change_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"lines" jsonb NOT NULL,
	"subtotal_minor" bigint NOT NULL,
	"discount_minor" bigint NOT NULL,
	"tax_minor" bigint NOT NULL,
	"total_minor" bigint NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"approval" text,
	"approver_name" text,
	"decision_note" text DEFAULT '' NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	"created_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_change_orders_number_unique" UNIQUE("organization_id","job_id","number"),
	CONSTRAINT "job_change_orders_status_check" CHECK ("job_change_orders"."status" in ('pending', 'approved', 'declined', 'cancelled')),
	CONSTRAINT "job_change_orders_approval_check" CHECK (("job_change_orders"."status" = 'approved') = ("job_change_orders"."approval" is not null)
        and ("job_change_orders"."approval" is distinct from 'customer' or length(coalesce("job_change_orders"."approver_name", '')) > 0)
        and ("job_change_orders"."approval" is distinct from 'emergency_override' or length("job_change_orders"."decision_note") > 0)),
	CONSTRAINT "job_change_orders_decided_check" CHECK (("job_change_orders"."status" = 'pending') = ("job_change_orders"."decided_at" is null)),
	CONSTRAINT "job_change_orders_title_check" CHECK (length("job_change_orders"."title") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "job_change_orders" ADD CONSTRAINT "job_change_orders_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_change_orders" ADD CONSTRAINT "job_change_orders_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_change_orders" ADD CONSTRAINT "job_change_orders_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_change_orders" ADD CONSTRAINT "job_change_orders_job_fk" FOREIGN KEY ("organization_id","job_id") REFERENCES "public"."jobs"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE TRIGGER job_change_orders_set_updated_at BEFORE UPDATE ON job_change_orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE job_change_orders ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON job_change_orders TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON job_change_orders FROM fsm_app, fsm_worker;--> statement-breakpoint
-- A decided change order is a record of what was agreed: it cannot change afterwards.
CREATE FUNCTION job_change_orders_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'a decided change order cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER job_change_orders_guard BEFORE UPDATE ON job_change_orders
  FOR EACH ROW EXECUTE FUNCTION job_change_orders_guard();
