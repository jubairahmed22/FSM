'use client';

import { useEffect } from 'react';
import type { FieldVisit, FieldVisitSummary } from '@fsm/contracts';
import { getJson } from '@/lib/client-api';
import {
  MAX_DETAILS,
  saveOfflineShell,
  saveToday,
  saveVisit,
  type CacheMeta,
} from '@/lib/field-cache';

const SHELL_KEY = 'fsm-field-shell-saved';
const SHELL_EVERY_MS = 30 * 60 * 1000;

function refreshShell() {
  const last = Number(localStorage.getItem(SHELL_KEY) ?? 0);
  if (Date.now() - last < SHELL_EVERY_MS) return;
  void saveOfflineShell().then(() => localStorage.setItem(SHELL_KEY, String(Date.now())));
}

/**
 * Keeps the device's offline copy current (TEC-007) whenever a field page loads with a
 * connection: the visit list plus the details of the visits due soonest, or a single visit.
 * Nothing is saved when the browser cannot store it; the pages work the same either way.
 */
export function FieldCacheWriter(
  props: { meta: CacheMeta } & (
    | { kind: 'today'; today: string; visits: FieldVisitSummary[]; detailIds: string[] }
    | { kind: 'visit'; visit: FieldVisit }
  ),
) {
  const { meta } = props;
  const key =
    props.kind === 'today'
      ? `today:${props.today}:${props.visits.map((v) => `${v.id}@${v.version}`).join(',')}`
      : `visit:${JSON.stringify(props.visit)}`;

  useEffect(() => {
    if (typeof indexedDB === 'undefined') return;
    let live = true;
    const save = async () => {
      if (props.kind === 'visit') {
        await saveVisit(meta, props.visit);
      } else {
        const ids = props.detailIds.slice(0, MAX_DETAILS);
        await saveToday(meta, { today: props.today, visits: props.visits }, ids);
        for (const id of ids) {
          if (!live) return;
          const result = await getJson<FieldVisit>(
            `/api/v1/field/visits/${id}`,
            meta.organizationId,
          );
          if (result.ok) await saveVisit(meta, result.data);
        }
      }
      refreshShell();
    };
    void save().catch(() => undefined);
    return () => {
      live = false;
    };
    // The key captures everything that changes what is saved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}
