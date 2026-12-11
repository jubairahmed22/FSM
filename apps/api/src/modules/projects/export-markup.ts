import type { AnnotationObject } from '@fsm/contracts';
import { redactionRegions } from '@fsm/domain';
import {
  and,
  desc,
  eq,
  inArray,
  mediaAnnotationRevisions,
  mediaRedactions,
  type Transaction,
} from '@fsm/database';

/** What customer-facing exports may show of one photo's latest markup revision. */
export interface ExportMarkup {
  revision: number;
  shareable: boolean;
  /** Shapes customers see: none unless the revision is shareable, and never blur areas. */
  annotations: AnnotationObject[];
  /**
   * The redacted derivative to show instead of the preview (VIS-009). Blur applies whether or
   * not the rest of the markup is shared: an area someone hid is never shown to customers.
   */
  redaction: { revision: number; status: 'pending' | 'ready' | 'failed'; key: string } | null;
}

/** Shapes drawn over an exported photo: blur areas are burnt into the image instead. */
export const drawnShapes = (objects: AnnotationObject[]) =>
  objects.filter((o) => o.type !== 'blur');

/**
 * The latest markup of each photo, as reports and share links freeze it (C.5.3, C.5.4, C.5.7).
 * Photos without markup are absent from the map.
 */
export async function exportMarkup(
  tx: Transaction,
  organizationId: string,
  assetIds: string[],
): Promise<Map<string, ExportMarkup>> {
  const result = new Map<string, ExportMarkup>();
  if (assetIds.length === 0) return result;
  const rows = await tx
    .selectDistinctOn([mediaAnnotationRevisions.assetId], {
      assetId: mediaAnnotationRevisions.assetId,
      revision: mediaAnnotationRevisions.revision,
      objects: mediaAnnotationRevisions.objects,
      shareable: mediaAnnotationRevisions.shareable,
      redactionStatus: mediaRedactions.status,
      redactionKey: mediaRedactions.objectKey,
    })
    .from(mediaAnnotationRevisions)
    .leftJoin(
      mediaRedactions,
      and(
        eq(mediaRedactions.organizationId, mediaAnnotationRevisions.organizationId),
        eq(mediaRedactions.assetId, mediaAnnotationRevisions.assetId),
        eq(mediaRedactions.revision, mediaAnnotationRevisions.revision),
      ),
    )
    .where(
      and(
        eq(mediaAnnotationRevisions.organizationId, organizationId),
        inArray(mediaAnnotationRevisions.assetId, assetIds),
      ),
    )
    .orderBy(mediaAnnotationRevisions.assetId, desc(mediaAnnotationRevisions.revision));
  for (const r of rows) {
    const objects = r.objects as AnnotationObject[];
    const blurred = redactionRegions(objects).length > 0;
    result.set(r.assetId, {
      revision: r.revision,
      shareable: r.shareable,
      annotations: r.shareable ? drawnShapes(objects) : [],
      // Blur without a derivative cannot be honoured, so it counts as failed: never the original.
      redaction:
        blurred || r.redactionKey
          ? {
              revision: r.revision,
              status: r.redactionKey ? r.redactionStatus! : 'failed',
              key: r.redactionKey ?? '',
            }
          : null,
    });
  }
  return result;
}
