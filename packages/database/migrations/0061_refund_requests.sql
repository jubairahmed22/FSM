CREATE TABLE "refund_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"method" text,
	"refunded_on" date NOT NULL,
	"reason" text NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"channel" text NOT NULL,
	"status" text NOT NULL,
	"provider" text,
	"provider_account" text,
	"provider_refund_id" text,
	"failure_reason" text DEFAULT '' NOT NULL,
	"requested_by_user_id" uuid,
	"decided_by_user_id" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text DEFAULT '' NOT NULL,
	"payment_refund_id" uuid,
	"return_payment_id" uuid,
	"completed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refund_requests_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "refund_requests_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "refund_requests_provider_refund_unique" UNIQUE("provider","provider_refund_id"),
	CONSTRAINT "refund_requests_kind_check" CHECK ("refund_requests"."kind" in ('refund', 'reversal')),
	CONSTRAINT "refund_requests_amount_check" CHECK ("refund_requests"."amount_minor" > 0),
	CONSTRAINT "refund_requests_currency_check" CHECK ("refund_requests"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "refund_requests_method_check" CHECK (("refund_requests"."kind" = 'refund') = ("refund_requests"."method" is not null) and ("refund_requests"."method" is null or "refund_requests"."method" in ('cash', 'check', 'bank_transfer', 'card', 'other'))),
	CONSTRAINT "refund_requests_channel_check" CHECK ("refund_requests"."channel" in ('manual', 'provider')),
	CONSTRAINT "refund_requests_status_check" CHECK ("refund_requests"."status" in ('awaiting_approval', 'rejected', 'processing', 'succeeded', 'failed')),
	CONSTRAINT "refund_requests_provider_check" CHECK (("refund_requests"."channel" = 'provider') = ("refund_requests"."provider" is not null) and ("refund_requests"."channel" = 'manual' or "refund_requests"."kind" = 'refund')),
	CONSTRAINT "refund_requests_reason_check" CHECK (length("refund_requests"."reason") between 1 and 2000),
	CONSTRAINT "refund_requests_reference_check" CHECK (length("refund_requests"."reference") <= 200),
	CONSTRAINT "refund_requests_failure_check" CHECK (length("refund_requests"."failure_reason") <= 500),
	CONSTRAINT "refund_requests_note_check" CHECK (length("refund_requests"."decision_note") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "refund_approval_threshold" numeric(18, 6);--> statement-breakpoint
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_payment_refund_id_payment_refunds_id_fk" FOREIGN KEY ("payment_refund_id") REFERENCES "public"."payment_refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_return_payment_id_payments_id_fk" FOREIGN KEY ("return_payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_payment_fk" FOREIGN KEY ("organization_id","payment_id") REFERENCES "public"."payments"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_invoice_fk" FOREIGN KEY ("organization_id","invoice_id") REFERENCES "public"."invoices"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "refund_requests_invoice_idx" ON "refund_requests" USING btree ("organization_id","invoice_id");--> statement-breakpoint
CREATE INDEX "refund_requests_open_idx" ON "refund_requests" USING btree ("organization_id","status") WHERE "refund_requests"."status" in ('awaiting_approval', 'processing');--> statement-breakpoint
ALTER TABLE "organization_settings" ADD CONSTRAINT "organization_settings_refund_threshold_check" CHECK ("organization_settings"."refund_approval_threshold" >= 0);--> statement-breakpoint
CREATE TRIGGER refund_requests_set_updated_at BEFORE UPDATE ON refund_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- A request is the record of what was tried: never deleted, even when rejected or failed.
REVOKE DELETE, TRUNCATE ON refund_requests FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE refund_requests ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON refund_requests TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- A provider refund event names only the provider's refund id (and the request id we sent as
-- metadata); this finds the organization and request before tenant context exists.
CREATE FUNCTION refund_request_lookup(p_provider text, p_refund_id text, p_request_id text)
  RETURNS TABLE (organization_id uuid, refund_request_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT organization_id, id FROM refund_requests
      WHERE provider = p_provider
        AND (provider_refund_id = p_refund_id
          OR (provider_refund_id IS NULL AND id = CASE
                WHEN p_request_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                THEN p_request_id::uuid END))
      LIMIT 1 $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION refund_request_lookup(text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION refund_request_lookup(text, text, text) TO fsm_app;--> statement-breakpoint
-- Owners and admins approve refunds above the business's approval amount (off by default).
INSERT INTO role_permissions (organization_id, role_id, permission_key)
SELECT r.organization_id, r.id, p.key
FROM roles r
JOIN (VALUES ('owner', 'payment.refund.approve'), ('admin', 'payment.refund.approve'))
  AS p(system_key, key) ON p.system_key = r.system_key
ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE notification_messages DROP CONSTRAINT notification_messages_template_check;--> statement-breakpoint
ALTER TABLE notification_messages ADD CONSTRAINT notification_messages_template_check CHECK (template IN ('invitation', 'quote', 'invoice', 'share', 'visit_staff', 'visit_customer', 'quote_response', 'request_acknowledgement', 'portal_sign_in', 'collaborator_invitation', 'review_request', 'refund_update', 'test'));
