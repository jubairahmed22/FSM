-- PRD 15.3 fixed automations: a payment receipt to the customer, and office alerts when a
-- customer pays online or sends a web request (each a category members may turn off).
ALTER TABLE notification_messages DROP CONSTRAINT notification_messages_template_check;--> statement-breakpoint
ALTER TABLE notification_messages ADD CONSTRAINT notification_messages_template_check CHECK (template IN ('invitation', 'quote', 'invoice', 'share', 'visit_staff', 'visit_customer', 'quote_response', 'request_acknowledgement', 'portal_sign_in', 'collaborator_invitation', 'review_request', 'refund_update', 'payment_receipt', 'payment_received', 'new_request', 'test'));--> statement-breakpoint
ALTER TABLE notification_preferences DROP CONSTRAINT notification_preferences_category_check;--> statement-breakpoint
ALTER TABLE notification_preferences ADD CONSTRAINT notification_preferences_category_check CHECK (category IN ('schedule', 'quote_responses', 'payments', 'new_requests'));
