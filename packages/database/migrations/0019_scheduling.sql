CREATE TABLE "availability_blocks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"timezone" text NOT NULL,
	"created_by_user_id" uuid,
	"cancelled_at" timestamp with time zone,
	"cancelled_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "availability_blocks_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "availability_blocks_kind_check" CHECK ("availability_blocks"."kind" in ('time_off', 'block')),
	CONSTRAINT "availability_blocks_order_check" CHECK ("availability_blocks"."end_at" > "availability_blocks"."start_at"),
	CONSTRAINT "availability_blocks_length_check" CHECK ("availability_blocks"."end_at" - "availability_blocks"."start_at" <= interval '366 days'),
	CONSTRAINT "availability_blocks_title_check" CHECK (char_length("availability_blocks"."title") between 1 and 120),
	CONSTRAINT "availability_blocks_cancel_check" CHECK (("availability_blocks"."cancelled_at" is null) = ("availability_blocks"."cancelled_by_user_id" is null))
);
--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "job_title" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "skills" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "working_hours" jsonb;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "availability_blocks" ADD CONSTRAINT "availability_blocks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "availability_blocks" ADD CONSTRAINT "availability_blocks_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "availability_blocks" ADD CONSTRAINT "availability_blocks_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "availability_blocks" ADD CONSTRAINT "availability_blocks_member_fk" FOREIGN KEY ("organization_id","user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "availability_blocks_org_user_start_idx" ON "availability_blocks" USING btree ("organization_id","user_id","start_at");--> statement-breakpoint
CREATE INDEX "availability_blocks_org_start_idx" ON "availability_blocks" USING btree ("organization_id","start_at");--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_working_hours_check" CHECK ("memberships"."working_hours" is null or jsonb_array_length("memberships"."working_hours") = 7);--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_skills_check" CHECK (cardinality("memberships"."skills") <= 30);--> statement-breakpoint
CREATE TRIGGER availability_blocks_set_updated_at BEFORE UPDATE ON availability_blocks
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- Time off and blocks are cancelled, not deleted (SCH-005: explainable history).
REVOKE DELETE, TRUNCATE ON availability_blocks FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE availability_blocks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON availability_blocks TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- The calendar reads booked visits by window end as well as start.
CREATE INDEX job_visits_org_end_idx ON job_visits (organization_id, end_at)
  WHERE start_at IS NOT NULL;
