CREATE TABLE "notification_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"template" text NOT NULL,
	"channel" text DEFAULT 'email' NOT NULL,
	"category" text,
	"recipient_user_id" uuid,
	"recipient_customer_id" uuid,
	"recipient_email" "citext",
	"status" text NOT NULL,
	"suppress_reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"sent_at" timestamp with time zone,
	"entity_type" text,
	"entity_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_messages_suppressed_check" CHECK (("notification_messages"."status" = 'suppressed') = ("notification_messages"."suppress_reason" is not null)),
	CONSTRAINT "notification_messages_address_check" CHECK ("notification_messages"."status" = 'suppressed' or "notification_messages"."recipient_email" is not null),
	CONSTRAINT "notification_messages_sent_check" CHECK (("notification_messages"."status" = 'sent') = ("notification_messages"."sent_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"category" text NOT NULL,
	"email" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_preferences_organization_id_user_id_category_pk" PRIMARY KEY("organization_id","user_id","category")
);
--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "customer_visit_emails" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "service_emails" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_messages" ADD CONSTRAINT "notification_messages_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_messages" ADD CONSTRAINT "notification_messages_customer_fk" FOREIGN KEY ("organization_id","recipient_customer_id") REFERENCES "public"."customers"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_member_fk" FOREIGN KEY ("organization_id","user_id") REFERENCES "public"."memberships"("organization_id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notification_messages_org_created_idx" ON "notification_messages" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "notification_messages_entity_idx" ON "notification_messages" USING btree ("organization_id","entity_type","entity_id");--> statement-breakpoint
-- Hand-written: kind checks, triggers, privileges and row-level security.
ALTER TABLE notification_messages ADD CONSTRAINT notification_messages_template_check CHECK (template IN ('invitation', 'quote', 'invoice', 'share', 'visit_staff', 'visit_customer', 'quote_response', 'test'));--> statement-breakpoint
ALTER TABLE notification_messages ADD CONSTRAINT notification_messages_status_check CHECK (status IN ('queued', 'sent', 'failed', 'suppressed'));--> statement-breakpoint
ALTER TABLE notification_preferences ADD CONSTRAINT notification_preferences_category_check CHECK (category IN ('schedule', 'quote_responses'));--> statement-breakpoint
CREATE TRIGGER notification_messages_set_updated_at BEFORE UPDATE ON notification_messages
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER notification_preferences_set_updated_at BEFORE UPDATE ON notification_preferences
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- NOT-001: what a message was and who it was for never change; only its delivery outcome does.
CREATE FUNCTION notification_messages_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.organization_id, NEW.template, NEW.channel, NEW.category, NEW.recipient_user_id,
      NEW.recipient_customer_id, NEW.recipient_email, NEW.entity_type, NEW.entity_id,
      NEW.created_at)
     IS DISTINCT FROM
     (OLD.organization_id, OLD.template, OLD.channel, OLD.category, OLD.recipient_user_id,
      OLD.recipient_customer_id, OLD.recipient_email, OLD.entity_type, OLD.entity_id,
      OLD.created_at) THEN
    RAISE EXCEPTION 'a notification record cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('sent', 'suppressed') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'a % notification cannot change state', OLD.status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER notification_messages_guard BEFORE UPDATE ON notification_messages
  FOR EACH ROW EXECUTE FUNCTION notification_messages_guard();--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON notification_messages FROM fsm_app, fsm_worker;--> statement-breakpoint
REVOKE UPDATE ON notification_messages FROM fsm_app;--> statement-breakpoint
ALTER TABLE notification_messages ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON notification_messages TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON notification_preferences TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
