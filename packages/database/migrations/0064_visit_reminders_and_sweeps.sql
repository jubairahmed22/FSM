ALTER TABLE "job_visits" ADD COLUMN "reminder_sent_for" timestamp with time zone;--> statement-breakpoint
-- Scheduled sweeps (PRD 15.3, PRD 7.2). The API reads due work across organizations through these
-- functions only; each item is then changed inside that organization's own RLS scope.
CREATE FUNCTION quotes_due_to_expire(p_limit integer)
  RETURNS TABLE (organization_id uuid, quote_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT q.organization_id, q.id FROM quotes q
       JOIN organizations o ON o.id = q.organization_id
      WHERE o.status = 'active'
        AND q.status IN ('sent', 'changes_requested')
        AND q.expiry_date < (now() AT TIME ZONE o.timezone)::date
      ORDER BY q.expiry_date, q.id
      LIMIT p_limit $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION quotes_due_to_expire(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION quotes_due_to_expire(integer) TO fsm_app;
--> statement-breakpoint
-- Booked visits that start tomorrow in the visit's own time zone, for organizations that send
-- customer visit emails, not yet reminded about this start time.
CREATE FUNCTION visits_due_for_reminder(p_limit integer)
  RETURNS TABLE (organization_id uuid, visit_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT v.organization_id, v.id FROM job_visits v
       JOIN organizations o ON o.id = v.organization_id
       JOIN organization_settings s ON s.organization_id = v.organization_id
      WHERE o.status = 'active'
        AND s.customer_visit_emails
        AND v.status IN ('scheduled', 'dispatched')
        AND v.start_at IS NOT NULL
        AND v.reminder_sent_for IS DISTINCT FROM v.start_at
        AND (v.start_at AT TIME ZONE v.timezone)::date = (now() AT TIME ZONE v.timezone)::date + 1
      ORDER BY v.start_at, v.id
      LIMIT p_limit $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION visits_due_for_reminder(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION visits_due_for_reminder(integer) TO fsm_app;
