CREATE TABLE "document_sequences" (
	"organization_id" uuid NOT NULL,
	"document_type" text NOT NULL,
	"prefix" text NOT NULL,
	"next_value" integer DEFAULT 1 NOT NULL,
	"padding" integer DEFAULT 4 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_sequences_organization_id_document_type_pk" PRIMARY KEY("organization_id","document_type"),
	CONSTRAINT "document_sequences_type_check" CHECK ("document_sequences"."document_type" in ('request', 'quote', 'job', 'invoice')),
	CONSTRAINT "document_sequences_prefix_check" CHECK ("document_sequences"."prefix" ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,11}$'),
	CONSTRAINT "document_sequences_next_check" CHECK ("document_sequences"."next_value" >= 1),
	CONSTRAINT "document_sequences_padding_check" CHECK ("document_sequences"."padding" between 1 and 10)
);
--> statement-breakpoint
ALTER TABLE "document_sequences" ADD CONSTRAINT "document_sequences_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE TRIGGER document_sequences_set_updated_at BEFORE UPDATE ON document_sequences
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- Sequences are created with the organization and never removed by runtime roles.
REVOKE DELETE, TRUNCATE ON document_sequences FROM fsm_app, fsm_worker;
--> statement-breakpoint
ALTER TABLE document_sequences ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON document_sequences TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint
INSERT INTO document_sequences (organization_id, document_type, prefix)
SELECT o.id, t.document_type, t.prefix
FROM organizations o
CROSS JOIN (VALUES ('request', 'REQ-'), ('quote', 'Q-'), ('job', 'J-'), ('invoice', 'INV-')) AS t(document_type, prefix)
ON CONFLICT DO NOTHING;
