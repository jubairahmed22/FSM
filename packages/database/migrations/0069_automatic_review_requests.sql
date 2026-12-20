ALTER TABLE "review_requests" ALTER COLUMN "requested_by_user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "review_request_delay_days" integer;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "review_requests_auto_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD CONSTRAINT "organization_settings_review_delay_check" CHECK ("organization_settings"."review_request_delay_days" between 0 and 30
        and ("organization_settings"."review_request_delay_days" is null) = ("organization_settings"."review_requests_auto_since" is null));--> statement-breakpoint
CREATE FUNCTION jobs_due_for_review_request(p_limit integer)
  RETURNS TABLE (organization_id uuid, job_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT j.organization_id, j.id FROM jobs j
       JOIN organizations o ON o.id = j.organization_id
       JOIN organization_settings s ON s.organization_id = j.organization_id
       JOIN customers c ON c.organization_id = j.organization_id AND c.id = j.customer_id
      WHERE o.status = 'active'
        AND s.review_url IS NOT NULL
        AND s.review_request_delay_days IS NOT NULL
        AND j.status = 'completed'
        AND j.status_changed_at >= s.review_requests_auto_since
        AND j.status_changed_at <= now() - make_interval(days => s.review_request_delay_days)
        AND c.email IS NOT NULL
        AND c.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM review_requests r
                         WHERE r.organization_id = j.organization_id AND r.job_id = j.id)
      ORDER BY j.status_changed_at, j.id
      LIMIT p_limit $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION jobs_due_for_review_request(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION jobs_due_for_review_request(integer) TO fsm_app;
