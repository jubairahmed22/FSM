CREATE TABLE "price_book_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"price_book_id" uuid NOT NULL,
	"catalog_item_id" uuid NOT NULL,
	"unit_price" numeric(18, 6) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_book_entries_item_unique" UNIQUE("organization_id","price_book_id","catalog_item_id"),
	CONSTRAINT "price_book_entries_price_check" CHECK ("price_book_entries"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "price_books" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"branch_id" uuid,
	"customer_tag" text,
	"effective_from" date,
	"effective_to" date,
	"status" text DEFAULT 'active' NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_books_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "price_books_org_name_unique" UNIQUE("organization_id","name"),
	CONSTRAINT "price_books_status_check" CHECK ("price_books"."status" in ('active', 'archived')),
	CONSTRAINT "price_books_name_check" CHECK (length("price_books"."name") between 1 and 120),
	CONSTRAINT "price_books_tag_check" CHECK ("price_books"."customer_tag" is null or length("price_books"."customer_tag") between 1 and 50),
	CONSTRAINT "price_books_dates_check" CHECK ("price_books"."effective_from" is null or "price_books"."effective_to" is null or "price_books"."effective_from" <= "price_books"."effective_to")
);
--> statement-breakpoint
ALTER TABLE "quote_line_items" ADD COLUMN "price_book_id" uuid;--> statement-breakpoint
ALTER TABLE "quote_line_items" ADD COLUMN "price_book_name" text;--> statement-breakpoint
ALTER TABLE "price_book_entries" ADD CONSTRAINT "price_book_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_book_entries" ADD CONSTRAINT "price_book_entries_book_fk" FOREIGN KEY ("organization_id","price_book_id") REFERENCES "public"."price_books"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_book_entries" ADD CONSTRAINT "price_book_entries_item_fk" FOREIGN KEY ("organization_id","catalog_item_id") REFERENCES "public"."catalog_items"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_books" ADD CONSTRAINT "price_books_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_books" ADD CONSTRAINT "price_books_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "public"."branches"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE TRIGGER price_books_set_updated_at BEFORE UPDATE ON price_books
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER price_book_entries_set_updated_at BEFORE UPDATE ON price_book_entries
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE price_books ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON price_books TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE price_book_entries ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON price_book_entries TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- Books are archived, never deleted; entries are replaced as a set when a book's prices change.
REVOKE DELETE, TRUNCATE ON price_books FROM fsm_app, fsm_worker;--> statement-breakpoint
REVOKE TRUNCATE ON price_book_entries FROM fsm_app, fsm_worker;
