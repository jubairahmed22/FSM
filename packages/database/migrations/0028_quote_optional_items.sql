ALTER TABLE "quote_line_items" ADD COLUMN "optional" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_responses" ADD COLUMN "selected_options" integer[] DEFAULT '{}'::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_responses" ADD COLUMN "accepted_total_minor" bigint;--> statement-breakpoint
ALTER TABLE "quote_line_items" ADD CONSTRAINT "quote_line_items_optional_check" CHECK (not ("quote_line_items"."optional" and "quote_line_items"."item_type" = 'discount'));