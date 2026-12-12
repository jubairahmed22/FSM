'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CircleAlert,
  CloudUpload,
  ImagePlus,
  Mail,
  MapPin,
  Navigation,
  Phone,
} from 'lucide-react';
import type { FieldVisit } from '@fsm/contracts';
import {
  MEDIA_CONTENT_TYPES,
  MEDIA_MAX_BYTES,
  checkFieldAction,
  fieldActions,
  isMediaContentType,
  type FieldAction,
  type VisitStatus,
} from '@fsm/domain';
import { enqueue, sha256Hex } from '@/lib/field-queue';
import { useDisplayFormat } from '@/components/display-format';
import { primaryButton, secondaryButton, textLink } from '@/components/ui';
import { VisitStatusBadge, formatWindow } from '../../../app/jobs/status';
import { useQueue } from '../../field-runtime';
import { FieldChecklists, useChecklists } from './field-checklists';
import { FieldTasks } from './field-tasks';
import { SignaturePad } from './signature-pad';

const ACTION_LABELS: Record<FieldAction, string> = {
  en_route: 'On my way',
  arrive: 'Arrived',
  start_work: 'Start work',
  complete: 'Complete visit',
};
const ACTION_DONE: Record<FieldAction, string> = {
  en_route: 'On my way',
  arrive: 'Arrived',
  start_work: 'Work started',
  complete: 'Visit completed',
};
const LOCATION_KEY = 'fsm-field-location-consent';

type Capture = { id: string; name: string; url: string; kind: 'photo' | 'video' };

function readConsent() {
  try {
    return localStorage.getItem(LOCATION_KEY) === 'yes';
  } catch {
    return false;
  }
}

/** One position for a batch of captures, or null when refused, unavailable or slow (C-17). */
function currentPosition(): Promise<{
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  source: 'device';
} | null> {
  if (!('geolocation' in navigator)) return Promise.resolve(null);
  return new Promise((resolve) =>
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({
          latitude: p.coords.latitude,
          longitude: p.coords.longitude,
          accuracyM: Number.isFinite(p.coords.accuracy) ? p.coords.accuracy : null,
          source: 'device',
        }),
      () => resolve(null),
      { timeout: 5000, maximumAge: 60_000 },
    ),
  );
}

function mapsUrl(v: FieldVisit['location']) {
  const query =
    v.latitude !== null && v.longitude !== null
      ? `${v.latitude},${v.longitude}`
      : [v.line1, v.line2, v.city, v.region, v.postalCode, v.countryCode]
          .filter(Boolean)
          .join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/**
 * The technician's workspace for one visit. Every change is written to this device first and
 * sent by the queue, so it works the same with or without signal; the status shown includes
 * changes still waiting to sync.
 */
export function VisitWorkspace({
  visit,
  organizationId,
  organizationTimezone,
  permissions,
}: {
  visit: FieldVisit;
  organizationId: string;
  organizationTimezone: string;
  permissions: string[];
}) {
  const router = useRouter();
  const queue = useQueue();
  const dates = useDisplayFormat(visit.timezone);
  const [tapped, setTapped] = useState<{ id: string; action: FieldAction }[]>([]);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [notesSaved, setNotesSaved] = useState(0);
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [locationOn, setLocationOn] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLocationOn(readConsent()), 0);
    return () => clearTimeout(timer);
  }, []);

  const mine = (queue ?? []).filter((i) => i.visitId === visit.id);
  const failedIds = new Set(mine.filter((i) => i.state === 'failed').map((i) => i.id));
  const queuedActions = mine.flatMap((i) =>
    i.kind === 'action' && i.state !== 'failed' ? [{ id: i.id, action: i.action }] : [],
  );
  const pendingActions = [
    ...queuedActions,
    ...tapped.filter((t) => !failedIds.has(t.id) && !queuedActions.some((q) => q.id === t.id)),
  ];
  // Applying an action the server has already applied is not a valid transition, so folding
  // the local actions over the server status gives the right answer before and after sync.
  let status: VisitStatus = visit.status;
  for (const { action } of pendingActions) {
    const check = checkFieldAction(status, action);
    if (check.ok) status = check.to;
  }
  const checklists = useChecklists(visit, mine);
  const canComplete = permissions.includes('visit.complete_assigned');
  const completeBlocked = checklists.blocking.length > 0;
  const next = fieldActions(status).filter((a) => a !== 'complete' || canComplete);

  // When this visit's changes have all been sent, fetch the server's view (time entries etc.).
  const waiting = mine.filter((i) => i.state !== 'failed').length;
  const lastWaiting = useRef(waiting);
  useEffect(() => {
    if (waiting < lastWaiting.current) router.refresh();
    lastWaiting.current = waiting;
  }, [waiting, router]);

  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  async function act(action: FieldAction) {
    const id = crypto.randomUUID();
    setTapped((t) => [...t, { id, action }]);
    await enqueue({
      kind: 'action',
      id,
      organizationId,
      visitId: visit.id,
      label: `${ACTION_DONE[action]} · ${visit.job.number}`,
      action,
      occurredAt: new Date().toISOString(),
    });
  }

  async function saveNote(e: React.FormEvent) {
    e.preventDefault();
    const body = note.trim();
    if (!body) {
      setNoteError('Write a note first.');
      return;
    }
    setNoteError(null);
    await enqueue({
      kind: 'note',
      id: crypto.randomUUID(),
      organizationId,
      visitId: visit.id,
      label: `Note · ${visit.job.number}`,
      body: body.slice(0, 5000),
      occurredAt: new Date().toISOString(),
    });
    setNote('');
    setNotesSaved((n) => n + 1);
  }

  async function addFiles(list: FileList | null): Promise<string[]> {
    if (!list || list.length === 0 || !visit.projectId) return [];
    const files = [...list];
    setBusy(true);
    setCaptureError(null);
    const rejected: string[] = [];
    const location = locationOn ? await currentPosition() : null;
    const offset = -new Date().getTimezoneOffset();
    const added: Capture[] = [];
    for (const file of files) {
      const type = file.type === 'image/jpg' ? 'image/jpeg' : file.type;
      if (!isMediaContentType(type) || MEDIA_CONTENT_TYPES[type] === 'document') {
        rejected.push(`${file.name}: not a supported photo or video`);
        continue;
      }
      const kind = MEDIA_CONTENT_TYPES[type];
      if (file.size === 0 || file.size > MEDIA_MAX_BYTES[kind]) {
        rejected.push(`${file.name}: empty or too large`);
        continue;
      }
      const id = crypto.randomUUID();
      await enqueue({
        kind: 'media',
        id,
        organizationId,
        visitId: visit.id,
        projectId: visit.projectId,
        label: `${kind === 'video' ? 'Video' : 'Photo'} ${file.name} · ${visit.job.number}`,
        blob: file,
        fileName: file.name.slice(0, 255),
        contentType: type,
        sizeBytes: file.size,
        checksumSha256: await sha256Hex(file),
        capturedAt: new Date(file.lastModified || Date.now()).toISOString(),
        capturedTzOffsetMinutes: offset,
        location,
      });
      const url = URL.createObjectURL(file);
      urls.current.push(url);
      added.push({ id, name: file.name, url, kind });
    }
    setCaptures((c) => [...added.reverse(), ...c]);
    if (rejected.length > 0) setCaptureError(rejected.join('; '));
    setBusy(false);
    return added.map((a) => a.id);
  }

  function toggleLocation(on: boolean) {
    setLocationOn(on);
    try {
      localStorage.setItem(LOCATION_KEY, on ? 'yes' : 'no');
    } catch {
      // Private mode: the choice lasts for this page only.
    }
  }

  const { customer, contact, location, job } = visit;
  const mediaWaiting = mine.filter((i) => i.kind === 'media' && i.state !== 'failed').length;
  const notesWaiting = mine.filter((i) => i.kind === 'note' && i.state !== 'failed').length;
  const failed = mine.filter((i) => i.state === 'failed');
  const capturedWaiting = new Set(mine.filter((i) => i.kind === 'media').map((i) => i.id));

  return (
    <div className="flex flex-col gap-5">
      <header>
        <p className="text-caption text-secondary">{job.number}</p>
        <h1 className="text-title font-semibold">{job.title}</h1>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span data-testid="visit-status">
            <VisitStatusBadge status={status} />
          </span>
          {pendingActions.length > 0 && status !== visit.status ? (
            <span className="text-caption text-warning">Waiting to sync</span>
          ) : null}
        </div>
        <p className="mt-1 text-caption text-secondary">
          {visit.startAt && visit.endAt
            ? formatWindow(
                dates.format,
                { startAt: visit.startAt, endAt: visit.endAt, timezone: visit.timezone },
                visit.timezone !== organizationTimezone,
              )
            : 'Not booked'}
        </p>
      </header>

      {failed.length > 0 && (
        <div role="alert" className="rounded-md border border-danger/40 bg-danger-subtle p-3">
          <p className="flex items-center gap-1.5 text-label font-semibold text-danger">
            <CircleAlert aria-hidden="true" className="size-4" />
            {failed.length === 1
              ? 'A change was not accepted'
              : `${failed.length} changes were not accepted`}
          </p>
          <ul className="mt-1 text-caption">
            {failed.map((f) => (
              <li key={f.id}>
                {f.label}: {f.error}
              </li>
            ))}
          </ul>
          <a href="/field/sync" className={`${textLink} mt-1 inline-block`}>
            Review on the sync page
          </a>
        </div>
      )}

      <section aria-label="Status" className="flex flex-col gap-2">
        {next.length > 0 ? (
          next.map((action, index) => (
            <button
              key={action}
              type="button"
              disabled={action === 'complete' && completeBlocked}
              onClick={() => void act(action)}
              className={`${index === 0 ? primaryButton : secondaryButton} h-12 w-full text-body`}
            >
              {ACTION_LABELS[action]}
            </button>
          ))
        ) : status === 'completed' ? (
          <p className="text-body text-success">This visit is complete.</p>
        ) : fieldActions(status).includes('complete') && !canComplete ? (
          <p className="text-caption text-secondary">
            Your role cannot complete visits. Ask the office to complete it.
          </p>
        ) : (
          <p className="text-caption text-secondary">No status changes are open on this visit.</p>
        )}
        {next.includes('complete') && completeBlocked ? (
          <p data-testid="complete-blocked" className="text-caption text-warning">
            Submit {checklists.blocking.map((v) => v.run.template.name).join(', ')} before
            completing the visit.
          </p>
        ) : null}
      </section>

      <section
        aria-labelledby="customer-heading"
        className="rounded-md border border-border bg-surface p-3"
      >
        <h2 id="customer-heading" className="text-label font-semibold">
          Customer
        </h2>
        <p className="text-body">{customer.name}</p>
        <div className="mt-1 flex flex-wrap gap-2">
          {customer.phone && (
            <a href={`tel:${customer.phone}`} className={`${secondaryButton} h-11`}>
              <Phone aria-hidden="true" className="size-4" /> Call {customer.phone}
            </a>
          )}
          {customer.email && (
            <a href={`mailto:${customer.email}`} className={`${secondaryButton} h-11`}>
              <Mail aria-hidden="true" className="size-4" /> Email
            </a>
          )}
        </div>
        {contact && (
          <div className="mt-2">
            <p className="text-caption text-secondary">Site contact</p>
            <p className="text-body">{contact.name}</p>
            {contact.phone && (
              <a href={`tel:${contact.phone}`} className={textLink}>
                Call {contact.phone}
              </a>
            )}
          </div>
        )}
      </section>

      <section
        aria-labelledby="address-heading"
        className="rounded-md border border-border bg-surface p-3"
      >
        <h2 id="address-heading" className="text-label font-semibold">
          Address
        </h2>
        <address className="text-body not-italic">
          {location.line1}
          {location.line2 ? <>, {location.line2}</> : null}
          <br />
          {[location.city, location.region, location.postalCode].filter(Boolean).join(', ')}
        </address>
        <a
          href={mapsUrl(location)}
          target="_blank"
          rel="noreferrer"
          className={`${secondaryButton} mt-2 h-11`}
        >
          <Navigation aria-hidden="true" className="size-4" /> Directions
        </a>
        {location.accessInstructions && (
          <div className="mt-2">
            <p className="flex items-center gap-1 text-caption font-semibold">
              <MapPin aria-hidden="true" className="size-3.5" /> Access
            </p>
            <p className="whitespace-pre-wrap text-body">{location.accessInstructions}</p>
          </div>
        )}
      </section>

      {(visit.instructions || job.description || job.instructions) && (
        <section
          aria-labelledby="work-heading"
          className="rounded-md border border-border bg-surface p-3"
        >
          <h2 id="work-heading" className="text-label font-semibold">
            The work
          </h2>
          {job.description && <p className="whitespace-pre-wrap text-body">{job.description}</p>}
          {visit.instructions && (
            <div className="mt-2">
              <p className="text-caption font-semibold">For this visit</p>
              <p className="whitespace-pre-wrap text-body">{visit.instructions}</p>
            </div>
          )}
          {job.instructions && (
            <div className="mt-2 rounded-sm border border-warning/40 bg-warning-subtle p-2">
              <p className="text-caption font-semibold text-warning">
                {job.instructionsShareable
                  ? 'Job instructions (may be shared with the customer)'
                  : 'Internal instructions · not shared with the customer'}
              </p>
              <p className="whitespace-pre-wrap text-body">{job.instructions}</p>
            </div>
          )}
        </section>
      )}

      {/* CRM-006: job details the office marked for technicians (older cached copies have none). */}
      {(job.customFields ?? []).length > 0 && (
        <section
          aria-labelledby="details-heading"
          className="rounded-md border border-border bg-surface p-3"
        >
          <h2 id="details-heading" className="text-label font-semibold">
            Job details
          </h2>
          <dl className="mt-1 grid gap-1" data-testid="field-custom-fields">
            {job.customFields.map((f) => (
              <div key={f.id} className="flex flex-wrap gap-x-2">
                <dt className="text-caption text-secondary">{f.label}:</dt>
                <dd className="whitespace-pre-wrap text-body">{f.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {visit.lines.length > 0 && (
        <section
          aria-labelledby="items-heading"
          className="rounded-md border border-border bg-surface p-3"
        >
          <h2 id="items-heading" className="text-label font-semibold">
            Service items
          </h2>
          <ul className="mt-1 divide-y divide-border">
            {visit.lines.map((line, i) => (
              <li key={i} className="py-1.5">
                <p className="text-body">
                  {line.quantity}
                  {line.unit ? ` ${line.unit}` : ' ×'} {line.name}
                </p>
                {line.description && (
                  <p className="text-caption text-secondary">{line.description}</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <FieldTasks organizationId={organizationId} projectId={visit.projectId} />

      <FieldChecklists
        visit={visit}
        organizationId={organizationId}
        state={checklists}
        addMedia={addFiles}
      />

      <section
        aria-labelledby="capture-heading"
        className="rounded-md border border-border bg-surface p-3"
      >
        <h2 id="capture-heading" className="text-label font-semibold">
          Photos and video
        </h2>
        {visit.projectId ? (
          <>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className={`${primaryButton} h-12 cursor-pointer`}>
                <Camera aria-hidden="true" className="size-5" /> Camera
                <input
                  type="file"
                  accept="image/*,video/*"
                  capture="environment"
                  multiple
                  disabled={busy}
                  className="sr-only"
                  onChange={(e) => {
                    void addFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
              </label>
              <label className={`${secondaryButton} h-12 cursor-pointer`}>
                <ImagePlus aria-hidden="true" className="size-5" /> Add from device
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/heic,video/mp4,video/quicktime,video/webm"
                  multiple
                  disabled={busy}
                  className="sr-only"
                  aria-label="Add photos or video from this device"
                  onChange={(e) => {
                    void addFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
            <label className="mt-2 flex min-h-[var(--fsm-touch-target)] items-center gap-2 text-caption">
              <input
                type="checkbox"
                checked={locationOn}
                onChange={(e) => toggleLocation(e.target.checked)}
                className="size-5"
              />
              Add my location to new photos
            </label>
            {busy && (
              <p role="status" className="text-caption text-secondary">
                Saving to this device…
              </p>
            )}
            {captureError && (
              <p role="alert" className="text-caption text-danger">
                Not added: {captureError}
              </p>
            )}
            <p
              role="status"
              data-testid="media-waiting"
              className="mt-1 text-caption text-secondary"
            >
              {mediaWaiting > 0 ? (
                <span className="inline-flex items-center gap-1">
                  <CloudUpload aria-hidden="true" className="size-3.5" />
                  {mediaWaiting} waiting to upload
                </span>
              ) : captures.length > 0 ? (
                'All captures uploaded'
              ) : (
                'Photos are added to the job’s project with this visit.'
              )}
            </p>
            {captures.length > 0 && (
              <ul aria-label="Captured on this device" className="mt-2 grid grid-cols-4 gap-1">
                {captures.slice(0, 16).map((c) => (
                  <li
                    key={c.id}
                    className="relative aspect-square overflow-hidden rounded-sm bg-surface-muted"
                  >
                    {c.kind === 'photo' ? (
                      // eslint-disable-next-line @next/next/no-img-element -- local blob preview
                      <img src={c.url} alt={c.name} className="size-full object-cover" />
                    ) : (
                      <span className="flex size-full items-center justify-center p-1 text-center text-caption">
                        Video {c.name}
                      </span>
                    )}
                    {capturedWaiting.has(c.id) && (
                      <span className="absolute right-0.5 bottom-0.5 rounded-sm bg-surface px-1 text-caption">
                        <CloudUpload aria-label="Waiting to upload" className="size-3.5" />
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {captures.length > 16 && (
              <p className="text-caption text-secondary">and {captures.length - 16} more</p>
            )}
          </>
        ) : (
          <p className="text-caption text-secondary">
            This job has no project yet, so photos cannot be added. Ask the office to open one.
          </p>
        )}
      </section>

      <section
        aria-labelledby="notes-heading"
        className="rounded-md border border-border bg-surface p-3"
      >
        <h2 id="notes-heading" className="text-label font-semibold">
          Notes
        </h2>
        {visit.projectId ? (
          <form onSubmit={(e) => void saveNote(e)} className="mt-1 flex flex-col gap-2">
            <label htmlFor="field-note" className="text-caption text-secondary">
              Added to the job’s project for the team
            </label>
            <textarea
              id="field-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              maxLength={5000}
              aria-invalid={noteError ? true : undefined}
              aria-describedby={noteError ? 'field-note-error' : undefined}
              className="rounded-md border border-border-strong bg-surface p-2 text-body"
            />
            {noteError && (
              <p id="field-note-error" className="text-caption text-danger">
                {noteError}
              </p>
            )}
            <button type="submit" className={`${secondaryButton} h-11`}>
              Save note
            </button>
            {notesSaved > 0 && (
              <p role="status" className="text-caption text-secondary">
                {notesWaiting > 0
                  ? `${notesWaiting} ${notesWaiting === 1 ? 'note' : 'notes'} waiting to sync`
                  : 'Notes sent to the team'}
              </p>
            )}
          </form>
        ) : (
          <p className="text-caption text-secondary">This job has no project for notes yet.</p>
        )}
      </section>

      <SignaturePad visit={visit} organizationId={organizationId} mine={mine} />

      {visit.timeEntries.length > 0 && (
        <section
          aria-labelledby="time-heading"
          className="rounded-md border border-border bg-surface p-3"
        >
          <h2 id="time-heading" className="text-label font-semibold">
            Time
          </h2>
          <ul className="mt-1 text-caption">
            {visit.timeEntries.map((t) => (
              <li key={t.id}>
                {t.kind === 'travel' ? 'Travel' : 'On site'} · {t.user.name}:{' '}
                {dates.time(t.startedAt)}–{t.endedAt ? dates.time(t.endedAt) : 'now'}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
