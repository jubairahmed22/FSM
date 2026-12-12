'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FolderKanban } from 'lucide-react';
import type { ProjectGroup } from '@fsm/contracts';
import { EmptyState } from '@fsm/design-system';
import { useFeedback } from '@/components/feedback';
import { Field, FormAlert, PrimaryButton, TextInput } from '@/components/form';
import { secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function GroupsManager({
  organizationId,
  groups,
  archived,
  canManage,
}: {
  organizationId: string;
  groups: ProjectGroup[];
  archived: boolean;
  canManage: boolean;
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    setPending(true);
    const r = await sendJson<ProjectGroup>(
      '/api/v1/project-groups',
      { name: data.get('name'), description: data.get('description') },
      { organizationId },
    );
    setPending(false);
    if (r.ok) {
      form.reset();
      setErrors({});
      setAlert(null);
      toast(`Group “${r.data.name}” created.`);
      router.refresh();
    } else {
      setErrors(fieldErrors(r.problem));
      setAlert(r.status === 422 ? null : (r.problem.detail ?? 'The group was not created.'));
    }
  }

  async function rename(e: FormEvent<HTMLFormElement>, group: ProjectGroup) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const r = await sendJson<ProjectGroup>(
      `/api/v1/project-groups/${group.id}`,
      { name: data.get('name'), description: data.get('description'), version: group.version },
      { organizationId, method: 'PATCH' },
    );
    if (r.ok) {
      setEditing(null);
      toast('Group saved.');
      router.refresh();
    } else toast(r.problem.detail ?? r.problem.errors?.[0]?.message ?? 'Not saved.', 'error');
  }

  async function setArchived(group: ProjectGroup, archive: boolean) {
    if (
      archive &&
      !(await confirm({
        title: `Archive “${group.name}”?`,
        body: 'Its projects stay as they are. The group is hidden from projects until restored.',
        confirmLabel: 'Archive group',
      }))
    ) {
      return;
    }
    const r = await sendJson<ProjectGroup>(
      `/api/v1/project-groups/${group.id}/${archive ? 'archive' : 'restore'}`,
      { version: group.version },
      { organizationId },
    );
    if (r.ok) {
      toast(archive ? 'Group archived.' : 'Group restored.');
      router.refresh();
    } else toast(r.problem.detail ?? 'Not changed.', 'error');
  }

  return (
    <div className="grid gap-6">
      {canManage && !archived ? (
        <form
          onSubmit={create}
          aria-label="New project group"
          className="grid gap-3 rounded-lg border border-border bg-surface p-4 sm:grid-cols-[1fr_2fr_auto] sm:items-end"
        >
          {alert ? (
            <div className="sm:col-span-3">
              <FormAlert>{alert}</FormAlert>
            </div>
          ) : null}
          <Field id="group-name" label="Group name" error={errors.name}>
            <TextInput id="group-name" name="name" required maxLength={100} />
          </Field>
          <Field id="group-description" label="Description (optional)" error={errors.description}>
            <TextInput id="group-description" name="description" maxLength={2000} />
          </Field>
          <PrimaryButton pending={pending}>Create group</PrimaryButton>
        </form>
      ) : null}
      {groups.length === 0 ? (
        <EmptyState icon={<FolderKanban className="size-8" />} title="No groups">
          {archived
            ? 'Archived groups appear here.'
            : 'Create a group, then add projects to it from each project page.'}
        </EmptyState>
      ) : (
        <ul className="grid gap-3">
          {groups.map((g) => (
            <li
              key={g.id}
              data-testid="project-group"
              className="rounded-lg border border-border bg-surface p-4"
            >
              {editing === g.id ? (
                <form
                  onSubmit={(e) => void rename(e, g)}
                  aria-label={`Edit ${g.name}`}
                  className="grid gap-3 sm:grid-cols-[1fr_2fr_auto_auto] sm:items-end"
                >
                  <Field id={`name-${g.id}`} label="Group name">
                    <TextInput
                      id={`name-${g.id}`}
                      name="name"
                      defaultValue={g.name}
                      required
                      maxLength={100}
                    />
                  </Field>
                  <Field id={`description-${g.id}`} label="Description">
                    <TextInput
                      id={`description-${g.id}`}
                      name="description"
                      defaultValue={g.description}
                      maxLength={2000}
                    />
                  </Field>
                  <PrimaryButton>Save</PrimaryButton>
                  <button
                    type="button"
                    className={secondaryButton}
                    onClick={() => setEditing(null)}
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="grid gap-1">
                    <Link
                      href={`/app/projects?groupId=${g.id}${archived ? '&state=all' : ''}`}
                      className="font-medium text-brand underline"
                    >
                      {g.name}
                    </Link>
                    {g.description ? (
                      <p className="text-label text-secondary">{g.description}</p>
                    ) : null}
                    <p className="text-caption text-secondary">
                      {count(g.projectCount, 'project', 'projects')}
                      {g.archivedProjectCount > 0
                        ? ` · ${count(g.archivedProjectCount, 'archived project', 'archived projects')}`
                        : ''}
                    </p>
                  </div>
                  {canManage ? (
                    <div className="flex gap-2">
                      {archived ? (
                        <button
                          type="button"
                          className={secondaryButton}
                          onClick={() => void setArchived(g, false)}
                        >
                          Restore
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            className={secondaryButton}
                            onClick={() => setEditing(g.id)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className={secondaryButton}
                            onClick={() => void setArchived(g, true)}
                          >
                            Archive
                          </button>
                        </>
                      )}
                    </div>
                  ) : null}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
