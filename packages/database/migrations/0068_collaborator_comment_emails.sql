ALTER TABLE "project_collaborators" ADD COLUMN "comment_emails" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "project_collaborators" ADD COLUMN "last_comment_email_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE notification_messages DROP CONSTRAINT notification_messages_template_check;--> statement-breakpoint
ALTER TABLE notification_messages ADD CONSTRAINT notification_messages_template_check CHECK (template IN ('invitation', 'quote', 'invoice', 'share', 'visit_staff', 'visit_customer', 'quote_response', 'request_acknowledgement', 'portal_sign_in', 'collaborator_invitation', 'review_request', 'refund_update', 'payment_receipt', 'payment_received', 'new_request', 'quote_approval', 'collaborator_comment', 'collaborator_reply', 'test'));--> statement-breakpoint
ALTER TABLE notification_preferences DROP CONSTRAINT notification_preferences_category_check;--> statement-breakpoint
ALTER TABLE notification_preferences ADD CONSTRAINT notification_preferences_category_check CHECK (category IN ('schedule', 'quote_responses', 'payments', 'new_requests', 'quote_approvals', 'collaborator_comments'));
