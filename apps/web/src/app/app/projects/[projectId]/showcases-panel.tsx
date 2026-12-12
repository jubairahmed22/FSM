'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Showcase, ShowcaseSummary } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { secondaryButton } from '@/components/ui';
import { getJson, sendJson } from '@/lib/client-api';
import { ShowcaseBadge } from '../../showcases/showcase-badge';

/** VIS-029: a project's showcases, and a way to start one. */
export function ShowcasesPanel({
  organizationId,
  projectId,
  projectName,
  canCreate,
}: {
  organizationId: string;
  projectId: string;
  projectName: string;
  /** showcase.manage on a project that is not archived. */
  canCreate: boolean;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [list, setList] = useState<ShowcaseSummary[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void getJson<{ data: ShowcaseSummary[] }>(
      `/api/v1/showcases?projectId=${projectId}&state=all`,
      organizationId,
    ).then((r) => {
      if (live) setList(r.ok ? r.data.data : []);
    });
    return () => {
      live = false;
    };
  }, [organizationId, projectId]);

  async function create() {
    setBusy(true);
    const r = await sendJson<Showcase>(
      '/api/v1/showcases',
      { projectId, title: projectName.slice(0, 120) },
      { organizationId },
    );
    setBusy(false);
    if (r.ok) router.push(`/app/showcases/${r.data.id}`);
    else toast(r.problem.detail ?? 'The showcase could not be started.', 'error');
  }

  return (
    <section
      aria-labelledby="showcases-heading"
      className="rounded-lg border border-border bg-surface p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="showcases-heading" className="text-title-sm font-semibold">
          Showcases
        </h2>
        {canCreate ? (
          <button type="button" className={secondaryButton} disabled={busy} onClick={create}>
            New showcase
          </button>
        ) : null}
      </div>
      {list === null ? (
        <p className="text-body text-secondary">Loading…</p>
      ) : list.length === 0 ? (
        <p className="text-body text-secondary">
          A showcase is a public page of approved photos, published once the customer agrees.
        </p>
      ) : (
        <ul className="grid gap-2">
          {list.map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center gap-2"
              data-testid="project-showcase"
            >
              <Link href={`/app/showcases/${s.id}`} className="font-medium text-brand underline">
                {s.title}
              </Link>
              <ShowcaseBadge status={s.status} />
              {s.archived ? <span className="text-caption text-secondary">Archived</span> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
