CREATE TABLE "payment_accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"external_account_id" text NOT NULL,
	"status" text DEFAULT 'onboarding' NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"checked_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_accounts_org_unique" UNIQUE("organization_id"),
	CONSTRAINT "payment_accounts_external_unique" UNIQUE("provider","external_account_id"),
	CONSTRAINT "payment_accounts_provider_check" CHECK ("payment_accounts"."provider" in ('stripe')),
	CONSTRAINT "payment_accounts_status_check" CHECK ("payment_accounts"."status" in ('onboarding', 'ready', 'restricted')),
	CONSTRAINT "payment_accounts_external_check" CHECK (length("payment_accounts"."external_account_id") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "online_payments" DROP CONSTRAINT "online_payments_provider_check";--> statement-breakpoint
ALTER TABLE "online_payments" ADD COLUMN "provider_account" text;--> statement-breakpoint
ALTER TABLE "payment_accounts" ADD CONSTRAINT "payment_accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_accounts" ADD CONSTRAINT "payment_accounts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_payments" ADD CONSTRAINT "online_payments_provider_check" CHECK ("online_payments"."provider" in ('sandbox', 'stripe'));--> statement-breakpoint
CREATE TRIGGER payment_accounts_set_updated_at BEFORE UPDATE ON payment_accounts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- D-4: which account a business is paid into is kept, never deleted.
REVOKE DELETE, TRUNCATE ON payment_accounts FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE payment_accounts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON payment_accounts TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
