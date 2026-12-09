ALTER TABLE "organization_settings" ADD COLUMN "document_footer" text;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "logo_key" text;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD CONSTRAINT "organization_settings_footer_length_check" CHECK (char_length("organization_settings"."document_footer") <= 1000);--> statement-breakpoint
ALTER TABLE "organization_settings" ADD CONSTRAINT "organization_settings_logo_key_check" CHECK ("organization_settings"."logo_key" like 'organizations/' || "organization_settings"."organization_id"::text || '/%');