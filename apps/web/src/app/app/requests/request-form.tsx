'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import type { Customer, Request, ServiceCategory } from '@fsm/contracts';
import { CustomerPicker, type PickedCustomer } from '@/components/customer-picker';
import { useFeedback } from '@/components/feedback';
import { Field, FormAlert, PrimaryButton, Select, TextInput } from '@/components/form';
import { secondaryButton } from '@/components/ui';
import { fieldErrors, getJson, sendJson } from '@/lib/client-api';
import { REQUEST_SOURCE_LABELS, WINDOW_LABELS } from './status';

export interface AssigneeOption {
  id: string;
  name: string;
}

/** REQ-001 create and edit. The customer is fixed once a request exists. */
export function RequestForm({
  organizationId,
  categories,
  assignees,
  request,
  initialCustomer,
}: {
  organizationId: string;
  categories: ServiceCategory[];
  /** Null when the member cannot list the team; the field is then hidden. */
  assignees: AssigneeOption[] | null;
  request?: Request;
  initialCustomer?: PickedCustomer | null;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [customer, setCustomer] = useState<PickedCustomer | null>(
    request ? request.customer : (initialCustomer ?? null),
  );
  const [loaded, setLoaded] = useState<{ customerId: string; locations: Customer['locations'] }>();
  const locations = loaded && loaded.customerId === customer?.id ? loaded.locations : [];
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const e = (k: string) => errors[k];

  useEffect(() => {
    if (!customer) return;
    let cancelled = false;
    void getJson<Customer>(`/api/v1/customers/${customer.id}`, organizationId).then((r) => {
      if (!cancelled && r.ok) {
        setLoaded({
          customerId: customer.id,
          locations: r.data.locations.filter((l) => l.status === 'active'),
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [customer, organizationId]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customer) {
      setErrors({ customerId: 'Choose a customer' });
      setAlert('Some fields need attention.');
      return;
    }
    const data = new FormData(event.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '').trim();
    const body: Record<string, unknown> = {
      title: text('title'),
      description: text('description'),
      // A disabled select (public form requests) is not submitted; keep the stored source.
      ...(data.has('source') ? { source: text('source') } : {}),
      serviceLocationId: text('serviceLocationId') || null,
      serviceCategoryId: text('serviceCategoryId') || null,
      preferredDate: text('preferredDate') || null,
      preferredWindow: text('preferredWindow'),
      followUpOn: text('followUpOn') || null,
      ...(assignees ? { assigneeUserId: text('assigneeUserId') || null } : {}),
      ...(request ? { version: request.version } : { customerId: customer.id }),
    };
    setPending(true);
    setErrors({});
    setAlert(null);
    const result = await sendJson<Request>(
      request ? `/api/v1/requests/${request.id}` : '/api/v1/requests',
      body,
      { method: request ? 'PATCH' : 'POST', organizationId },
    );
    setPending(false);
    if (result.ok) {
      toast(request ? 'Request saved.' : `Created ${result.data.number}.`);
      router.push(`/app/requests/${result.data.id}`);
      router.refresh();
      return;
    }
    if (result.status === 422) {
      setErrors(fieldErrors(result.problem));
      setAlert('Some fields need attention.');
    } else {
      setAlert(result.problem.detail ?? 'The request was not saved. Try again.');
    }
  }

  const activeCategories = categories.filter(
    (c) => c.status === 'active' || c.id === request?.serviceCategory?.id,
  );

  return (
    <form onSubmit={onSubmit} className="grid max-w-2xl gap-5">
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      {request ? (
        <p className="text-body">
          <span className="text-secondary">Customer: </span>
          <Link
            href={`/app/customers/${request.customer.id}`}
            className="font-medium text-brand underline"
          >
            {request.customer.name}
          </Link>
        </p>
      ) : (
        <Field id="customerId" label="Customer" error={e('customerId')}>
          <CustomerPicker
            id="customerId"
            organizationId={organizationId}
            value={customer}
            onChange={setCustomer}
            error={e('customerId')}
          />
        </Field>
      )}
      <Field id="serviceLocationId" label="Service location" error={e('serviceLocationId')}>
        <Select
          id="serviceLocationId"
          defaultValue={request?.serviceLocation?.id ?? ''}
          key={locations.map((l) => l.id).join()}
          disabled={!customer}
          error={e('serviceLocationId')}
        >
          <option value="">{customer ? 'Not decided yet' : 'Choose a customer first'}</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>
              {[l.name, l.line1, l.city].filter(Boolean).join(', ')}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="title" label="What do they need?" error={e('title')}>
        <TextInput
          id="title"
          required
          maxLength={200}
          defaultValue={request?.title}
          error={e('title')}
        />
      </Field>
      <Field id="description" label="Details" hint="Symptoms, access notes, photos to follow…">
        <textarea
          id="description"
          name="description"
          rows={4}
          maxLength={10000}
          defaultValue={request?.description}
          className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body"
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="serviceCategoryId" label="Service category" error={e('serviceCategoryId')}>
          <Select
            id="serviceCategoryId"
            defaultValue={request?.serviceCategory?.id ?? ''}
            error={e('serviceCategoryId')}
          >
            <option value="">Not sure yet</option>
            {activeCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="source" label="Source">
          <Select
            id="source"
            defaultValue={
              request?.source === 'public_form' ? 'website' : (request?.source ?? 'phone')
            }
            disabled={request?.source === 'public_form'}
          >
            {Object.entries(REQUEST_SOURCE_LABELS)
              .filter(([v]) => v !== 'public_form')
              .map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
          </Select>
        </Field>
        <Field id="preferredDate" label="Preferred date" error={e('preferredDate')}>
          <TextInput
            id="preferredDate"
            type="date"
            defaultValue={request?.preferredDate ?? ''}
            error={e('preferredDate')}
          />
        </Field>
        <Field id="preferredWindow" label="Preferred time">
          <Select id="preferredWindow" defaultValue={request?.preferredWindow ?? 'any'}>
            {Object.entries(WINDOW_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="followUpOn" label="Follow up on" error={e('followUpOn')}>
          <TextInput
            id="followUpOn"
            type="date"
            defaultValue={request?.followUpOn ?? ''}
            error={e('followUpOn')}
          />
        </Field>
        {assignees ? (
          <Field id="assigneeUserId" label="Assigned to" error={e('assigneeUserId')}>
            <Select
              id="assigneeUserId"
              defaultValue={request?.assignee?.id ?? ''}
              error={e('assigneeUserId')}
            >
              <option value="">Unassigned</option>
              {assignees.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
      </div>
      <div className="flex gap-3">
        <PrimaryButton pending={pending}>
          {request ? 'Save request' : 'Create request'}
        </PrimaryButton>
        <Link
          href={request ? `/app/requests/${request.id}` : '/app/requests'}
          className={secondaryButton}
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}
