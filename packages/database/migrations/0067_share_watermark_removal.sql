ALTER TABLE "share_link_watermarks" DROP CONSTRAINT "share_link_watermarks_status_check";--> statement-breakpoint
ALTER TABLE "share_links" ADD COLUMN "watermarks_removal_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "share_link_watermarks" ADD CONSTRAINT "share_link_watermarks_status_check" CHECK ("share_link_watermarks"."status" in ('pending', 'ready', 'failed', 'removed'));--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_watermark_removal_check" CHECK ("share_links"."watermarks_removal_requested_at" is null or "share_links"."watermark" is not null);--> statement-breakpoint
CREATE FUNCTION share_links_due_for_watermark_removal(p_limit integer)
  RETURNS TABLE (organization_id uuid, link_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT l.organization_id, l.id FROM share_links l
      WHERE l.watermark IS NOT NULL
        AND l.watermarks_removal_requested_at IS NULL
        AND (l.revoked_at IS NOT NULL OR l.expires_at <= now())
      ORDER BY l.expires_at, l.id
      LIMIT p_limit $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION share_links_due_for_watermark_removal(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION share_links_due_for_watermark_removal(integer) TO fsm_app;
