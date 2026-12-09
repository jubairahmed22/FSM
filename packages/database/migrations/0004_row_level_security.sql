-- 0004 row-level security (hand-written, reviewed). ADR-0003, PRD 11.2.
-- Defence in depth: the API also scopes every query. Runtime roles see tenant rows only for the
-- organization set with set_config('app.org_id', ..., true) inside the current transaction.
-- RLS is ENABLED, not FORCED: the schema owner (fsm_migrator) is not a runtime role.

CREATE TRIGGER sessions_set_updated_at BEFORE UPDATE ON sessions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER accounts_set_updated_at BEFORE UPDATE ON accounts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER verifications_set_updated_at BEFORE UPDATE ON verifications
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION app_org_id() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.org_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint

-- organizations: the current tenant, plus organizations the current user belongs to (switcher).
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON organizations TO fsm_app, fsm_worker
  USING (
    id = app_org_id()
    OR EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.organization_id = organizations.id AND m.user_id = app_user_id() AND m.status = 'active'
    )
  )
  WITH CHECK (id = app_org_id());
--> statement-breakpoint

-- memberships: the current tenant's memberships, plus the current user's own memberships.
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON memberships TO fsm_app, fsm_worker
  USING (organization_id = app_org_id() OR user_id = app_user_id())
  WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint

-- roles: current tenant, plus roles referenced by the current user's own memberships.
ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON roles TO fsm_app, fsm_worker
  USING (
    organization_id = app_org_id()
    OR EXISTS (SELECT 1 FROM memberships m WHERE m.role_id = roles.id AND m.user_id = app_user_id())
  )
  WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint

ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON branches TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint
ALTER TABLE role_permissions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON role_permissions TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON audit_events TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint
ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON idempotency_keys TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint
ALTER TABLE outbox_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_access ON outbox_events TO fsm_app, fsm_worker
  USING (organization_id = app_org_id()) WITH CHECK (organization_id = app_org_id());
--> statement-breakpoint
-- The outbox relay reads and marks every tenant's events; it never reads business tables this way.
CREATE POLICY relay_access ON outbox_events FOR ALL TO fsm_worker USING (true) WITH CHECK (true);
