'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Ban, CheckCircle2, Clock, Copy, Mail, Send, UserPlus, UserX } from 'lucide-react';
import type { Collaborator, CollaboratorInvitation } from '@fsm/contracts';
import {
  COLLABORATOR_CAPABILITIES,
  COLLABORATOR_CAPABILITY_LABELS,
  COLLABORATOR_STATUS_LABELS,
  type CollaboratorStatus,
} from '@fsm/domain';
import { StatusBadge } from '@fsm/design-system';
import { useDisplayFormat } from '@/components/display-format';
import { useFeedback } from '@/components/feedback';
import { Field, FormAlert, TextInput } from '@/components/form';
import { primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, getJson, sendJson } from '@/lib/client-api';

const dialogClass =
  'm-auto w-full max-w-lg rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40';

const BADGES: Record<
  CollaboratorStatus,
  { tone: 'success' | 'info' | 'neutral'; icon: ReactNode }
> = {
  active: { tone: 'success', icon: <CheckCircle2 /> },
  invited: { tone: 'info', icon: <Mail /> },
  expired: { tone: 'neutral', icon: <Clock /> },
  revoked: { tone: 'neutral', icon: <Ban /> },
};

/**
 * VIS-020: people outside the organization who reach this one project with their own account.
 * They see its photos and, if allowed, add photos and comment; removal applies at once.
 */
export function CollaboratorsPanel({
  organizationId,
  projectId,
  canInvite,
}: {
  organizationId: string;
  projectId: string;
  canInvite: boolean;
}) {
  const { toast, confirm } = useFeedback();
  const dates = useDisplayFormat();
  const [rows, setRows] = useState<Collaborator[] | null>(null);
  const [inviting, setInviting] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const url = `/api/v1/projects/${projectId}/collaborators`;

  const load = useCallback(
    () =>
      getJson<{ data: Collaborator[] }>(url, organizationId).then((r) =>
        setRows(r.ok ? r.data.data : []),
      ),
    [url, organizationId],
  );
  useEffect(() => {
    let live = true;
    void getJson<{ data: Collaborator[] }>(url, organizationId).then((r) => {
      if (live) setRows(r.ok ? r.data.data : []);
    });
    return () => {
      live = false;
    };
  }, [url, organizationId]);

  async function resend(c: Collaborator) {
    const r = await sendJson<CollaboratorInvitation>(
      `/api/v1/project-collaborators/${c.id}/resend`,
      undefined,
      { organizationId },
    );
    if (r.ok) {
      setLink(r.data.inviteUrl);
      toast(`New invitation sent to ${c.email}.`);
      void load();
    } else toast(r.problem.detail ?? 'Not sent.', 'error');
  }

  async function remove(c: Collaborator) {
    const ok = await confirm({
      title: `Remove ${c.name}?`,
      body: 'They lose access to this project at once. Photos and comments they added stay.',
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!ok) return;
    const r = await sendJson<Collaborator>(
      `/api/v1/project-collaborators/${c.id}/revoke`,
      undefined,
      { organizationId },
    );
    if (r.ok) {
      toast(`${c.name} removed.`);
      void load();
    } else toast(r.problem.detail ?? 'Not removed.', 'error');
  }

  const visible = rows?.filter((r) => r.status !== 'revoked') ?? null;

  return (
    <section
      aria-labelledby="collaborators-heading"
      className="rounded-lg border border-border bg-surface p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="collaborators-heading" className="text-title-sm font-semibold">
          Outside collaborators
        </h2>
        {canInvite ? (
          <button type="button" className={secondaryButton} onClick={() => setInviting(true)}>
            <UserPlus aria-hidden="true" className="size-4" />
            Invite
          </button>
        ) : null}
      </div>
      {link ? (
        <div className="mb-3 grid gap-1 rounded-md border border-border p-3" role="status">
          <p className="text-label">
            The invitation was emailed. You can also send this link yourself; it works once, for
            that email address.
          </p>
          <div className="flex gap-2">
            <input
              readOnly
              aria-label="Invitation link"
              value={link}
              className="min-w-0 flex-1 rounded-md border border-border bg-surface-muted px-2 py-1 text-caption"
            />
            <button
              type="button"
              className={secondaryButton}
              onClick={() => {
                void navigator.clipboard?.writeText(link);
                toast('Link copied.');
              }}
            >
              <Copy aria-hidden="true" className="size-4" />
              Copy
            </button>
          </div>
        </div>
      ) : null}
      {visible === null ? (
        <p className="text-label text-secondary">Loading…</p>
      ) : visible.length === 0 ? (
        <p className="text-body text-secondary">
          Nobody outside your team has access. Invite a subcontractor, adjuster or partner to see
          this project&rsquo;s photos.
        </p>
      ) : (
        <ul className="grid gap-2">
          {visible.map((c) => (
            <li
              key={c.id}
              data-testid="collaborator"
              className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-border p-3"
            >
              <div className="grid gap-0.5">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  {c.name}
                  <StatusBadge tone={BADGES[c.status].tone} icon={BADGES[c.status].icon}>
                    {COLLABORATOR_STATUS_LABELS[c.status]}
                  </StatusBadge>
                </span>
                <span className="text-caption text-secondary">{c.email}</span>
                <span className="text-caption text-secondary">
                  {c.capabilities.length === 0
                    ? 'View photos'
                    : [
                        'View photos',
                        ...c.capabilities.map((k) => COLLABORATOR_CAPABILITY_LABELS[k]),
                      ].join(' · ')}
                  {c.accessExpiresAt ? ` · Access ends ${dates.dateTime(c.accessExpiresAt)}` : ''}
                </span>
                {c.lastAccessAt ? (
                  <span className="text-caption text-secondary">
                    Last opened {dates.dateTime(c.lastAccessAt)}
                  </span>
                ) : null}
              </div>
              {canInvite ? (
                <div className="flex flex-wrap gap-2">
                  {c.status === 'invited' || (c.status === 'expired' && !c.acceptedAt) ? (
                    <button type="button" className={secondaryButton} onClick={() => resend(c)}>
                      <Send aria-hidden="true" className="size-4" />
                      Resend<span className="sr-only"> invitation to {c.name}</span>
                    </button>
                  ) : null}
                  <button type="button" className={secondaryButton} onClick={() => remove(c)}>
                    <UserX aria-hidden="true" className="size-4" />
                    Remove<span className="sr-only"> {c.name}</span>
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {inviting ? (
        <InviteDialog
          organizationId={organizationId}
          url={url}
          onClose={() => setInviting(false)}
          onInvited={(invitation) => {
            setInviting(false);
            setLink(invitation.inviteUrl);
            toast(`Invitation sent to ${invitation.collaborator.email}.`);
            void load();
          }}
        />
      ) : null}
    </section>
  );
}

function InviteDialog({
  organizationId,
  url,
  onClose,
  onInvited,
}: {
  organizationId: string;
  url: string;
  onClose: () => void;
  onInvited: (invitation: CollaboratorInvitation) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const ends = String(data.get('collaborator-ends') ?? '');
    const body = {
      name: String(data.get('collaborator-name') ?? '').trim(),
      email: String(data.get('collaborator-email') ?? '').trim(),
      capabilities: data.getAll('collaborator-capabilities').map(String),
      accessExpiresAt: ends ? new Date(`${ends}T23:59:59`).toISOString() : null,
    };
    setPending(true);
    const r = await sendJson<CollaboratorInvitation>(url, body, { organizationId });
    setPending(false);
    if (r.ok) return onInvited(r.data);
    const fields = fieldErrors(r.problem);
    setErrors({ name: fields.name ?? '', email: fields.email ?? '' });
    setProblem(r.problem.detail ?? 'Not invited.');
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="collaborator-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={dialogClass}
    >
      <form onSubmit={submit} className="grid gap-4">
        <h2 id="collaborator-title" className="text-title-sm font-semibold">
          Invite an outside collaborator
        </h2>
        <p className="text-body text-secondary">
          They sign in with their own account and see only this project&rsquo;s photos. Videos,
          documents, prices and customer details stay with your team.
        </p>
        {problem ? <FormAlert>{problem}</FormAlert> : null}
        <Field id="collaborator-name" label="Name" error={errors.name || undefined}>
          <TextInput
            id="collaborator-name"
            required
            maxLength={120}
            error={errors.name || undefined}
          />
        </Field>
        <Field id="collaborator-email" label="Email" error={errors.email || undefined}>
          <TextInput
            id="collaborator-email"
            type="email"
            required
            error={errors.email || undefined}
          />
        </Field>
        <fieldset className="grid gap-1.5">
          <legend className="mb-1 text-label font-medium">They may also</legend>
          {COLLABORATOR_CAPABILITIES.map((key) => (
            <label key={key} className="flex items-center gap-2 text-body">
              <input
                type="checkbox"
                name="collaborator-capabilities"
                value={key}
                className="size-4"
              />
              {COLLABORATOR_CAPABILITY_LABELS[key]}
            </label>
          ))}
        </fieldset>
        <Field
          id="collaborator-ends"
          label="Access ends (optional)"
          hint="Leave empty to keep access until you remove them."
        >
          <TextInput id="collaborator-ends" type="date" />
        </Field>
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryButton} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={primaryButton} disabled={pending}>
            Send invitation
          </button>
        </div>
      </form>
    </dialog>
  );
}
