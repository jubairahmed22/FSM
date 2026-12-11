ALTER TABLE "branches" ADD COLUMN "line1" text;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "line2" text;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "region" text;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "postal_code" text;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "country_code" text;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "working_hours" jsonb;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "branch_scope" uuid[];--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_status_check" CHECK ("branches"."status" in ('active', 'archived'));--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_default_active_check" CHECK (not ("branches"."is_default" and "branches"."status" = 'archived'));--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_name_check" CHECK (length("branches"."name") between 1 and 120);--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_working_hours_check" CHECK ("branches"."working_hours" is null or jsonb_array_length("branches"."working_hours") = 7);--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_branch_scope_check" CHECK ("memberships"."branch_scope" is null or cardinality("memberships"."branch_scope") between 1 and 50);--> statement-breakpoint
-- ORG-005: a member's branch scope (null = every branch), read from their own membership.
CREATE FUNCTION app_branch_scope() RETURNS uuid[] LANGUAGE sql STABLE AS $$
  SELECT m.branch_scope FROM memberships m
  WHERE m.organization_id = app_org_id() AND m.user_id = app_user_id()
$$;--> statement-breakpoint
-- Restrictive: on top of tenant_access, a scoped member sees and writes only rows of their
-- branches. Workers and public-link requests (no user) are not branch-scoped.
CREATE POLICY branch_scope ON customers AS RESTRICTIVE FOR ALL TO fsm_app
  USING ((SELECT app_branch_scope()) IS NULL OR ARRAY[branch_id] <@ (SELECT app_branch_scope()))
  WITH CHECK ((SELECT app_branch_scope()) IS NULL OR ARRAY[branch_id] <@ (SELECT app_branch_scope()));--> statement-breakpoint
CREATE POLICY branch_scope ON requests AS RESTRICTIVE FOR ALL TO fsm_app
  USING ((SELECT app_branch_scope()) IS NULL OR ARRAY[branch_id] <@ (SELECT app_branch_scope()))
  WITH CHECK ((SELECT app_branch_scope()) IS NULL OR ARRAY[branch_id] <@ (SELECT app_branch_scope()));--> statement-breakpoint
CREATE POLICY branch_scope ON quotes AS RESTRICTIVE FOR ALL TO fsm_app
  USING ((SELECT app_branch_scope()) IS NULL OR ARRAY[branch_id] <@ (SELECT app_branch_scope()))
  WITH CHECK ((SELECT app_branch_scope()) IS NULL OR ARRAY[branch_id] <@ (SELECT app_branch_scope()));--> statement-breakpoint
CREATE POLICY branch_scope ON jobs AS RESTRICTIVE FOR ALL TO fsm_app
  USING ((SELECT app_branch_scope()) IS NULL OR ARRAY[branch_id] <@ (SELECT app_branch_scope()))
  WITH CHECK ((SELECT app_branch_scope()) IS NULL OR ARRAY[branch_id] <@ (SELECT app_branch_scope()));--> statement-breakpoint
CREATE POLICY branch_scope ON invoices AS RESTRICTIVE FOR ALL TO fsm_app
  USING ((SELECT app_branch_scope()) IS NULL OR ARRAY[branch_id] <@ (SELECT app_branch_scope()))
  WITH CHECK ((SELECT app_branch_scope()) IS NULL OR ARRAY[branch_id] <@ (SELECT app_branch_scope()));
