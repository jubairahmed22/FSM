CREATE TABLE "project_board_cards" (
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"column_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"added_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_board_cards_organization_id_board_id_project_id_pk" PRIMARY KEY("organization_id","board_id","project_id")
);
--> statement-breakpoint
CREATE TABLE "project_board_columns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_board_columns_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "project_board_columns_board_id_unique" UNIQUE("organization_id","board_id","id")
);
--> statement-breakpoint
CREATE TABLE "project_boards" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_by_user_id" uuid,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_boards_org_id_unique" UNIQUE("organization_id","id")
);
--> statement-breakpoint
ALTER TABLE "project_board_cards" ADD CONSTRAINT "project_board_cards_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_board_cards" ADD CONSTRAINT "project_board_cards_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_board_cards" ADD CONSTRAINT "project_board_cards_column_fk" FOREIGN KEY ("organization_id","board_id","column_id") REFERENCES "public"."project_board_columns"("organization_id","board_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_board_cards" ADD CONSTRAINT "project_board_cards_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."work_projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_board_columns" ADD CONSTRAINT "project_board_columns_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_board_columns" ADD CONSTRAINT "project_board_columns_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."project_boards"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_boards" ADD CONSTRAINT "project_boards_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_boards" ADD CONSTRAINT "project_boards_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_board_cards_column_idx" ON "project_board_cards" USING btree ("organization_id","column_id","position");--> statement-breakpoint
CREATE INDEX "project_board_cards_project_idx" ON "project_board_cards" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE INDEX "project_board_columns_board_idx" ON "project_board_columns" USING btree ("organization_id","board_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "project_boards_live_name_unique" ON "project_boards" USING btree ("organization_id",lower("name")) WHERE "project_boards"."archived_at" is null;--> statement-breakpoint
CREATE TRIGGER project_boards_set_updated_at BEFORE UPDATE ON project_boards
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER project_board_columns_set_updated_at BEFORE UPDATE ON project_board_columns
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER project_board_cards_set_updated_at BEFORE UPDATE ON project_board_cards
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON project_boards FROM fsm_app, fsm_worker;--> statement-breakpoint
REVOKE TRUNCATE ON project_board_columns, project_board_cards FROM fsm_app, fsm_worker;--> statement-breakpoint
ALTER TABLE project_boards ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON project_boards TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE project_board_columns ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON project_board_columns TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());--> statement-breakpoint
ALTER TABLE project_board_cards ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_access ON project_board_cards TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
