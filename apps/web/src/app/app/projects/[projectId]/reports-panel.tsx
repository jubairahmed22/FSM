'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FileText, Plus } from 'lucide-react';
import type { Report, ReportSummary } from '@fsm/contracts';
import { REPORT_TEMPLATES, type ReportTemplate } from '@fsm/domain';
import { primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, getJson, sendJson } from '@/lib/client-api';
import { REPORT_TEMPLATE_LABELS, RevisionBadge } from '../../reports/status';

const input = 'h-10 rounded-md border border-border-strong bg-surface px-3 text-body';

/** VIS-021: the project's photo reports. */
export function ReportsPanel({
  organizationId,
  projectId,
  projectName,
  locale,
  timezone,
  canCreate,
}: {
  organizationId: string;
  projectId: string;
  projectName: string;
  locale: string;
  timezone: string;
  canCreate: boolean;
}) {
  const [reports, setReports] = useState<ReportSummary[] | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let live = true;
    void getJson<{ data: ReportSummary[] }>(
      `/api/v1/projects/${projectId}/reports`,
      organizationId,
    ).then((r) => {
      if (live) setReports(r.ok ? r.data.data : []);
    });
    return () => {
      live = false;
    };
  }, [projectId, organizationId]);

  const fmt = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: timezone }).format(
      new Date(iso),
    );

  return (
    <section
      aria-labelledby="reports-heading"
      className="rounded-lg border border-border bg-surface p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="reports-heading" className="text-title-sm font-semibold">
          Photo reports
        </h2>
        {canCreate ? (
          <button type="button" className={secondaryButton} onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" className="size-4" />
            New report
          </button>
        ) : null}
      </div>
      {reports === null ? (
        <p className="text-label text-secondary">Loading…</p>
      ) : reports.length === 0 ? (
        <p className="text-body text-secondary">
          No reports yet. A report turns chosen photos and before/after pairs into a PDF for the
          customer.
        </p>
      ) : (
        <ul className="grid gap-2">
          {reports.map((r) => (
            <li
              key={r.id}
              data-testid="report-row"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3"
            >
              <span className="grid gap-0.5">
                <Link href={`/app/reports/${r.id}`} className="font-medium text-brand underline">
                  <FileText aria-hidden="true" className="mr-1 inline size-4" />
                  {r.title}
                </Link>
                <span className="text-caption text-secondary">
                  {REPORT_TEMPLATE_LABELS[r.template]} · {r.itemCount}{' '}
                  {r.itemCount === 1 ? 'item' : 'items'} · updated {fmt(r.updatedAt)}
                </span>
              </span>
              {r.latestRevision ? (
                <span className="flex items-center gap-2 text-caption text-secondary">
                  Revision {r.latestRevision.revision}
                  <RevisionBadge {...r.latestRevision} />
                </span>
              ) : (
                <span className="text-caption text-secondary">Draft</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {creating ? (
        <NewReportDialog
          organizationId={organizationId}
          projectId={projectId}
          projectName={projectName}
          onCancel={() => setCreating(false)}
        />
      ) : null}
    </section>
  );
}

function NewReportDialog({
  organizationId,
  projectId,
  projectName,
  onCancel,
}: {
  organizationId: string;
  projectId: string;
  projectName: string;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [template, setTemplate] = useState<ReportTemplate>('completion');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const title = String(new FormData(e.currentTarget).get('title') ?? '');
    setBusy(true);
    const r = await sendJson<Report>(
      `/api/v1/projects/${projectId}/reports`,
      { template, title },
      { organizationId },
    );
    if (r.ok) {
      router.push(`/app/reports/${r.data.id}`);
      return;
    }
    setBusy(false);
    if (r.status === 422) setErrors(fieldErrors(r.problem));
    else setFailure(r.problem.detail ?? 'The report could not be created.');
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="new-report-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-full max-w-md rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form onSubmit={submit} noValidate className="grid gap-3">
        <h2 id="new-report-title" className="text-title-sm font-semibold">
          New photo report
        </h2>
        <label htmlFor="report-template" className="text-label font-medium">
          Template
        </label>
        <select
          id="report-template"
          value={template}
          onChange={(e) => setTemplate(e.target.value as ReportTemplate)}
          className={input}
        >
          {REPORT_TEMPLATES.map((t) => (
            <option key={t} value={t}>
              {REPORT_TEMPLATE_LABELS[t]}
            </option>
          ))}
        </select>
        <label htmlFor="report-title" className="text-label font-medium">
          Title
        </label>
        <input
          id="report-title"
          name="title"
          required
          maxLength={200}
          defaultValue={`${REPORT_TEMPLATE_LABELS[template]}: ${projectName}`}
          key={template}
          aria-invalid={errors.title ? true : undefined}
          className={input}
        />
        {errors.title || failure ? (
          <p role="alert" className="text-label text-danger">
            {errors.title ?? failure}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryButton} onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className={primaryButton} disabled={busy}>
            {busy ? 'Creating…' : 'Create and add photos'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
