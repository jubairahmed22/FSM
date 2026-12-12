CREATE TABLE "project_collaborators" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"email" "citext" NOT NULL,
	"name" text NOT NULL,
	"capabilities" text[] NOT NULL,
	"token_hash" text,
	"invitation_expires_at" timestamp with time zone NOT NULL,
	"invited_by_user_id" uuid NOT NULL,
	"user_id" uuid,
	"accepted_at" timestamp with time zone,
	"access_expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"last_access_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_collaborators_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "project_collaborators_capabilities_check" CHECK ("project_collaborators"."capabilities" <@ array['upload', 'comment']::text[]),
	CONSTRAINT "project_collaborators_accepted_check" CHECK (("project_collaborators"."accepted_at" is null) = ("project_collaborators"."user_id" is null))
);
--> statement-breakpoint
ALTER TABLE "project_collaborators" ADD CONSTRAINT "project_collaborators_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_collaborators" ADD CONSTRAINT "project_collaborators_invited_by_user_id_users_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_collaborators" ADD CONSTRAINT "project_collaborators_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_collaborators" ADD CONSTRAINT "project_collaborators_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_collaborators" ADD CONSTRAINT "project_collaborators_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."work_projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_collaborators_live_email_unique" ON "project_collaborators" USING btree ("project_id","email") WHERE "project_collaborators"."revoked_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "project_collaborators_token_unique" ON "project_collaborators" USING btree ("token_hash") WHERE "project_collaborators"."token_hash" is not null;--> statement-breakpoint
CREATE INDEX "project_collaborators_user_idx" ON "project_collaborators" USING btree ("user_id") WHERE "project_collaborators"."revoked_at" is null;--> statement-breakpoint
CREATE TRIGGER project_collaborators_set_updated_at BEFORE UPDATE ON project_collaborators
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON project_collaborators FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE project_collaborators ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON project_collaborators TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
-- VIS-020: a collaborator is not a member, so RLS hides the invitation and the collaboration from
-- them. These return only organization ids (for an exact open-invitation token hash, or for the
-- caller's own live collaborations); the API then reads everything else inside that tenant.
CREATE FUNCTION collaborator_invitation_organization(p_token_hash text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT organization_id FROM project_collaborators
      WHERE token_hash = p_token_hash AND revoked_at IS NULL AND accepted_at IS NULL $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION collaborator_invitation_organization(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION collaborator_invitation_organization(text) TO fsm_app;--> statement-breakpoint
CREATE FUNCTION collaborator_access(p_user_id uuid)
  RETURNS TABLE (collaborator_id uuid, organization_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT c.id, c.organization_id FROM project_collaborators c
       JOIN organizations o ON o.id = c.organization_id AND o.status = 'active'
      WHERE c.user_id = p_user_id AND c.revoked_at IS NULL
        AND (c.access_expires_at IS NULL OR c.access_expires_at > now()) $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION collaborator_access(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION collaborator_access(uuid) TO fsm_app;--> statement-breakpoint
-- VIS-020: collaborator.manage for existing organizations' system roles (matches ROLE_TEMPLATES).
INSERT INTO role_permissions (organization_id, role_id, permission_key)
SELECT r.organization_id, r.id, 'collaborator.manage'
FROM roles r
WHERE r.system_key IN ('owner', 'admin', 'dispatcher')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE notification_messages DROP CONSTRAINT notification_messages_template_check;--> statement-breakpoint
ALTER TABLE notification_messages ADD CONSTRAINT notification_messages_template_check CHECK (template IN ('invitation', 'quote', 'invoice', 'share', 'visit_staff', 'visit_customer', 'quote_response', 'request_acknowledgement', 'portal_sign_in', 'collaborator_invitation', 'test'));
