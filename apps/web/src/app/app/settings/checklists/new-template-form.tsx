'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { ChecklistTemplate } from '@fsm/contracts';
import { Field, FormAlert, PrimaryButton, TextInput } from '@/components/form';
import { fieldErrors, sendJson } from '@/lib/client-api';

export function NewTemplateForm({ organizationId }: { organizationId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | undefined>();

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('template-name') ?? '').trim();
    setPending(true);
    setError(null);
    const result = await sendJson<ChecklistTemplate>(
      '/api/v1/checklist-templates',
      { name, fields: [] },
      { organizationId },
    );
    setPending(false);
    if (result.ok) {
      router.push(`/app/settings/checklists/${result.data.id}`);
      return;
    }
    const errors = fieldErrors(result.problem);
    setNameError(errors.name);
    if (!errors.name) setError(result.problem.detail ?? 'The checklist could not be created.');
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="mb-6 flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="min-w-64 flex-1">
        <Field id="template-name" label="New checklist name" error={nameError}>
          <TextInput id="template-name" required maxLength={120} error={nameError} />
        </Field>
      </div>
      <PrimaryButton pending={pending}>Create checklist</PrimaryButton>
      {error ? <FormAlert>{error}</FormAlert> : null}
    </form>
  );
}
