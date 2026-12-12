# ADR-0005: Logo watermarks drawn on export copies

- **Status:** Accepted
- **Date:** 2026-12-12
- **PRD refs:** VIS-010, C.5.3, C.10, §8 (`media_watermark_profiles`), §17.2

## Context

VIS-010 asks for a logo watermark that can be positioned and scaled, never touches the original, and can be left off for internal use. C.5.3 allows a company logo on an export derivative and forbids overwriting the original. The open questions were where the settings live, which outputs carry the logo, and whether watermarked copies are stored or made on request.

## Decision

- **One profile per organization** in `media_watermark_profiles`: position (four corners or centre), logo width as 5–50% of the photo's width, and opacity of 10–100%. It has an optimistic version, tenant RLS, no deletes, and every change is audited with before and after values. The logo is the branding logo (ORG-004); without one nothing can be watermarked.
- **Placement is one pure function** in `@fsm/domain` (`watermarkPlacement`) shared by the API, the worker and the settings preview. The logo keeps its aspect ratio, is shrunk if it would cover more than 40% of the photo's height, and sits 3% of the shorter side in from the edge.
- **Copies are made on request and not stored.** Originals are never read for this, let alone written:
  - **Download with logo** (`POST /media/{id}/watermarked`) returns a JPEG made from the photo's preview, or from its blurred copy when the photo has blur areas (VIS-009). While that copy is pending or failed the request is refused. Every copy is audited with the settings used.
  - **Photo reports** have a `watermark` switch, off by default. When a revision is generated the current profile is frozen into its content, and the worker draws the logo on every photo before it embeds them in the PDF. Later profile changes therefore never alter an issued revision, and a revision whose logo has gone fails to render rather than going out without it. Generating with the switch on and no logo is refused.
- **Internal use stays unmarked.** The app, the plain original download, bulk downloads and checklist PDFs carry no watermark. The watermark is opt-in per report and per download.
- The compositing step (resize the logo, scale its alpha by the opacity, then overlay) is about 25 lines and is written once in the API and once in the worker, because the two apps share no image package. Both use the shared placement function, so the results match.

## Consequences

- Share-link galleries (VIS-019) show previews through short-lived URLs and are not watermarked yet. Doing so needs stored watermarked derivatives, made by the worker when a link is created; the frozen-profile approach above carries over unchanged.
- Making copies on request costs one image decode and encode per download, which is fine at preview size (at most 2400 px). Storing derivatives can be added later without changing the API.
