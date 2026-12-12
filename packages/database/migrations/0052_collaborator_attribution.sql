ALTER TABLE "media_assets" DROP CONSTRAINT "media_assets_uploader_fk";
--> statement-breakpoint
ALTER TABLE "project_comments" DROP CONSTRAINT "project_comments_author_fk";
--> statement-breakpoint
ALTER TABLE "media_assets" ADD COLUMN "uploaded_by_collaborator_id" uuid;--> statement-breakpoint
ALTER TABLE "project_comments" ADD COLUMN "author_collaborator_id" uuid;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_collaborator_fk" FOREIGN KEY ("organization_id","uploaded_by_collaborator_id") REFERENCES "public"."project_collaborators"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_comments" ADD CONSTRAINT "project_comments_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_comments" ADD CONSTRAINT "project_comments_collaborator_fk" FOREIGN KEY ("organization_id","author_collaborator_id") REFERENCES "public"."project_collaborators"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- VIS-020: uploads and comments by external collaborators. The member foreign keys became user
-- foreign keys; this trigger keeps the old guarantee for staff rows and ties a collaborator row
-- to the user who accepted that collaborator invitation.
CREATE FUNCTION check_member_or_collaborator() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_user uuid;
  v_collaborator uuid;
BEGIN
  IF TG_TABLE_NAME = 'media_assets' THEN
    v_user := NEW.uploaded_by_user_id;
    v_collaborator := NEW.uploaded_by_collaborator_id;
  ELSE
    v_user := NEW.author_user_id;
    v_collaborator := NEW.author_collaborator_id;
  END IF;
  IF v_collaborator IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM memberships m
                   WHERE m.organization_id = NEW.organization_id AND m.user_id = v_user) THEN
      RAISE EXCEPTION 'user % is not a member of organization %', v_user, NEW.organization_id
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM project_collaborators c
                    WHERE c.organization_id = NEW.organization_id AND c.id = v_collaborator
                      AND c.project_id = NEW.project_id AND c.user_id = v_user) THEN
    RAISE EXCEPTION 'collaborator % does not belong to user % on this project', v_collaborator, v_user
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER media_assets_attribution BEFORE INSERT OR UPDATE OF uploaded_by_user_id, uploaded_by_collaborator_id
  ON media_assets FOR EACH ROW EXECUTE FUNCTION check_member_or_collaborator();
--> statement-breakpoint
CREATE TRIGGER project_comments_attribution BEFORE INSERT OR UPDATE OF author_user_id, author_collaborator_id
  ON project_comments FOR EACH ROW EXECUTE FUNCTION check_member_or_collaborator();
