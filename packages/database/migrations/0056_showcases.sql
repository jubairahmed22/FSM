CREATE TABLE "showcase_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"showcase_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"asset_id" uuid NOT NULL,
	"paired_asset_id" uuid,
	"comparison_id" uuid,
	"caption" text DEFAULT '' NOT NULL,
	"position" integer NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by_user_id" uuid,
	"redaction_revision" integer,
	"paired_redaction_revision" integer,
	"added_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "showcase_items_kind_check" CHECK (("showcase_items"."kind" = 'photo' and "showcase_items"."paired_asset_id" is null and "showcase_items"."comparison_id" is null) or ("showcase_items"."kind" = 'pair' and "showcase_items"."paired_asset_id" is not null and "showcase_items"."comparison_id" is not null)),
	CONSTRAINT "showcase_items_caption_check" CHECK (length("showcase_items"."caption") <= 300),
	CONSTRAINT "showcase_items_approval_check" CHECK (("showcase_items"."approved_at" is null) = ("showcase_items"."approved_by_user_id" is null))
);
--> statement-breakpoint
CREATE TABLE "showcases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"service_category" text DEFAULT '' NOT NULL,
	"location_display" text DEFAULT 'hidden' NOT NULL,
	"consent_status" text DEFAULT 'not_recorded' NOT NULL,
	"consent_method" text,
	"consent_note" text DEFAULT '' NOT NULL,
	"consent_recorded_at" timestamp with time zone,
	"consent_recorded_by_user_id" uuid,
	"status" text DEFAULT 'draft' NOT NULL,
	"public_token" text NOT NULL,
	"indexable" boolean DEFAULT false NOT NULL,
	"published_at" timestamp with time zone,
	"published_by_user_id" uuid,
	"archived_at" timestamp with time zone,
	"created_by_user_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "showcases_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "showcases_public_token_unique" UNIQUE("public_token"),
	CONSTRAINT "showcases_title_check" CHECK (length("showcases"."title") between 1 and 120),
	CONSTRAINT "showcases_description_check" CHECK (length("showcases"."description") <= 2000),
	CONSTRAINT "showcases_category_check" CHECK (length("showcases"."service_category") <= 60),
	CONSTRAINT "showcases_consent_note_check" CHECK (length("showcases"."consent_note") <= 500),
	CONSTRAINT "showcases_published_consent_check" CHECK ("showcases"."status" <> 'published' or ("showcases"."consent_status" = 'granted' and "showcases"."archived_at" is null and "showcases"."published_at" is not null)),
	CONSTRAINT "showcases_consent_recorded_check" CHECK ("showcases"."consent_status" = 'not_recorded' or ("showcases"."consent_recorded_at" is not null and "showcases"."consent_method" is not null))
);
--> statement-breakpoint
ALTER TABLE "showcase_items" ADD CONSTRAINT "showcase_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "showcase_items" ADD CONSTRAINT "showcase_items_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "showcase_items" ADD CONSTRAINT "showcase_items_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "showcase_items" ADD CONSTRAINT "showcase_items_showcase_fk" FOREIGN KEY ("organization_id","showcase_id") REFERENCES "public"."showcases"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "showcase_items" ADD CONSTRAINT "showcase_items_asset_fk" FOREIGN KEY ("organization_id","asset_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "showcase_items" ADD CONSTRAINT "showcase_items_paired_asset_fk" FOREIGN KEY ("organization_id","paired_asset_id") REFERENCES "public"."media_assets"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "showcase_items" ADD CONSTRAINT "showcase_items_comparison_fk" FOREIGN KEY ("organization_id","comparison_id") REFERENCES "public"."media_comparisons"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "showcases" ADD CONSTRAINT "showcases_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "showcases" ADD CONSTRAINT "showcases_consent_recorded_by_user_id_users_id_fk" FOREIGN KEY ("consent_recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "showcases" ADD CONSTRAINT "showcases_published_by_user_id_users_id_fk" FOREIGN KEY ("published_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "showcases" ADD CONSTRAINT "showcases_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "showcases" ADD CONSTRAINT "showcases_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."work_projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "showcase_items_showcase_idx" ON "showcase_items" USING btree ("organization_id","showcase_id","position");--> statement-breakpoint
CREATE INDEX "showcases_org_project_idx" ON "showcases" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE TRIGGER showcases_set_updated_at BEFORE UPDATE ON showcases
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER showcase_items_set_updated_at BEFORE UPDATE ON showcase_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- Showcases are archived, never deleted. Items are a curated list: removing one is a plain delete.
REVOKE DELETE, TRUNCATE ON showcases FROM fsm_app, fsm_worker;--> statement-breakpoint
REVOKE TRUNCATE ON showcase_items FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE showcases ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON showcases TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE showcase_items ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON showcase_items TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- VIS-029: the public page has no tenant context. This reveals only the organization and id of a
-- showcase that is published right now; everything else is read under RLS.
CREATE FUNCTION showcase_lookup(p_token text)
  RETURNS TABLE (organization_id uuid, showcase_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT s.organization_id, s.id FROM showcases s
       JOIN organizations o ON o.id = s.organization_id AND o.status = 'active'
      WHERE s.public_token = p_token AND s.status = 'published' $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION showcase_lookup(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION showcase_lookup(text) TO fsm_app;--> statement-breakpoint
-- VIS-029 permissions for existing organizations' system roles (matches ROLE_TEMPLATES).
INSERT INTO role_permissions (organization_id, role_id, permission_key)
SELECT r.organization_id, r.id, p.key
FROM roles r
JOIN (VALUES
  ('owner', 'showcase.manage'), ('owner', 'showcase.publish'),
  ('admin', 'showcase.manage'), ('admin', 'showcase.publish'),
  ('dispatcher', 'showcase.manage')
) AS p(system_key, key) ON p.system_key = r.system_key
ON CONFLICT DO NOTHING;
