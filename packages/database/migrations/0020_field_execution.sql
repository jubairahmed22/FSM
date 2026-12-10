CREATE TABLE "field_operations" (
	"organization_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"visit_id" uuid NOT NULL,
	"result" jsonb NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "field_operations_organization_id_operation_id_pk" PRIMARY KEY("organization_id","operation_id"),
	CONSTRAINT "field_operations_kind_check" CHECK ("field_operations"."kind" in ('visit_action', 'visit_note'))
);
--> statement-breakpoint
CREATE TABLE "time_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"source" text DEFAULT 'field' NOT NULL,
	"edited_at" timestamp with time zone,
	"edited_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "time_entries_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "time_entries_kind_check" CHECK ("time_entries"."kind" in ('travel', 'on_site')),
	CONSTRAINT "time_entries_source_check" CHECK ("time_entries"."source" in ('field', 'office')),
	CONSTRAINT "time_entries_order_check" CHECK ("time_entries"."ended_at" is null or "time_entries"."ended_at" >= "time_entries"."started_at"),
	CONSTRAINT "time_entries_edit_check" CHECK (("time_entries"."edited_at" is null) = ("time_entries"."edited_by_user_id" is null))
);
--> statement-breakpoint
ALTER TABLE "field_operations" ADD CONSTRAINT "field_operations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_operations" ADD CONSTRAINT "field_operations_visit_fk" FOREIGN KEY ("organization_id","visit_id") REFERENCES "public"."job_visits"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_operations" ADD CONSTRAINT "field_operations_member_fk" FOREIGN KEY ("organization_id","user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_edited_by_user_id_users_id_fk" FOREIGN KEY ("edited_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_visit_fk" FOREIGN KEY ("organization_id","visit_id") REFERENCES "public"."job_visits"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_member_fk" FOREIGN KEY ("organization_id","user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "field_operations_visit_idx" ON "field_operations" USING btree ("organization_id","visit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "time_entries_one_open_unique" ON "time_entries" USING btree ("organization_id","user_id") WHERE "time_entries"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "time_entries_visit_idx" ON "time_entries" USING btree ("organization_id","visit_id");--> statement-breakpoint
CREATE TRIGGER time_entries_set_updated_at BEFORE UPDATE ON time_entries
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- The operation log is append-only: it is what makes replays safe (C-2).
REVOKE UPDATE, DELETE, TRUNCATE ON field_operations FROM fsm_app, fsm_worker;--> statement-breakpoint
-- Time entries are corrected, never deleted (TEC-004).
REVOKE DELETE, TRUNCATE ON time_entries FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE field_operations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON field_operations TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE time_entries ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON time_entries TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
