'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Member } from '@fsm/contracts';
import { type BusinessDay } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { primaryButton, secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

const inputClass = 'h-10 rounded-md border border-border-strong bg-surface px-3 text-body';
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/**
 * TEAM-001/002: job title, skills and working hours. Working hours default to the
 * organization's business hours; a personal week overrides them for scheduling.
 */
export function ProfileButton({
  organizationId,
  member,
  businessHours,
  branches,
}: {
  organizationId: string;
  member: Member;
  businessHours: BusinessDay[];
  branches: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={secondaryButton}>
        Profile<span className="sr-only"> of {member.user.name}</span>
      </button>
      {open ? (
        <ProfileDialog
          organizationId={organizationId}
          member={member}
          businessHours={businessHours}
          branches={branches}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function ProfileDialog({
  organizationId,
  member,
  businessHours,
  branches,
  onClose,
}: {
  organizationId: string;
  member: Member;
  businessHours: BusinessDay[];
  branches: { id: string; name: string }[];
  onClose: () => void;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const [custom, setCustom] = useState(member.workingHours !== null);
  const [week, setWeek] = useState<BusinessDay[]>(
    (member.workingHours as BusinessDay[] | null) ?? businessHours,
  );
  // ORG-005: null means every branch.
  const initialScope = member.branchScope?.map((b) => b.id) ?? null;
  const [scope, setScope] = useState<string[] | null>(initialScope);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const skills = String(data.get('skills') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (scope !== null && scope.length === 0) {
      setError('Choose at least one branch, or every branch.');
      return;
    }
    const scopeChanged =
      JSON.stringify(scope && [...scope].sort()) !==
      JSON.stringify(initialScope && [...initialScope].sort());
    setPending(true);
    const result = await sendJson<Member>(
      `/api/v1/members/${member.id}/profile`,
      {
        version: member.version,
        jobTitle: String(data.get('jobTitle') ?? '').trim(),
        skills,
        workingHours: custom ? week : null,
        ...(scopeChanged ? { branchScope: scope } : {}),
      },
      { method: 'PATCH', organizationId },
    );
    setPending(false);
    if (!result.ok) {
      setError(result.problem.errors?.[0]?.message ?? result.problem.detail ?? 'Not saved.');
      return;
    }
    toast(`${member.user.name}'s profile saved.`);
    onClose();
    router.refresh();
  }

  const update = (index: number, patch: Partial<BusinessDay>) =>
    setWeek((w) => w.map((d, i) => (i === index ? { ...d, ...patch } : d)));

  return (
    <dialog
      ref={ref}
      aria-labelledby="profile-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-full max-w-xl rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="grid gap-4">
        <h2 id="profile-title" className="text-title-sm font-semibold">
          {member.user.name}
        </h2>
        <label className="grid gap-1 text-label font-medium">
          Job title
          <input
            name="jobTitle"
            maxLength={80}
            defaultValue={member.jobTitle}
            className={inputClass}
          />
        </label>
        <label className="grid gap-1 text-label font-medium">
          Skills
          <input
            name="skills"
            defaultValue={member.skills.join(', ')}
            aria-describedby="skills-hint"
            className={inputClass}
          />
          <span id="skills-hint" className="text-caption font-normal text-secondary">
            Separate skills with commas, e.g. Gas safe, Electrical.
          </span>
        </label>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-label font-medium">Working hours</legend>
          <label className="flex items-center gap-2 text-body">
            <input
              type="radio"
              name="hoursMode"
              checked={!custom}
              onChange={() => setCustom(false)}
              className="size-4"
            />
            Same as business hours
          </label>
          <label className="flex items-center gap-2 text-body">
            <input
              type="radio"
              name="hoursMode"
              checked={custom}
              onChange={() => setCustom(true)}
              className="size-4"
            />
            Personal hours
          </label>
          {custom ? (
            <table className="text-body">
              <caption className="sr-only">Personal working hours</caption>
              <thead className="text-label text-secondary">
                <tr>
                  <th scope="col" className="py-1 text-left font-medium">
                    Day
                  </th>
                  <th scope="col" className="py-1 text-left font-medium">
                    Works
                  </th>
                  <th scope="col" className="py-1 text-left font-medium">
                    Start
                  </th>
                  <th scope="col" className="py-1 text-left font-medium">
                    End
                  </th>
                </tr>
              </thead>
              <tbody>
                {week.map((d, i) => (
                  <tr key={d.day}>
                    <th scope="row" className="py-1 pr-2 text-left font-normal">
                      {DAY_NAMES[i]}
                    </th>
                    <td className="py-1 pr-2">
                      <input
                        type="checkbox"
                        aria-label={`Works on ${DAY_NAMES[i]}`}
                        checked={d.open}
                        onChange={(e) => update(i, { open: e.target.checked })}
                        className="size-4"
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <input
                        type="time"
                        aria-label={`${DAY_NAMES[i]} start`}
                        value={d.start}
                        disabled={!d.open}
                        onChange={(e) => update(i, { start: e.target.value })}
                        className={inputClass}
                      />
                    </td>
                    <td className="py-1">
                      <input
                        type="time"
                        aria-label={`${DAY_NAMES[i]} end`}
                        value={d.end}
                        disabled={!d.open}
                        onChange={(e) => update(i, { end: e.target.value })}
                        className={inputClass}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </fieldset>
        {branches.length > 1 ? (
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-label font-medium">Branches</legend>
            <label className="flex items-center gap-2 text-body">
              <input
                type="radio"
                name="branchMode"
                checked={scope === null}
                onChange={() => setScope(null)}
                className="size-4"
              />
              Every branch
            </label>
            <label className="flex items-center gap-2 text-body">
              <input
                type="radio"
                name="branchMode"
                checked={scope !== null}
                onChange={() => setScope(initialScope ?? [])}
                className="size-4"
              />
              Only some branches
            </label>
            {scope !== null ? (
              <div className="ml-6 grid gap-1">
                {branches.map((b) => (
                  <label key={b.id} className="flex items-center gap-2 text-body">
                    <input
                      type="checkbox"
                      checked={scope.includes(b.id)}
                      onChange={(e) =>
                        setScope((s) =>
                          e.target.checked
                            ? [...(s ?? []), b.id]
                            : (s ?? []).filter((id) => id !== b.id),
                        )
                      }
                      className="size-4"
                    />
                    {b.name}
                  </label>
                ))}
                <span className="text-caption text-secondary">
                  They will see only the customers, requests, quotes, jobs and invoices of these
                  branches.
                </span>
              </div>
            ) : null}
          </fieldset>
        ) : null}
        {error ? (
          <p role="alert" className="text-label font-medium text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primaryButton}>
            Save profile
          </button>
        </div>
      </form>
    </dialog>
  );
}
