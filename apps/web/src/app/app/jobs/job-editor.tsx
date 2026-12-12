'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import type { CatalogItem, Customer, CustomField, Job } from '@fsm/contracts';
import { CustomFieldInputs, readCustomFields } from '@/components/custom-fields';
import { CustomerPicker, type PickedCustomer } from '@/components/customer-picker';
import { useFeedback } from '@/components/feedback';
import { Field, FormAlert, PrimaryButton, Select, TextInput } from '@/components/form';
import {
  LineItemsEditor,
  toDraftLines,
  toLineInputs,
  type DraftLine,
} from '@/components/line-items-editor';
import { secondaryButton } from '@/components/ui';
import { fieldErrors, getJson, sendJson } from '@/lib/client-api';
import { PRIORITY_LABELS } from './status';

export interface JobRequestContext {
  id: string;
  number: string;
  title: string;
  description: string;
  customer: PickedCustomer;
  serviceLocationId: string | null;
}

const textareaClass = 'rounded-md border border-border-strong bg-surface px-3 py-2 text-body';

/** JOB-001/002: create a job directly or from a request, or edit an open job. */
export function JobEditor({
  organizationId,
  locale,
  currency,
  defaultTaxRate,
  catalog,
  job,
  initialCustomer,
  request,
  customFields = [],
}: {
  organizationId: string;
  locale: string;
  currency: string;
  defaultTaxRate: string;
  catalog: CatalogItem[];
  job?: Job;
  initialCustomer?: PickedCustomer | null;
  request?: JobRequestContext | null;
  /** CRM-006: the organization's active job fields. */
  customFields?: CustomField[];
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [customer, setCustomer] = useState<PickedCustomer | null>(
    job?.customer ?? request?.customer ?? initialCustomer ?? null,
  );
  const [loaded, setLoaded] = useState<{ customerId: string; locations: Customer['locations'] }>();
  const locations = loaded && loaded.customerId === customer?.id ? loaded.locations : [];
  const [lines, setLines] = useState<DraftLine[]>(() => toDraftLines(job?.lines));
  const [taxRate, setTaxRate] = useState(job?.taxRate ?? defaultTaxRate);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const e = (k: string) => errors[k];
  const fixedCustomer = Boolean(job || request);

  useEffect(() => {
    if (!customer) return;
    let cancelled = false;
    void getJson<Customer>(`/api/v1/customers/${customer.id}`, organizationId).then((r) => {
      if (!cancelled && r.ok) {
        setLoaded({
          customerId: customer.id,
          locations: r.data.locations.filter(
            (l) => l.status === 'active' || l.id === job?.serviceLocation.id,
          ),
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [customer, organizationId, job?.serviceLocation.id]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customer) {
      setErrors({ customerId: 'Choose a customer' });
      setAlert('Some fields need attention.');
      return;
    }
    const data = new FormData(event.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '').trim();
    const hours = text('expectedHours');
    const body: Record<string, unknown> = {
      serviceLocationId: text('serviceLocationId'),
      title: text('title'),
      description: text('description'),
      priority: text('priority'),
      expectedDurationMinutes: hours ? Math.round(Number(hours) * 60) : null,
      instructions: text('instructions'),
      instructionsShareable: data.get('instructionsShareable') === 'on',
      signatureRequired: data.get('signatureRequired') === 'on',
      requiredSkills: text('requiredSkills')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
      terms: text('terms'),
      taxRate: taxRate.trim(),
      lines: toLineInputs(lines),
      customFields: readCustomFields(data, customFields, job?.customFields),
      ...(job
        ? { version: job.version }
        : {
            customerId: customer.id,
            requestId: request?.id ?? null,
            draft: data.get('draft') === 'on',
          }),
    };
    if (hours && !(Number(hours) > 0)) {
      setErrors({ expectedDurationMinutes: 'Enter a number of hours above zero' });
      setAlert('Some fields need attention.');
      return;
    }
    setPending(true);
    setErrors({});
    setAlert(null);
    const result = await sendJson<Job>(job ? `/api/v1/jobs/${job.id}` : '/api/v1/jobs', body, {
      method: job ? 'PATCH' : 'POST',
      organizationId,
    });
    setPending(false);
    if (result.ok) {
      toast(job ? 'Job saved.' : `Created ${result.data.number}.`);
      router.push(`/app/jobs/${result.data.id}`);
      router.refresh();
      return;
    }
    if (result.status === 422) {
      setErrors(fieldErrors(result.problem));
      setAlert(
        result.problem.errors?.find((x) => x.path === 'body.lines')?.message ??
          'Some fields need attention.',
      );
    } else {
      setAlert(result.problem.detail ?? 'The job was not saved. Try again.');
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-6">
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <section aria-labelledby="job-for" className="grid max-w-2xl gap-5">
        <h2 id="job-for" className="sr-only">
          Customer and details
        </h2>
        {request ? (
          <p className="text-body">
            <span className="text-secondary">From request </span>
            <Link href={`/app/requests/${request.id}`} className="font-medium text-brand underline">
              {request.number} · {request.title}
            </Link>
          </p>
        ) : null}
        {fixedCustomer ? (
          <p className="text-body">
            <span className="text-secondary">Customer: </span>
            <Link
              href={`/app/customers/${customer!.id}`}
              className="font-medium text-brand underline"
            >
              {customer!.name}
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
            required
            defaultValue={job?.serviceLocation.id ?? request?.serviceLocationId ?? ''}
            key={locations.map((l) => l.id).join()}
            disabled={!customer}
            error={e('serviceLocationId')}
          >
            <option value="" disabled>
              {customer ? 'Choose a location' : 'Choose a customer first'}
            </option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {[l.name, l.line1, l.city].filter(Boolean).join(', ')}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="title" label="Title" error={e('title')}>
          <TextInput
            id="title"
            required
            maxLength={200}
            defaultValue={job?.title ?? request?.title}
            error={e('title')}
          />
        </Field>
        <Field
          id="description"
          label="Description of the work"
          hint="Customer-facing scope of work"
          error={e('description')}
        >
          <textarea
            id="description"
            name="description"
            rows={3}
            maxLength={10000}
            defaultValue={job?.description ?? request?.description}
            className={textareaClass}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id="priority" label="Priority" error={e('priority')}>
            <Select id="priority" defaultValue={job?.priority ?? 'normal'}>
              {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id="expectedHours"
            label="Expected duration (hours)"
            error={e('expectedDurationMinutes')}
          >
            <TextInput
              id="expectedHours"
              inputMode="decimal"
              defaultValue={
                job?.expectedDurationMinutes ? String(job.expectedDurationMinutes / 60) : ''
              }
              error={e('expectedDurationMinutes')}
            />
          </Field>
          <Field id="taxRate" label="Tax rate (%)" error={e('taxRate')}>
            <TextInput
              id="taxRate"
              inputMode="decimal"
              value={taxRate}
              onChange={(ev) => setTaxRate(ev.target.value)}
              error={e('taxRate')}
            />
          </Field>
        </div>
        <Field
          id="requiredSkills"
          label="Required skills"
          hint="Comma-separated, e.g. Gas safe, Boilers. Technician suggestions match these."
          error={e('requiredSkills')}
        >
          <TextInput
            id="requiredSkills"
            name="requiredSkills"
            defaultValue={job?.requiredSkills.join(', ')}
          />
        </Field>
        <Field
          id="instructions"
          label="Instructions for the team"
          hint="Internal unless you share them with the customer"
          error={e('instructions')}
        >
          <textarea
            id="instructions"
            name="instructions"
            rows={3}
            maxLength={10000}
            defaultValue={job?.instructions}
            className={textareaClass}
          />
        </Field>
        <label className="flex items-center gap-2 text-body">
          <input
            type="checkbox"
            name="instructionsShareable"
            defaultChecked={job?.instructionsShareable}
            className="size-4"
          />
          Customer can see these instructions
        </label>
        <label className="flex items-center gap-2 text-body">
          <input
            type="checkbox"
            name="signatureRequired"
            defaultChecked={job?.signatureRequired}
            className="size-4"
          />
          A signature is needed before the job can be completed
        </label>
        <CustomFieldInputs fields={customFields} values={job?.customFields} errors={errors} />
      </section>

      <section aria-labelledby="lines-heading" className="grid gap-3">
        <h2 id="lines-heading" className="text-title-sm font-semibold">
          Line items
        </h2>
        <LineItemsEditor
          lines={lines}
          setLines={setLines}
          catalog={catalog}
          currency={job?.currency ?? currency}
          locale={locale}
          taxRate={taxRate}
          errors={errors}
          noun="job"
          testId="job"
        />
      </section>

      <section aria-labelledby="terms-heading" className="grid max-w-2xl gap-5">
        <h2 id="terms-heading" className="text-title-sm font-semibold">
          Terms
        </h2>
        <Field id="terms" label="Terms">
          <textarea
            id="terms"
            name="terms"
            rows={3}
            maxLength={10000}
            defaultValue={job?.terms}
            className={textareaClass}
          />
        </Field>
        {job ? null : (
          <label className="flex items-center gap-2 text-body">
            <input type="checkbox" name="draft" className="size-4" />
            Save as a draft (not ready to schedule yet)
          </label>
        )}
      </section>
      <div className="flex gap-3">
        <PrimaryButton pending={pending}>{job ? 'Save job' : 'Create job'}</PrimaryButton>
        <Link href={job ? `/app/jobs/${job.id}` : '/app/jobs'} className={secondaryButton}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
