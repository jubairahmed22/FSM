'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, CheckCircle2, CircleAlert, ExternalLink } from 'lucide-react';
import type { Comparison, Media, Showcase, ShowcaseItem } from '@fsm/contracts';
import {
  SHOWCASE_CATEGORY_MAX,
  SHOWCASE_CAPTION_MAX,
  SHOWCASE_CONSENT_LABELS,
  SHOWCASE_DESCRIPTION_MAX,
  SHOWCASE_TITLE_MAX,
} from '@fsm/domain';
import { PageHeader, StatusBadge } from '@fsm/design-system';
import { useDisplayFormat } from '@/components/display-format';
import { useFeedback } from '@/components/feedback';
import { primaryButton, secondaryButton } from '@/components/ui';
import { getJson, sendJson } from '@/lib/client-api';
import { PhotoPicker } from '../../projects/[projectId]/photo-picker';
import { ShowcaseBadge } from '../showcase-badge';

const input =
  'h-10 rounded-md border border-border-strong bg-surface px-3 text-body font-normal disabled:opacity-60';
const area =
  'min-h-24 rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal';
const label = 'flex flex-col gap-1 text-label font-medium';

const METHODS = [
  ['written', 'Signed or written agreement'],
  ['email', 'Email'],
  ['verbal', 'Verbal (noted below)'],
  ['portal', 'Customer portal'],
] as const;

/**
 * VIS-029: builds a showcase. Drafting staff add photos and words; publishers record the
 * customer's consent, approve each item and publish. The page explains what still blocks
 * publishing rather than hiding the button.
 */
export function ShowcaseEditor({
  organizationId,
  initial,
  canManage,
  canPublish,
}: {
  organizationId: string;
  initial: Showcase;
  canManage: boolean;
  canPublish: boolean;
}) {
  const { toast, confirm } = useFeedback();
  const format = useDisplayFormat();
  const [s, setS] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pairs, setPairs] = useState<Comparison[]>([]);
  const base = `/api/v1/showcases/${s.id}`;
  const editable = canManage && !s.archived;

  useEffect(() => {
    let live = true;
    void getJson<{ data: Comparison[] }>(
      `/api/v1/projects/${initial.project.id}/comparisons`,
      organizationId,
    ).then((r) => {
      if (live && r.ok) setPairs(r.data.data.filter((c) => !c.archivedAt));
    });
    return () => {
      live = false;
    };
  }, [organizationId, initial.project.id]);

  async function call(path: string, body: unknown, method = 'POST', done?: string) {
    setBusy(true);
    const r = await sendJson<Showcase>(`${base}${path}`, body, { method, organizationId });
    setBusy(false);
    if (r.ok) {
      setS(r.data);
      if (done) toast(done, 'success');
      return true;
    }
    toast(r.problem.detail ?? 'That did not work. Try again.', 'error');
    return false;
  }

  async function saveDetails(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    await call(
      '',
      {
        title: String(f.get('title') ?? ''),
        description: String(f.get('description') ?? ''),
        serviceCategory: String(f.get('serviceCategory') ?? ''),
        locationDisplay: f.get('locationDisplay') === 'city' ? 'city' : 'hidden',
        ...(canPublish
          ? { indexable: f.get('indexable') === 'on', inPortfolio: f.get('inPortfolio') === 'on' }
          : {}),
        version: s.version,
      },
      'PATCH',
      'Details saved.',
    );
  }

  async function recordConsent(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const status = String(f.get('consentStatus'));
    if (status !== 'granted' && s.status === 'published') {
      const ok = await confirm({
        title: 'Take the page down?',
        body: 'Recording that the customer declined or withdrew consent unpublishes this showcase straight away.',
        confirmLabel: 'Record and unpublish',
        destructive: true,
      });
      if (!ok) return;
    }
    if (
      await call(
        '/consent',
        {
          status,
          method: String(f.get('consentMethod')),
          note: String(f.get('consentNote') ?? ''),
          version: s.version,
        },
        'PUT',
        'Consent recorded.',
      )
    ) {
      e.currentTarget?.reset();
    }
  }

  async function addPhotos(photos: Media[]) {
    setPicking(false);
    for (const p of photos) {
      if (!(await call('/items', { mediaId: p.id }))) return;
    }
    if (photos.length)
      toast(photos.length === 1 ? 'Photo added.' : `${photos.length} photos added.`, 'success');
  }

  const inShowcase = new Set(s.items.filter((i) => i.kind === 'photo').map((i) => i.photo.mediaId));
  const pairsIn = new Set(s.items.map((i) => i.comparisonId).filter(Boolean));
  const offeredPairs = pairs.filter((p) => !pairsIn.has(p.id));

  return (
    <>
      <PageHeader
        title={s.title}
        description={`From ${s.project.name}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ShowcaseBadge status={s.status} />
            <Link href={`/app/projects/${s.project.id}`} className={secondaryButton}>
              Open project
            </Link>
          </div>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="grid min-w-0 content-start gap-6">
          <section
            aria-labelledby="publish-heading"
            className="rounded-lg border border-border bg-surface p-4"
          >
            <h2 id="publish-heading" className="mb-2 text-title-sm font-semibold">
              Public page
            </h2>
            {s.status === 'published' ? (
              <div className="grid gap-2">
                <p className="text-body">
                  Live since {format.dateTime(s.publishedAt!)}. Only approved items are shown.
                </p>
                <p className="flex flex-wrap items-center gap-2">
                  <a
                    href={s.publicPath}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-brand underline"
                  >
                    Open the public page
                    <ExternalLink aria-hidden="true" className="size-4" />
                  </a>
                  <button
                    type="button"
                    className={secondaryButton}
                    onClick={() =>
                      void navigator.clipboard
                        ?.writeText(`${window.location.origin}${s.publicPath}`)
                        .then(() => toast('Link copied.', 'success'))
                    }
                  >
                    Copy link
                  </button>
                </p>
                {canPublish ? (
                  <div>
                    <button
                      type="button"
                      className={secondaryButton}
                      disabled={busy}
                      onClick={() =>
                        call('/unpublish', { version: s.version }, 'POST', 'Page taken down.')
                      }
                    >
                      Unpublish
                    </button>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="grid gap-2">
                {s.publishBlocker ? (
                  <p className="flex items-start gap-2 text-body" data-testid="publish-blocker">
                    <CircleAlert
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-warning"
                    />
                    {s.publishBlocker}
                  </p>
                ) : (
                  <p className="flex items-start gap-2 text-body">
                    <CheckCircle2
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-success"
                    />
                    Ready to publish {s.approvedCount} approved{' '}
                    {s.approvedCount === 1 ? 'item' : 'items'}.
                  </p>
                )}
                {canPublish ? (
                  <div>
                    <button
                      type="button"
                      className={primaryButton}
                      disabled={busy || s.publishBlocker !== null}
                      onClick={() =>
                        call('/publish', { version: s.version }, 'POST', 'Showcase published.')
                      }
                    >
                      Publish
                    </button>
                  </div>
                ) : (
                  <p className="text-label text-secondary">
                    An owner or admin approves the photos and publishes.
                  </p>
                )}
              </div>
            )}
          </section>

          <section
            aria-labelledby="items-heading"
            className="rounded-lg border border-border bg-surface p-4"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 id="items-heading" className="text-title-sm font-semibold">
                Photos ({s.items.length})
              </h2>
              {editable ? (
                <div className="flex flex-wrap items-end gap-2">
                  <button
                    type="button"
                    className={secondaryButton}
                    onClick={() => setPicking(true)}
                  >
                    Add photos
                  </button>
                  {offeredPairs.length ? (
                    <form
                      className="flex items-end gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const id = String(new FormData(e.currentTarget).get('pair') ?? '');
                        if (id) void call('/items', { comparisonId: id }, 'POST', 'Pair added.');
                      }}
                    >
                      <label className={label}>
                        Before/after pair
                        <select name="pair" className={input}>
                          {offeredPairs.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.title}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button type="submit" className={secondaryButton} disabled={busy}>
                        Add pair
                      </button>
                    </form>
                  ) : null}
                </div>
              ) : null}
            </div>
            {s.items.length === 0 ? (
              <p className="text-body text-secondary">
                Add photos or before/after pairs of this project. Internal captions are never shown;
                each item gets its own public caption.
              </p>
            ) : (
              <ol className="grid gap-3">
                {s.items.map((item, index) => (
                  <ItemRow
                    key={`${item.id}-${item.caption}-${item.approvedAt ?? ''}`}
                    item={item}
                    index={index}
                    count={s.items.length}
                    busy={busy}
                    canManage={editable}
                    canPublish={canPublish && !s.archived}
                    onCall={call}
                    onRemove={async () => {
                      const ok = await confirm({
                        title: 'Remove this item?',
                        body: 'It comes off the showcase. The photo stays in the project.',
                        confirmLabel: 'Remove',
                        destructive: true,
                      });
                      if (ok) await call(`/items/${item.id}`, undefined, 'DELETE', 'Item removed.');
                    }}
                  />
                ))}
              </ol>
            )}
          </section>
        </div>

        <div className="grid content-start gap-4">
          <section
            aria-labelledby="consent-heading"
            className="rounded-lg border border-border bg-surface p-4"
          >
            <h2 id="consent-heading" className="mb-2 text-title-sm font-semibold">
              Customer consent
            </h2>
            <p className="text-body" data-testid="consent-status">
              {SHOWCASE_CONSENT_LABELS[s.consent.status]}
            </p>
            {s.consent.recordedAt ? (
              <p className="text-label text-secondary">
                {METHODS.find(([k]) => k === s.consent.method)?.[1]} · recorded by{' '}
                {s.consent.recordedBy?.name} on {format.dateTime(s.consent.recordedAt)}
                {s.consent.note ? ` · ${s.consent.note}` : ''}
              </p>
            ) : (
              <p className="text-label text-secondary">
                Ask the customer before publishing photos of their property.
              </p>
            )}
            {canPublish ? (
              <form
                className="mt-3 grid gap-2"
                aria-label="Record consent"
                onSubmit={recordConsent}
              >
                <label className={label}>
                  Decision
                  <select name="consentStatus" className={input} defaultValue="granted">
                    <option value="granted">Granted</option>
                    <option value="declined">Declined</option>
                    <option value="withdrawn">Withdrawn</option>
                  </select>
                </label>
                <label className={label}>
                  How it was given
                  <select name="consentMethod" className={input} defaultValue="written">
                    {METHODS.map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={label}>
                  Note (optional)
                  <input name="consentNote" maxLength={500} className={input} />
                </label>
                <div>
                  <button type="submit" className={secondaryButton} disabled={busy}>
                    Record consent
                  </button>
                </div>
              </form>
            ) : null}
          </section>

          <section
            aria-labelledby="details-heading"
            className="rounded-lg border border-border bg-surface p-4"
          >
            <h2 id="details-heading" className="mb-2 text-title-sm font-semibold">
              Details
            </h2>
            <form
              key={s.version}
              className="grid gap-3"
              aria-label="Showcase details"
              onSubmit={saveDetails}
            >
              <label className={label}>
                Title
                <input
                  name="title"
                  required
                  maxLength={SHOWCASE_TITLE_MAX}
                  defaultValue={s.title}
                  disabled={!editable}
                  className={input}
                />
              </label>
              <label className={label}>
                Description
                <textarea
                  name="description"
                  maxLength={SHOWCASE_DESCRIPTION_MAX}
                  defaultValue={s.description}
                  disabled={!editable}
                  className={area}
                />
              </label>
              <label className={label}>
                Service category
                <input
                  name="serviceCategory"
                  maxLength={SHOWCASE_CATEGORY_MAX}
                  defaultValue={s.serviceCategory}
                  disabled={!editable}
                  className={input}
                />
              </label>
              <label className={label}>
                Location on the page
                <select
                  name="locationDisplay"
                  defaultValue={s.locationDisplay}
                  disabled={!editable}
                  className={input}
                >
                  <option value="hidden">Hidden</option>
                  <option value="city">Town and region only</option>
                </select>
              </label>
              {s.locationDisplay === 'city' ? (
                <p className="text-caption text-secondary">
                  Shows: {s.place ?? 'nothing (the location has no town)'}. Street addresses are
                  never shown.
                </p>
              ) : null}
              <label className="inline-flex items-start gap-2 text-label">
                <input
                  type="checkbox"
                  name="indexable"
                  defaultChecked={s.indexable}
                  disabled={!canPublish || s.archived}
                  className="mt-0.5 size-4"
                />
                <span>
                  Let search engines list this page
                  <span className="block text-caption text-secondary">
                    Off: only people with the link find it.
                  </span>
                </span>
              </label>
              <label className="inline-flex items-start gap-2 text-label">
                <input
                  type="checkbox"
                  name="inPortfolio"
                  defaultChecked={s.inPortfolio}
                  disabled={!canPublish || s.archived}
                  className="mt-0.5 size-4"
                />
                <span>
                  Show on the business portfolio
                  <span className="block text-caption text-secondary">
                    Listed only while this showcase is published and the portfolio is switched on.
                  </span>
                </span>
              </label>
              {editable ? (
                <div>
                  <button type="submit" className={secondaryButton} disabled={busy}>
                    Save details
                  </button>
                </div>
              ) : null}
            </form>
            {canManage ? (
              <button
                type="button"
                className={`${secondaryButton} mt-3`}
                disabled={busy}
                onClick={async () => {
                  if (!s.archived && s.status === 'published') {
                    const ok = await confirm({
                      title: 'Archive and unpublish?',
                      body: 'Archiving takes the public page down.',
                      confirmLabel: 'Archive',
                      destructive: true,
                    });
                    if (!ok) return;
                  }
                  await call(
                    '',
                    { archived: !s.archived, version: s.version },
                    'PATCH',
                    s.archived ? 'Showcase restored.' : 'Showcase archived.',
                  );
                }}
              >
                {s.archived ? 'Restore showcase' : 'Archive showcase'}
              </button>
            ) : null}
          </section>
        </div>
      </div>
      {picking ? (
        <PhotoPicker
          organizationId={organizationId}
          projectId={s.project.id}
          title="Add photos to the showcase"
          confirmLabel="Add"
          exclude={[...inShowcase]}
          onCancel={() => setPicking(false)}
          onPick={addPhotos}
        />
      ) : null}
    </>
  );
}

function Thumb({ photo, alt }: { photo: ShowcaseItem['photo']; alt: string }) {
  return photo.thumbnailUrl ? (
    // eslint-disable-next-line @next/next/no-img-element -- short-lived signed preview URL
    <img
      src={photo.thumbnailUrl}
      alt={alt}
      className="h-24 w-32 rounded-md border border-border object-cover"
    />
  ) : (
    <div className="flex h-24 w-32 items-center justify-center rounded-md border border-border text-caption text-secondary">
      No preview
    </div>
  );
}

function ItemRow({
  item,
  index,
  count,
  busy,
  canManage,
  canPublish,
  onCall,
  onRemove,
}: {
  item: ShowcaseItem;
  index: number;
  count: number;
  busy: boolean;
  canManage: boolean;
  canPublish: boolean;
  onCall: (path: string, body: unknown, method?: string, done?: string) => Promise<boolean>;
  onRemove: () => void;
}) {
  const [caption, setCaption] = useState(item.caption);
  const path = `/items/${item.id}`;
  const ready = item.photo.ready && (item.pairedPhoto?.ready ?? true);
  const name = item.kind === 'pair' ? `Before/after pair ${index + 1}` : `Photo ${index + 1}`;
  return (
    <li
      className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-[auto_1fr]"
      data-testid="showcase-item"
      aria-label={name}
    >
      <div className="flex gap-2">
        <Thumb photo={item.photo} alt={item.kind === 'pair' ? 'Before' : 'Photo'} />
        {item.pairedPhoto ? <Thumb photo={item.pairedPhoto} alt="After" /> : null}
      </div>
      <div className="grid content-start gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {item.approvedBy ? (
            <StatusBadge tone="success" icon={<CheckCircle2 className="size-3.5" />}>
              Approved
            </StatusBadge>
          ) : (
            <StatusBadge tone="warning" icon={<CircleAlert className="size-3.5" />}>
              Not approved
            </StatusBadge>
          )}
          {!ready ? (
            <span className="text-caption text-danger">
              Archived, or its blurred copy is not ready
            </span>
          ) : null}
          {item.approvedBy ? (
            <span className="text-caption text-secondary">by {item.approvedBy.name}</span>
          ) : null}
        </div>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void onCall(path, { caption }, 'PATCH', 'Caption saved.');
          }}
        >
          <label className={`${label} min-w-48 flex-1`}>
            Public caption
            <input
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              maxLength={SHOWCASE_CAPTION_MAX}
              disabled={!canManage}
              className={input}
            />
          </label>
          {canManage && caption !== item.caption ? (
            <button type="submit" className={secondaryButton} disabled={busy}>
              Save caption
            </button>
          ) : null}
        </form>
        {canManage && item.approvedBy && !canPublish && caption !== item.caption ? (
          <p className="text-caption text-secondary">Changing the caption needs approving again.</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {canPublish ? (
            item.approvedBy ? (
              <button
                type="button"
                className={secondaryButton}
                disabled={busy}
                onClick={() => onCall(path, { approved: false }, 'PATCH', 'Approval withdrawn.')}
              >
                Withdraw approval<span className="sr-only"> of {name}</span>
              </button>
            ) : (
              <button
                type="button"
                className={secondaryButton}
                disabled={busy || !ready}
                onClick={() => onCall(path, { approved: true }, 'PATCH', 'Approved.')}
              >
                Approve<span className="sr-only"> {name}</span>
              </button>
            )
          ) : null}
          {canManage ? (
            <>
              <button
                type="button"
                className={secondaryButton}
                disabled={busy || index === 0}
                aria-label={`Move ${name} up`}
                onClick={() => onCall(path, { position: index - 1 }, 'PATCH')}
              >
                <ArrowUp aria-hidden="true" className="size-4" />
              </button>
              <button
                type="button"
                className={secondaryButton}
                disabled={busy || index === count - 1}
                aria-label={`Move ${name} down`}
                onClick={() => onCall(path, { position: index + 1 }, 'PATCH')}
              >
                <ArrowDown aria-hidden="true" className="size-4" />
              </button>
              <button type="button" className={secondaryButton} disabled={busy} onClick={onRemove}>
                Remove<span className="sr-only"> {name}</span>
              </button>
            </>
          ) : null}
        </div>
      </div>
    </li>
  );
}
