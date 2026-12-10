'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import type { Customer, Project } from '@fsm/contracts';
import { CustomerPicker, type PickedCustomer } from '@/components/customer-picker';
import { useFeedback } from '@/components/feedback';
import { Field, FormAlert, PrimaryButton, Select, TextInput } from '@/components/form';
import { secondaryButton } from '@/components/ui';
import { fieldErrors, getJson, sendJson } from '@/lib/client-api';

/** A standalone Work Project (C.1): inspections, warranty or site records without a job. */
export function ProjectForm({
  organizationId,
  initialCustomer,
}: {
  organizationId: string;
  initialCustomer: PickedCustomer | null;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [customer, setCustomer] = useState<PickedCustomer | null>(initialCustomer);
  const [loaded, setLoaded] = useState<{ customerId: string; locations: Customer['locations'] }>();
  const locations = loaded && loaded.customerId === customer?.id ? loaded.locations : [];
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!customer) return;
    let stale = false;
    void getJson<Customer>(`/api/v1/customers/${customer.id}`, organizationId).then((r) => {
      if (!stale && r.ok) setLoaded({ customerId: customer.id, locations: r.data.locations });
    });
    return () => {
      stale = true;
    };
  }, [customer, organizationId]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    if (!customer) return setErrors({ customerId: 'Choose a customer' });
    setPending(true);
    setAlert(null);
    const location = String(form.get('serviceLocationId') ?? '');
    const result = await sendJson<Project>(
      '/api/v1/projects',
      {
        name: String(form.get('name') ?? ''),
        description: String(form.get('description') ?? ''),
        customerId: customer.id,
        serviceLocationId: location || null,
      },
      { organizationId },
    );
    setPending(false);
    if (result.ok) {
      toast('Project created.');
      router.push(`/app/projects/${result.data.id}`);
      return;
    }
    setErrors(fieldErrors(result.problem));
    setAlert(result.problem.detail ?? 'The project was not created.');
  }

  return (
    <form onSubmit={submit} noValidate className="grid max-w-xl gap-4">
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <Field id="name" label="Project name" error={errors.name}>
        <TextInput id="name" required maxLength={200} error={errors.name} />
      </Field>
      <Field id="customer" label="Customer" error={errors.customerId}>
        <CustomerPicker
          id="customer"
          organizationId={organizationId}
          value={customer}
          onChange={setCustomer}
          error={errors.customerId}
        />
      </Field>
      <Field
        id="serviceLocationId"
        label="Service location"
        hint="Optional"
        error={errors.serviceLocationId}
      >
        <Select id="serviceLocationId" disabled={!customer} error={errors.serviceLocationId}>
          <option value="">No specific location</option>
          {locations
            .filter((l) => l.status === 'active')
            .map((l) => (
              <option key={l.id} value={l.id}>
                {[l.name, l.line1, l.city].filter(Boolean).join(', ')}
              </option>
            ))}
        </Select>
      </Field>
      <Field id="description" label="Description" hint="Optional" error={errors.description}>
        <textarea
          id="description"
          name="description"
          rows={4}
          maxLength={10000}
          className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body"
        />
      </Field>
      <div className="flex gap-2">
        <PrimaryButton pending={pending}>Create project</PrimaryButton>
        <Link href="/app/projects" className={secondaryButton}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
