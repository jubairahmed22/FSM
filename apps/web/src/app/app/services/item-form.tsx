'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { CatalogItem, ServiceCategory } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { Field, FormAlert, PrimaryButton, Select, TextInput } from '@/components/form';
import { secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';
import { ITEM_TYPE_LABELS } from './labels';

const TYPE_HINTS: Record<CatalogItem['itemType'], string> = {
  service: 'Labour or a service visit; can carry a default duration.',
  material: 'Parts and materials, priced per unit.',
  fee: 'Call-out, disposal or other fixed charges.',
  discount: 'Entered as a positive amount and subtracted from the total.',
};

/** CAT-001..003 create and edit. Prices stay decimal strings end to end (C-11). */
export function ItemForm({
  organizationId,
  categories,
  item,
  currency,
}: {
  organizationId: string;
  categories: ServiceCategory[];
  item?: CatalogItem;
  currency: string;
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const [itemType, setItemType] = useState<CatalogItem['itemType']>(item?.itemType ?? 'service');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const e = (k: string) => errors[k];

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '').trim();
    const duration = text('defaultDurationMinutes');
    const body = {
      itemType,
      name: text('name'),
      description: text('description'),
      categoryId: text('categoryId') || null,
      unit: text('unit') || 'each',
      unitPrice: text('unitPrice'),
      internalCost: text('internalCost') || null,
      taxTreatment: text('taxTreatment'),
      defaultDurationMinutes: itemType === 'service' && duration ? Number(duration) : null,
      ...(item ? { version: item.version } : {}),
    };
    setPending(true);
    setErrors({});
    setAlert(null);
    const result = await sendJson<CatalogItem>(
      item ? `/api/v1/catalog/items/${item.id}` : '/api/v1/catalog/items',
      body,
      { method: item ? 'PATCH' : 'POST', organizationId },
    );
    setPending(false);
    if (result.ok) {
      toast(item ? 'Item saved.' : `Added ${result.data.name}.`);
      router.push('/app/services');
      router.refresh();
      return;
    }
    if (result.status === 422) {
      setErrors(fieldErrors(result.problem));
      setAlert('Some fields need attention.');
    } else {
      setAlert(result.problem.detail ?? 'The item was not saved. Try again.');
    }
  }

  async function toggleArchive() {
    if (!item) return;
    const archiving = item.status === 'active';
    if (
      archiving &&
      !(await confirm({
        title: `Archive ${item.name}?`,
        body: 'It stays on existing quotes, jobs and invoices but is no longer offered for new ones.',
        confirmLabel: 'Archive',
        destructive: true,
      }))
    )
      return;
    const result = await sendJson(
      `/api/v1/catalog/items/${item.id}`,
      { status: archiving ? 'archived' : 'active', version: item.version },
      { method: 'PATCH', organizationId },
    );
    if (!result.ok) return toast(result.problem.detail ?? 'Not changed.', 'error');
    toast(archiving ? 'Item archived.' : 'Item restored.');
    router.refresh();
  }

  const activeCategories = categories.filter(
    (c) => c.status === 'active' || c.id === item?.categoryId,
  );

  return (
    <form onSubmit={onSubmit} className="grid max-w-2xl gap-5">
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-label font-medium">Type</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(Object.keys(ITEM_TYPE_LABELS) as CatalogItem['itemType'][]).map((type) => (
            <label
              key={type}
              className="flex cursor-pointer gap-2 rounded-md border border-border p-3 has-[:checked]:border-brand has-[:checked]:bg-brand-subtle"
            >
              <input
                type="radio"
                name="itemType"
                value={type}
                checked={itemType === type}
                onChange={() => setItemType(type)}
                className="mt-1"
              />
              <span>
                <span className="block font-medium">{ITEM_TYPE_LABELS[type]}</span>
                <span className="block text-caption text-secondary">{TYPE_HINTS[type]}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <Field id="name" label="Name" error={e('name')}>
        <TextInput id="name" required maxLength={200} defaultValue={item?.name} error={e('name')} />
      </Field>
      <Field id="description" label="Description" hint="Shown to customers on quotes and invoices.">
        <textarea
          id="description"
          name="description"
          rows={3}
          maxLength={4000}
          defaultValue={item?.description}
          className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body"
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="categoryId" label="Category" error={e('categoryId')}>
          <Select id="categoryId" defaultValue={item?.categoryId ?? ''} error={e('categoryId')}>
            <option value="">No category</option>
            {activeCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="unit" label="Unit" hint="e.g. each, hour, m" error={e('unit')}>
          <TextInput
            id="unit"
            maxLength={20}
            defaultValue={item?.unit ?? 'each'}
            error={e('unit')}
          />
        </Field>
        <Field
          id="unitPrice"
          label={`${itemType === 'discount' ? 'Discount amount' : 'Unit price'} (${currency})`}
          hint="Up to 6 decimal places, e.g. 0.045 per litre."
          error={e('unitPrice')}
        >
          <TextInput
            id="unitPrice"
            inputMode="decimal"
            required
            defaultValue={item?.unitPrice}
            error={e('unitPrice')}
          />
        </Field>
        <Field
          id="internalCost"
          label={`Internal cost (${currency})`}
          hint="Optional. Never shown to customers."
          error={e('internalCost')}
        >
          <TextInput
            id="internalCost"
            inputMode="decimal"
            defaultValue={item?.internalCost ?? ''}
            error={e('internalCost')}
          />
        </Field>
        <Field id="taxTreatment" label="Tax">
          <Select id="taxTreatment" defaultValue={item?.taxTreatment ?? 'taxable'}>
            <option value="taxable">Taxable</option>
            <option value="exempt">Tax exempt</option>
          </Select>
        </Field>
        {itemType === 'service' ? (
          <Field
            id="defaultDurationMinutes"
            label="Default duration (minutes)"
            error={e('defaultDurationMinutes')}
          >
            <TextInput
              id="defaultDurationMinutes"
              type="number"
              min={1}
              max={10080}
              defaultValue={item?.defaultDurationMinutes ?? ''}
              error={e('defaultDurationMinutes')}
            />
          </Field>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <PrimaryButton pending={pending}>{item ? 'Save item' : 'Add item'}</PrimaryButton>
        <Link href="/app/services" className={secondaryButton}>
          Cancel
        </Link>
        {item ? (
          <button
            type="button"
            onClick={() => void toggleArchive()}
            className={`${secondaryButton} ml-auto ${item.status === 'active' ? 'text-danger' : ''}`}
          >
            {item.status === 'active' ? 'Archive item' : 'Restore item'}
          </button>
        ) : null}
      </div>
    </form>
  );
}
