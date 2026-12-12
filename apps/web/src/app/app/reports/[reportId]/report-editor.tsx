'use client';

import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Columns2, ImagePlus, Trash2 } from 'lucide-react';
import type {
  Comparison,
  Report,
  ReportItem,
  ReportItemInput,
  ReportRevision,
  ReportRevisionSummary,
} from '@fsm/contracts';
import { REPORT_MAX_ITEMS, REPORT_TEMPLATES, type ReportTemplate } from '@fsm/domain';
import { PageHeader } from '@fsm/design-system';
import { useFeedback } from '@/components/feedback';
import { useDisplayFormat } from '@/components/display-format';
import { PdfDownload } from '@/components/pdf-download';
import { ReasonDialog } from '@/components/reason-dialog';
import { ShareDialog } from '@/components/share-dialog';
import { primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, getJson, sendJson } from '@/lib/client-api';
import { PhotoPicker } from '../../projects/[projectId]/photo-picker';
import { REPORT_TEMPLATE_LABELS, RevisionBadge } from '../status';
import { SignatureRecord, SignDialog } from './sign-dialog';

const input = 'h-10 rounded-md border border-border-strong bg-surface px-3 text-body';
const iconButton =
  'inline-flex size-9 items-center justify-center rounded-md border border-border hover:bg-surface-muted disabled:opacity-40';

interface Draft {
  template: ReportTemplate;
  title: string;
  summary: string;
  includeJobFacts: boolean;
  watermark: boolean;
  items: ReportItem[];
}

const draftOf = (r: Report): Draft => ({
  template: r.template,
  title: r.title,
  summary: r.summary,
  includeJobFacts: r.includeJobFacts,
  watermark: r.watermark,
  items: r.items,
});
const toInput = (i: ReportItem): ReportItemInput =>
  i.kind === 'photo'
    ? { kind: 'photo', mediaId: i.mediaId, caption: i.caption }
    : { kind: 'comparison', comparisonId: i.comparisonId, caption: i.caption };
const sameDraft = (a: Draft, b: Draft) =>
  JSON.stringify({ ...a, items: a.items.map(toInput) }) ===
  JSON.stringify({ ...b, items: b.items.map(toInput) });

export function ReportEditor({
  organizationId,
  initial,
  canEdit,
  canApprove,
  canShare,
}: {
  organizationId: string;
  initial: Report;
  canEdit: boolean;
  canApprove: boolean;
  canShare: boolean;
}) {
  const { toast, confirm } = useFeedback();
  const [report, setReport] = useState(initial);
  const [draft, setDraft] = useState<Draft>(() => draftOf(initial));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pairs, setPairs] = useState<Comparison[] | null>(null);
  const [revoking, setRevoking] = useState<ReportRevisionSummary | null>(null);
  const [sharing, setSharing] = useState<ReportRevisionSummary | null>(null);
  const [signing, setSigning] = useState<ReportRevisionSummary | null>(null);
  const [record, setRecord] = useState<ReportRevision | null>(null);
  const dirty = !sameDraft(draft, draftOf(report));
  const projectId = report.project.id;
  const url = `/api/v1/reports/${report.id}`;
  const rendering = report.revisions.some((r) => r.pdfStatus === 'pending');

  // While a PDF is being made, refresh the revisions without touching the draft.
  useEffect(() => {
    if (!rendering) return;
    const timer = setInterval(() => {
      void getJson<Report>(url, organizationId).then((r) => {
        if (r.ok) setReport((current) => ({ ...current, revisions: r.data.revisions }));
      });
    }, 2000);
    return () => clearInterval(timer);
  }, [rendering, url, organizationId]);

  const dates = useDisplayFormat();
  const fmt = (iso: string) => dates.dateTime(iso);

  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setItem = (index: number, item: ReportItem) =>
    update({ items: draft.items.map((x, i) => (i === index ? item : x)) });
  const move = (index: number, by: number) => {
    const items = [...draft.items];
    const [it] = items.splice(index, 1);
    items.splice(index + by, 0, it!);
    update({ items });
  };

  async function save() {
    setBusy(true);
    setErrors({});
    const r = await sendJson<Report>(
      url,
      {
        template: draft.template,
        title: draft.title,
        summary: draft.summary,
        includeJobFacts: draft.includeJobFacts,
        watermark: draft.watermark,
        items: draft.items.map(toInput),
        version: report.version,
      },
      { organizationId, method: 'PATCH' },
    );
    setBusy(false);
    if (r.ok) {
      setReport(r.data);
      setDraft(draftOf(r.data));
      toast('Report saved.');
    } else if (r.status === 422) {
      setErrors(fieldErrors(r.problem));
    } else {
      toast(r.problem.detail ?? 'Not saved.', 'error');
    }
  }

  async function generate() {
    setBusy(true);
    const r = await sendJson<Report>(
      `${url}/revisions`,
      { version: report.version },
      { organizationId },
    );
    setBusy(false);
    if (r.ok) {
      setReport(r.data);
      toast(`Revision ${r.data.revisions[0]!.revision} created. The PDF is being made.`);
    } else {
      toast(r.problem.errors?.[0]?.message ?? r.problem.detail ?? 'Not generated.', 'error');
    }
  }

  async function approve(rev: ReportRevisionSummary) {
    const ok = await confirm({
      title: `Approve revision ${rev.revision}?`,
      body: 'Approved revisions can be shared with the customer. Any earlier approved revision is superseded; its links keep working until you turn them off.',
      confirmLabel: 'Approve',
    });
    if (!ok) return;
    const r = await sendJson<Report>(`${url}/revisions/${rev.revision}/approve`, undefined, {
      organizationId,
    });
    if (r.ok) {
      setReport((current) => ({ ...current, revisions: r.data.revisions }));
      toast(`Revision ${rev.revision} approved.`);
    } else toast(r.problem.detail ?? 'Not approved.', 'error');
  }

  async function revoke(rev: ReportRevisionSummary, reason: string) {
    const r = await sendJson<Report>(
      `${url}/revisions/${rev.revision}/revoke`,
      { reason },
      { organizationId },
    );
    setRevoking(null);
    if (r.ok) {
      setReport((current) => ({ ...current, revisions: r.data.revisions }));
      toast(`Revision ${rev.revision} withdrawn. Its links no longer work.`);
    } else toast(r.problem.detail ?? 'Not withdrawn.', 'error');
  }

  async function refreshRevisions() {
    const r = await getJson<Report>(url, organizationId);
    if (r.ok) setReport((current) => ({ ...current, revisions: r.data.revisions }));
  }

  async function showRecord(rev: ReportRevisionSummary) {
    const r = await getJson<ReportRevision>(`${url}/revisions/${rev.revision}`, organizationId);
    if (r.ok) setRecord(r.data);
    else toast('The signature record could not be loaded.', 'error');
  }

  async function loadPairs() {
    const r = await getJson<{ data: Comparison[] }>(
      `/api/v1/projects/${projectId}/comparisons`,
      organizationId,
    );
    setPairs(r.ok ? r.data.data.filter((p) => p.customerVisible) : []);
  }

  const usedPairs = useMemo(
    () => new Set(draft.items.flatMap((i) => (i.kind === 'comparison' ? [i.comparisonId] : []))),
    [draft.items],
  );
  const full = draft.items.length >= REPORT_MAX_ITEMS;

  return (
    <>
      <PageHeader
        title={report.title}
        description={`${REPORT_TEMPLATE_LABELS[report.template]} for ${report.project.title}`}
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <section
          aria-labelledby="draft-heading"
          className="grid content-start gap-4 rounded-lg border border-border bg-surface p-4"
        >
          <h2 id="draft-heading" className="text-title-sm font-semibold">
            Draft
          </h2>
          <fieldset disabled={!canEdit} className="grid gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-label font-medium">
                Template
                <select
                  value={draft.template}
                  onChange={(e) => update({ template: e.target.value as ReportTemplate })}
                  className={input}
                >
                  {REPORT_TEMPLATES.map((t) => (
                    <option key={t} value={t}>
                      {REPORT_TEMPLATE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-label font-medium">
                Title
                <input
                  value={draft.title}
                  maxLength={200}
                  onChange={(e) => update({ title: e.target.value })}
                  aria-invalid={errors.title ? true : undefined}
                  className={input}
                />
                {errors.title ? (
                  <span role="alert" className="text-caption text-danger">
                    {errors.title}
                  </span>
                ) : null}
              </label>
            </div>
            <label className="grid gap-1 text-label font-medium">
              Summary for the customer
              <textarea
                value={draft.summary}
                rows={4}
                maxLength={10000}
                onChange={(e) => update({ summary: e.target.value })}
                className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
              />
            </label>
            <label className="flex items-center gap-2 text-label">
              <input
                type="checkbox"
                checked={draft.includeJobFacts}
                onChange={(e) => update({ includeJobFacts: e.target.checked })}
                className="size-4"
              />
              Show the job number, title and service location on the cover
            </label>
            <label className="flex items-center gap-2 text-label">
              <input
                type="checkbox"
                checked={draft.watermark}
                onChange={(e) => update({ watermark: e.target.checked })}
                className="size-4"
              />
              Put the company logo on every photo in the PDF (set under Settings → Business)
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">
                Photos and pairs ({draft.items.length}/{REPORT_MAX_ITEMS})
              </h3>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={secondaryButton}
                  disabled={full}
                  onClick={() => setPicking(true)}
                >
                  <ImagePlus aria-hidden="true" className="size-4" />
                  Add photos
                </button>
                <button
                  type="button"
                  className={secondaryButton}
                  disabled={full}
                  onClick={() => void loadPairs()}
                >
                  <Columns2 aria-hidden="true" className="size-4" />
                  Add a before/after pair
                </button>
              </div>
            </div>
            {pairs ? (
              <div className="grid gap-2 rounded-md border border-border p-3">
                {pairs.filter((p) => !usedPairs.has(p.id)).length === 0 ? (
                  <p className="text-label text-secondary">
                    No more pairs approved for customers. Approve a pair under “Before and after” on
                    the project first.
                  </p>
                ) : (
                  <ul className="grid gap-1">
                    {pairs
                      .filter((p) => !usedPairs.has(p.id))
                      .map((p) => (
                        <li key={p.id} className="flex items-center justify-between gap-2">
                          <span className="text-label">{p.title}</span>
                          <button
                            type="button"
                            className={secondaryButton}
                            onClick={() =>
                              update({
                                items: [
                                  ...draft.items,
                                  {
                                    kind: 'comparison',
                                    comparisonId: p.id,
                                    caption: p.caption || p.title,
                                    available: true,
                                    beforeThumbnailUrl: p.before.urls.thumbnail,
                                    afterThumbnailUrl: p.after.urls.thumbnail,
                                  },
                                ],
                              })
                            }
                          >
                            Add “{p.title}”
                          </button>
                        </li>
                      ))}
                  </ul>
                )}
                <button
                  type="button"
                  className={`${secondaryButton} justify-self-end`}
                  onClick={() => setPairs(null)}
                >
                  Close
                </button>
              </div>
            ) : null}
            {draft.items.length === 0 ? (
              <p className="text-body text-secondary">
                Add photos or approved before/after pairs. They appear in this order.
              </p>
            ) : (
              <ol className="grid gap-3">
                {draft.items.map((item, index) => {
                  const key = item.kind === 'photo' ? item.mediaId : item.comparisonId;
                  const thumbs =
                    item.kind === 'photo'
                      ? [item.thumbnailUrl]
                      : [item.beforeThumbnailUrl, item.afterThumbnailUrl];
                  const error = errors[`items.${index}`];
                  return (
                    <li
                      key={key}
                      data-testid="report-item"
                      className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-[auto_1fr_auto]"
                    >
                      <span className="flex gap-1">
                        {thumbs.map((src, i) =>
                          src ? (
                            // eslint-disable-next-line @next/next/no-img-element -- short-lived presigned URL
                            <img
                              key={i}
                              src={src}
                              alt=""
                              className="size-20 rounded object-cover"
                            />
                          ) : (
                            <span key={i} className="size-20 rounded bg-surface-muted" />
                          ),
                        )}
                      </span>
                      <label className="grid content-start gap-1 text-label font-medium">
                        {index + 1}.{' '}
                        {item.kind === 'photo' ? 'Photo caption' : 'Before/after caption'}
                        <textarea
                          value={item.caption}
                          rows={2}
                          maxLength={2000}
                          onChange={(e) => setItem(index, { ...item, caption: e.target.value })}
                          className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
                        />
                        {!item.available ? (
                          <span className="text-caption text-warning">
                            Not ready or archived — left out when generating.
                          </span>
                        ) : null}
                        {error ? (
                          <span role="alert" className="text-caption text-danger">
                            {error}
                          </span>
                        ) : null}
                      </label>
                      <span className="flex gap-1 sm:flex-col">
                        <button
                          type="button"
                          className={iconButton}
                          aria-label={`Move item ${index + 1} up`}
                          disabled={index === 0}
                          onClick={() => move(index, -1)}
                        >
                          <ArrowUp aria-hidden="true" className="size-4" />
                        </button>
                        <button
                          type="button"
                          className={iconButton}
                          aria-label={`Move item ${index + 1} down`}
                          disabled={index === draft.items.length - 1}
                          onClick={() => move(index, 1)}
                        >
                          <ArrowDown aria-hidden="true" className="size-4" />
                        </button>
                        <button
                          type="button"
                          className={iconButton}
                          aria-label={`Remove item ${index + 1}`}
                          onClick={() =>
                            update({ items: draft.items.filter((_, i) => i !== index) })
                          }
                        >
                          <Trash2 aria-hidden="true" className="size-4" />
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </fieldset>
          {canEdit ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {dirty ? (
                <span className="mr-auto text-label text-secondary" role="status">
                  Unsaved changes
                </span>
              ) : null}
              <button
                type="button"
                className={secondaryButton}
                disabled={busy || !dirty}
                onClick={() => void save()}
              >
                Save draft
              </button>
              <button
                type="button"
                className={primaryButton}
                disabled={busy || dirty || draft.items.length === 0}
                title={dirty ? 'Save the draft first' : undefined}
                onClick={() => void generate()}
              >
                Generate revision
              </button>
            </div>
          ) : null}
        </section>

        <section
          aria-labelledby="revisions-heading"
          className="grid content-start gap-3 rounded-lg border border-border bg-surface p-4"
        >
          <h2 id="revisions-heading" className="text-title-sm font-semibold">
            Revisions
          </h2>
          {report.revisions.length === 0 ? (
            <p className="text-body text-secondary">
              Generate a revision to make the PDF. Revisions never change; edit the draft and
              generate again for a new one.
            </p>
          ) : (
            <ol className="grid gap-3">
              {report.revisions.map((rev) => (
                <li
                  key={rev.id}
                  data-testid="report-revision"
                  className="grid gap-2 rounded-md border border-border p-3"
                >
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">Revision {rev.revision}</span>
                    <RevisionBadge state={rev.state} pdfStatus={rev.pdfStatus} />
                  </span>
                  <span className="text-caption text-secondary">
                    {rev.itemCount} {rev.itemCount === 1 ? 'item' : 'items'} ·{' '}
                    {rev.createdBy?.name ?? 'Someone'}, {fmt(rev.createdAt)}
                    {rev.reviewedBy && rev.reviewedAt
                      ? ` · approved by ${rev.reviewedBy.name}, ${fmt(rev.reviewedAt)}`
                      : ''}
                    {rev.activeLinks > 0
                      ? ` · ${rev.activeLinks} active ${rev.activeLinks === 1 ? 'link' : 'links'}`
                      : ''}
                  </span>
                  {rev.revokedReason ? (
                    <span className="text-caption">Withdrawn: {rev.revokedReason}</span>
                  ) : null}
                  {rev.signatures.length > 0 ? (
                    <span className="text-caption" data-testid="revision-signatures">
                      Signed by{' '}
                      {rev.signatures
                        .map((sig) => `${sig.signerName}, ${fmt(sig.signedAt)}`)
                        .join('; ')}{' '}
                      <button
                        type="button"
                        className="text-brand underline"
                        onClick={() => void showRecord(rev)}
                      >
                        View signature record
                      </button>
                    </span>
                  ) : null}
                  {rev.pdfFailure ? (
                    <span className="text-caption text-danger">
                      The PDF could not be made. Generate a new revision.
                    </span>
                  ) : null}
                  <span className="flex flex-wrap gap-2">
                    {rev.pdfStatus === 'ready' ? (
                      <PdfDownload
                        path={`${url}/revisions/${rev.revision}/pdf`}
                        organizationId={organizationId}
                      />
                    ) : null}
                    {canApprove && rev.allowedActions.includes('approve') ? (
                      <button
                        type="button"
                        className={primaryButton}
                        onClick={() => void approve(rev)}
                      >
                        Approve
                      </button>
                    ) : null}
                    {canShare && rev.allowedActions.includes('share') ? (
                      <button
                        type="button"
                        className={secondaryButton}
                        onClick={() => setSharing(rev)}
                      >
                        Share with customer
                      </button>
                    ) : null}
                    {canEdit && rev.allowedActions.includes('sign') ? (
                      <button
                        type="button"
                        className={secondaryButton}
                        onClick={() => setSigning(rev)}
                      >
                        Get signature
                      </button>
                    ) : null}
                    {canApprove && rev.allowedActions.includes('revoke') ? (
                      <button
                        type="button"
                        className={secondaryButton}
                        onClick={() => setRevoking(rev)}
                      >
                        Withdraw
                      </button>
                    ) : null}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      {picking ? (
        <PhotoPicker
          organizationId={organizationId}
          projectId={projectId}
          title="Add photos to the report"
          confirmLabel="Add photos"
          exclude={draft.items.flatMap((i) => (i.kind === 'photo' ? [i.mediaId] : []))}
          onCancel={() => setPicking(false)}
          onPick={(photos) => {
            setPicking(false);
            update({
              items: [
                ...draft.items,
                ...photos.slice(0, REPORT_MAX_ITEMS - draft.items.length).map((m): ReportItem => ({
                  kind: 'photo',
                  mediaId: m.id,
                  caption: m.caption,
                  available: true,
                  thumbnailUrl: m.urls.thumbnail,
                })),
              ],
            });
          }}
        />
      ) : null}
      {revoking ? (
        <ReasonDialog
          title={`Withdraw revision ${revoking.revision}?`}
          hint="Its share links stop working at once. Saved in the history."
          confirmLabel="Withdraw"
          onCancel={() => setRevoking(null)}
          onSubmit={(reason) => void revoke(revoking, reason)}
        />
      ) : null}
      {signing ? (
        <SignDialog
          organizationId={organizationId}
          reportId={report.id}
          revision={signing.revision}
          onCancel={() => setSigning(null)}
          onSigned={(signed) => {
            setSigning(null);
            toast(`Signature saved on revision ${signed.revision}.`);
            void refreshRevisions();
          }}
        />
      ) : null}
      {record ? (
        <SignatureRecord revision={record} onClose={() => setRecord(null)} formatInstant={fmt} />
      ) : null}
      {sharing ? (
        <ShareDialog
          organizationId={organizationId}
          projectId={projectId}
          target={{ kind: 'report', reportId: report.id, revision: sharing.revision }}
          defaultTitle={report.title}
          onCancel={() => setSharing(null)}
          onCreated={() =>
            void getJson<Report>(url, organizationId).then((r) => {
              if (r.ok) setReport((current) => ({ ...current, revisions: r.data.revisions }));
            })
          }
        />
      ) : null}
    </>
  );
}
