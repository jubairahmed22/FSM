ALTER TABLE "organization_settings" ADD COLUMN "quote_approval_threshold" numeric(18, 6);--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "internal_approved_version" integer;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "internal_approved_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "internal_approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "internal_approval_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_internal_approved_by_user_id_users_id_fk" FOREIGN KEY ("internal_approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD CONSTRAINT "organization_settings_quote_threshold_check" CHECK ("organization_settings"."quote_approval_threshold" >= 0);--> statement-breakpoint
ALTER TABLE notification_messages DROP CONSTRAINT notification_messages_template_check;--> statement-breakpoint
ALTER TABLE notification_messages ADD CONSTRAINT notification_messages_template_check CHECK (template IN ('invitation', 'quote', 'invoice', 'share', 'visit_staff', 'visit_customer', 'quote_response', 'request_acknowledgement', 'portal_sign_in', 'collaborator_invitation', 'review_request', 'refund_update', 'payment_receipt', 'payment_received', 'new_request', 'quote_approval', 'test'));--> statement-breakpoint
ALTER TABLE notification_preferences DROP CONSTRAINT notification_preferences_category_check;--> statement-breakpoint
ALTER TABLE notification_preferences ADD CONSTRAINT notification_preferences_category_check CHECK (category IN ('schedule', 'quote_responses', 'payments', 'new_requests', 'quote_approvals'));
