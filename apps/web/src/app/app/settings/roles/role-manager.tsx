'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Lock, Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import type { RoleSummary } from '@fsm/contracts';
import {
  ALL_PERMISSION_KEYS,
  PERMISSIONS,
  PERMISSION_GROUPS,
  type PermissionKey,
} from '@fsm/domain';
import { StatusBadge } from '@fsm/design-system';
import { Field, FormAlert, TextInput } from '@/components/form';
import { useFeedback } from '@/components/feedback';
import { primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';

const dialogClass =
  'm-auto w-full max-w-3xl rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40';

/** Why a role cannot be changed by the person viewing it, or null when they can. */
function lockReason(role: RoleSummary, mine: ReadonlySet<string>, myRoleId: string): string | null {
  if (role.systemKey === 'owner') return 'The Owner role always has every permission.';
  if (role.id === myRoleId)
    return 'This is your own role. Ask another owner or admin to change it.';
  if (role.permissions.some((p) => !mine.has(p))) {
    return 'This role has permissions you do not have, so you cannot change it.';
  }
  return null;
}

/** PRD 5.2: the roles, what each can do, and (with "Manage roles") custom roles and edits. */
export function RoleManager({
  organizationId,
  roles,
  myPermissions,
  myRoleId,
  canManage,
}: {
  organizationId: string;
  roles: RoleSummary[];
  myPermissions: string[];
  myRoleId: string;
  canManage: boolean;
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const [editing, setEditing] = useState<RoleSummary | 'new' | null>(null);
  const mine = new Set(myPermissions);

  async function remove(role: RoleSummary) {
    const ok = await confirm({
      title: `Delete the ${role.name} role?`,
      body: 'Only a role nobody holds can be deleted. This is recorded in the audit log.',
      confirmLabel: 'Delete role',
    });
    if (!ok) return;
    const r = await sendJson<null>(`/api/v1/roles/${role.id}`, undefined, {
      method: 'DELETE',
      organizationId,
    });
    if (r.ok) {
      toast(`${role.name} deleted.`);
      router.refresh();
    } else toast(r.problem.detail ?? 'Not deleted.', 'error');
  }

  return (
    <div className="grid gap-6">
      {canManage ? (
        <div>
          <button type="button" onClick={() => setEditing('new')} className={primaryButton}>
            <Plus aria-hidden="true" className="size-4" />
            New role
          </button>
        </div>
      ) : null}
      <ul className="grid gap-3 md:grid-cols-2">
        {roles.map((role) => {
          const locked = lockReason(role, mine, myRoleId);
          return (
            <li
              key={role.id}
              data-testid="role"
              aria-label={role.name}
              className="grid gap-2 rounded-lg border border-border bg-surface p-4"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-title-sm font-semibold">{role.name}</h2>
                {role.systemKey ? (
                  <StatusBadge tone="neutral" icon={<ShieldCheck className="size-3.5" />}>
                    Built-in
                  </StatusBadge>
                ) : null}
              </div>
              {role.description ? (
                <p className="text-label text-secondary">{role.description}</p>
              ) : null}
              <p className="text-caption text-secondary">
                {role.permissions.length} of {ALL_PERMISSION_KEYS.length} permissions ·{' '}
                {role.memberCount === 1 ? '1 member' : `${role.memberCount} members`}
              </p>
              {canManage ? (
                locked ? (
                  <p className="inline-flex items-center gap-1.5 text-caption text-secondary">
                    <Lock aria-hidden="true" className="size-3.5" />
                    {locked}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setEditing(role)}
                      className={secondaryButton}
                      aria-label={`Edit ${role.name}`}
                    >
                      <Pencil aria-hidden="true" className="size-4" />
                      Edit
                    </button>
                    {!role.systemKey ? (
                      <button
                        type="button"
                        onClick={() => void remove(role)}
                        className={secondaryButton}
                        aria-label={`Delete ${role.name}`}
                      >
                        <Trash2 aria-hidden="true" className="size-4" />
                        Delete
                      </button>
                    ) : null}
                  </div>
                )
              ) : null}
            </li>
          );
        })}
      </ul>
      <PermissionMatrix roles={roles} />
      {editing ? (
        <RoleDialog
          organizationId={organizationId}
          role={editing === 'new' ? null : editing}
          mine={mine}
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            setEditing(null);
            toast(`${name} saved.`);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function PermissionMatrix({ roles }: { roles: RoleSummary[] }) {
  return (
    <section aria-labelledby="matrix-heading" className="grid gap-2">
      <h2 id="matrix-heading" className="text-title-sm font-semibold">
        Permission matrix
      </h2>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[640px] border-collapse text-label">
          <thead className="sticky top-0 bg-surface-subtle">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Permission
              </th>
              {roles.map((r) => (
                <th key={r.id} scope="col" className="px-2 py-2 text-center font-medium">
                  {r.name}
                </th>
              ))}
            </tr>
          </thead>
          {PERMISSION_GROUPS.map((group) => (
            <tbody key={group.label}>
              <tr>
                <th
                  scope="colgroup"
                  colSpan={roles.length + 1}
                  className="bg-surface-subtle px-3 py-1.5 text-left text-caption font-semibold uppercase tracking-wide text-secondary"
                >
                  {group.label}
                </th>
              </tr>
              {group.keys.map((key) => (
                <tr key={key} className="border-t border-border">
                  <th scope="row" className="px-3 py-1.5 text-left font-normal">
                    {PERMISSIONS[key]}
                  </th>
                  {roles.map((r) => (
                    <td key={r.id} className="px-2 py-1.5 text-center">
                      {r.permissions.includes(key) ? (
                        <>
                          <Check aria-hidden="true" className="mx-auto size-4 text-success" />
                          <span className="sr-only">Yes</span>
                        </>
                      ) : (
                        <span className="sr-only">No</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}

function RoleDialog({
  organizationId,
  role,
  mine,
  onClose,
  onSaved,
}: {
  organizationId: string;
  role: RoleSummary | null;
  mine: ReadonlySet<string>;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(role?.permissions ?? []));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const toggle = (key: PermissionKey, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const name = String(data.get('role-name') ?? '').trim();
    const body = {
      name,
      description: String(data.get('role-description') ?? '').trim(),
      permissions: [...selected],
      ...(role ? { version: role.version } : {}),
    };
    setPending(true);
    setErrors({});
    setProblem(null);
    const r = await sendJson<RoleSummary>(
      role ? `/api/v1/roles/${role.id}` : '/api/v1/roles',
      body,
      {
        method: role ? 'PUT' : 'POST',
        organizationId,
      },
    );
    setPending(false);
    if (r.ok) return onSaved(r.data.name);
    if (r.status === 422) setErrors(fieldErrors(r.problem));
    else setProblem(r.problem.detail ?? 'Not saved.');
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="role-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={dialogClass}
    >
      <form onSubmit={submit} className="grid gap-4">
        <h2 id="role-title" className="text-title-sm font-semibold">
          {role ? `Edit ${role.name}` : 'New role'}
        </h2>
        {problem ? <FormAlert>{problem}</FormAlert> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            id="role-name"
            label="Name"
            error={errors.name}
            hint={role?.systemKey ? 'Built-in roles keep their name.' : undefined}
          >
            <TextInput
              id="role-name"
              required
              maxLength={60}
              defaultValue={role?.name ?? ''}
              readOnly={Boolean(role?.systemKey)}
              error={errors.name}
              hint={role?.systemKey ? 'Built-in roles keep their name.' : undefined}
            />
          </Field>
          <Field id="role-description" label="Description (optional)">
            <TextInput
              id="role-description"
              maxLength={300}
              defaultValue={role?.description ?? ''}
            />
          </Field>
        </div>
        <p className="text-caption text-secondary">
          You can only give or take away permissions you have yourself; the others are greyed out.
        </p>
        <div className="grid max-h-[50vh] gap-4 overflow-y-auto pr-1">
          {PERMISSION_GROUPS.map((group) => (
            <fieldset key={group.label} className="grid gap-1.5">
              <legend className="mb-1 text-label font-semibold">{group.label}</legend>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {group.keys.map((key) => (
                  <label
                    key={key}
                    className={`flex items-start gap-2 text-body ${mine.has(key) ? '' : 'text-secondary'}`}
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(key)}
                      disabled={!mine.has(key)}
                      onChange={(e) => toggle(key, e.target.checked)}
                      className="mt-1 size-4 shrink-0"
                    />
                    {PERMISSIONS[key]}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
        {errors.permissions ? (
          <p className="text-caption font-medium text-danger">{errors.permissions}</p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryButton} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={primaryButton} disabled={pending}>
            {role ? 'Save' : 'Create role'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
