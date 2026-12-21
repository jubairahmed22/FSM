ALTER TABLE "notification_messages" ADD COLUMN "headline" text;--> statement-breakpoint
ALTER TABLE "notification_messages" ADD COLUMN "link_path" text;--> statement-breakpoint
ALTER TABLE "notification_messages" ADD COLUMN "read_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "notification_messages_recipient_user_idx" ON "notification_messages" USING btree ("organization_id","recipient_user_id","created_at");--> statement-breakpoint
ALTER TABLE "notification_messages" ADD CONSTRAINT "notification_messages_link_path_check" CHECK ("notification_messages"."link_path" is null or ("notification_messages"."link_path" like '/%' and "notification_messages"."link_path" not like '//%'));--> statement-breakpoint
-- Hand-written. In-app alerts: the line and link are part of the record and never change; a
-- member may mark their own alerts read, once. The API may update only `read_at`.
CREATE OR REPLACE FUNCTION notification_messages_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.organization_id, NEW.template, NEW.channel, NEW.category, NEW.recipient_user_id,
      NEW.recipient_customer_id, NEW.recipient_email, NEW.entity_type, NEW.entity_id,
      NEW.created_at, NEW.headline, NEW.link_path)
     IS DISTINCT FROM
     (OLD.organization_id, OLD.template, OLD.channel, OLD.category, OLD.recipient_user_id,
      OLD.recipient_customer_id, OLD.recipient_email, OLD.entity_type, OLD.entity_id,
      OLD.created_at, OLD.headline, OLD.link_path) THEN
    RAISE EXCEPTION 'a notification record cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('sent', 'suppressed') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'a % notification cannot change state', OLD.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.read_at IS NOT NULL AND NEW.read_at IS DISTINCT FROM OLD.read_at THEN
    RAISE EXCEPTION 'a read alert stays read' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
GRANT UPDATE (read_at, updated_at) ON notification_messages TO fsm_app;
