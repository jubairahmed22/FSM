'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Ruler } from 'lucide-react';
import type { Measurement } from '@fsm/contracts';
import {
  MEASUREMENT_DISCLAIMER,
  MEASUREMENT_METHOD_LABELS,
  MEASUREMENT_METHODS,
  MEASUREMENT_UNIT_LABELS,
  MEASUREMENT_UNITS,
  describeMeasurement,
  measurementNeedsDevice,
  type MeasurementMethod,
  type MeasurementUnit,
} from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { Field, FormAlert, PrimaryButton, Select, TextInput } from '@/components/form';
import { secondaryButton } from '@/components/ui';
import { fieldErrors, getJson, sendJson } from '@/lib/client-api';

type Draft = {
  label: string;
  value: string;
  unit: MeasurementUnit;
  method: MeasurementMethod;
  device: string;
  note: string;
  sourceMediaId: string;
};

const EMPTY: Draft = {
  label: '',
  value: '',
  unit: 'm',
  method: 'tape',
  device: '',
  note: '',
  sourceMediaId: '',
};

type XrNavigator = Navigator & {
  xr?: { isSessionSupported(mode: string): Promise<boolean> };
};

/**
 * VIS-028: measurements on a project. A web page cannot reach a phone's LiDAR sensor, so values
 * are measured by hand or in a scanning app and recorded here with their method and device; the
 * exported scan or drawing can be uploaded to the project and linked as the source.
 */
export function MeasurementsPanel({
  organizationId,
  projectId,
  files,
  currentUserId,
  canRecord,
  canManageAll,
}: {
  organizationId: string;
  projectId: string;
  /** Project files a value can be linked to (scan exports, drawings, photos). */
  files: { id: string; name: string }[];
  currentUserId: string;
  /** media.upload on a project that is not archived. */
  canRecord: boolean;
  /** media.manage: may correct or archive anyone's measurements. */
  canManageAll: boolean;
}) {
  const { toast, confirm } = useFeedback();
  const [items, setItems] = useState<Measurement[] | null>(null);
  const [editing, setEditing] = useState<Measurement | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [arSupport, setArSupport] = useState<boolean | null>(null);
  const url = `/api/v1/projects/${projectId}/measurements`;

  useEffect(() => {
    let live = true;
    void getJson<{ data: Measurement[] }>(url, organizationId).then((r) => {
      if (live && r.ok) setItems(r.data.data);
    });
    return () => {
      live = false;
    };
  }, [url, organizationId]);

  // Capability check only: browsers do not expose LiDAR depth, whatever the hardware.
  useEffect(() => {
    let live = true;
    const xr = (navigator as XrNavigator).xr;
    const check = xr
      ? xr.isSessionSupported('immersive-ar').catch(() => false)
      : Promise.resolve(false);
    void check.then((supported) => {
      if (live) setArSupport(supported);
    });
    return () => {
      live = false;
    };
  }, []);

  function open(target: Measurement | 'new') {
    setEditing(target);
    setErrors({});
    setFormError(null);
    setDraft(
      target === 'new'
        ? EMPTY
        : {
            label: target.label,
            value: String(target.value),
            unit: target.unit,
            method: target.method,
            device: target.device ?? '',
            note: target.note ?? '',
            sourceMediaId: target.source?.id ?? '',
          },
    );
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const value = Number(draft.value);
    const body = {
      label: draft.label,
      value: draft.value.trim() === '' || Number.isNaN(value) ? null : value,
      unit: draft.unit,
      method: draft.method,
      device: draft.device,
      note: draft.note,
      sourceMediaId: draft.sourceMediaId || null,
      ...(editing === 'new' ? {} : { version: editing.version }),
    };
    setBusy(true);
    const r =
      editing === 'new'
        ? await sendJson<Measurement>(url, body, { organizationId })
        : await sendJson<Measurement>(`/api/v1/measurements/${editing.id}`, body, {
            method: 'PATCH',
            organizationId,
          });
    setBusy(false);
    if (!r.ok) {
      setErrors(fieldErrors(r.problem));
      setFormError(r.status === 422 ? null : (r.problem.detail ?? 'Could not save.'));
      return;
    }
    setItems((list) =>
      editing === 'new'
        ? [...(list ?? []), r.data]
        : (list ?? []).map((m) => (m.id === r.data.id ? r.data : m)),
    );
    setEditing(null);
    toast(editing === 'new' ? 'Measurement recorded' : 'Measurement updated');
  }

  async function archive(m: Measurement) {
    if (
      !(await confirm({
        title: 'Archive this measurement?',
        body: `“${m.label}” will no longer be listed. It stays in the project history.`,
        confirmLabel: 'Archive',
      }))
    ) {
      return;
    }
    const r = await sendJson<Measurement>(
      `/api/v1/measurements/${m.id}/archive`,
      { archived: true, version: m.version },
      { organizationId },
    );
    if (!r.ok) {
      toast(r.problem.detail ?? 'Could not archive.', 'error');
      return;
    }
    setItems((list) => (list ?? []).filter((x) => x.id !== m.id));
    toast('Measurement archived');
  }

  const canChange = (m: Measurement) =>
    canRecord && (canManageAll || m.createdBy.id === currentUserId);
  const needsDevice = measurementNeedsDevice(draft.method);

  return (
    <section
      aria-labelledby="measurements-heading"
      className="rounded-lg border border-border bg-surface p-4"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="measurements-heading"
          className="flex items-center gap-2 text-title-sm font-semibold"
        >
          <Ruler aria-hidden className="size-5" />
          Measurements
        </h2>
        {canRecord && editing === null ? (
          <button type="button" className={secondaryButton} onClick={() => open('new')}>
            Add measurement
          </button>
        ) : null}
      </div>
      <p className="mb-3 text-caption text-secondary">{MEASUREMENT_DISCLAIMER}</p>
      {canRecord && arSupport !== null ? (
        <p className="mb-3 rounded-md border border-border bg-surface-muted p-3 text-label">
          {arSupport
            ? 'This browser supports AR, but LiDAR and AR measuring are not available in the web app. '
            : 'This browser cannot take LiDAR or AR measurements. '}
          Measure by hand, or measure in a scanning app and record the values here. To keep the
          evidence, upload the scan file (USDZ, OBJ or PLY), the scan app&rsquo;s PDF report or a
          floor plan to this project and link it as the source.
        </p>
      ) : null}

      {editing !== null ? (
        <form
          onSubmit={save}
          noValidate
          className="mb-4 grid gap-3 sm:grid-cols-2"
          aria-label="Measurement"
        >
          {formError ? (
            <div className="sm:col-span-2">
              <FormAlert>{formError}</FormAlert>
            </div>
          ) : null}
          <div className="sm:col-span-2">
            <Field id="measurement-label" label="What was measured" error={errors.label}>
              <TextInput
                id="measurement-label"
                value={draft.label}
                error={errors.label}
                maxLength={120}
                onChange={(e) => setDraft({ ...draft, label: e.target.value })}
              />
            </Field>
          </div>
          <Field id="measurement-value" label="Value" error={errors.value}>
            <TextInput
              id="measurement-value"
              inputMode="decimal"
              value={draft.value}
              error={errors.value}
              onChange={(e) => setDraft({ ...draft, value: e.target.value })}
            />
          </Field>
          <Field id="measurement-unit" label="Unit" error={errors.unit}>
            <Select
              id="measurement-unit"
              value={draft.unit}
              onChange={(e) => setDraft({ ...draft, unit: e.target.value as MeasurementUnit })}
            >
              {MEASUREMENT_UNITS.map((u) => (
                <option key={u} value={u}>
                  {MEASUREMENT_UNIT_LABELS[u]}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="measurement-method" label="How it was measured" error={errors.method}>
            <Select
              id="measurement-method"
              value={draft.method}
              onChange={(e) => setDraft({ ...draft, method: e.target.value as MeasurementMethod })}
            >
              {MEASUREMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {MEASUREMENT_METHOD_LABELS[m]}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id="measurement-device"
            label={needsDevice ? 'Device' : 'Device (optional)'}
            error={errors.device}
            hint={needsDevice ? 'The phone, tablet or meter that took the value.' : undefined}
          >
            <TextInput
              id="measurement-device"
              value={draft.device}
              error={errors.device}
              maxLength={100}
              onChange={(e) => setDraft({ ...draft, device: e.target.value })}
            />
          </Field>
          <Field
            id="measurement-source"
            label="Source file (optional)"
            error={errors.sourceMediaId}
          >
            <Select
              id="measurement-source"
              value={draft.sourceMediaId}
              onChange={(e) => setDraft({ ...draft, sourceMediaId: e.target.value })}
            >
              <option value="">None</option>
              {files.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="measurement-note" label="Note (optional)" error={errors.note}>
            <TextInput
              id="measurement-note"
              value={draft.note}
              error={errors.note}
              maxLength={1000}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
            />
          </Field>
          <div className="flex gap-2 sm:col-span-2">
            <PrimaryButton pending={busy}>Save measurement</PrimaryButton>
            <button type="button" className={secondaryButton} onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {items === null ? (
        <p className="text-body text-secondary">Loading…</p>
      ) : items.length === 0 ? (
        <p className="text-body text-secondary">No measurements yet.</p>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((m) => (
            <li key={m.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="text-body font-medium">{m.label}</p>
                <p className="text-label">{describeMeasurement(m)}</p>
                <p className="text-caption text-secondary">
                  Recorded by {m.createdBy.name}
                  {m.source ? ` · from ${m.source.name}` : ''}
                  {m.note ? ` · ${m.note}` : ''}
                </p>
              </div>
              {canChange(m) ? (
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={secondaryButton}
                    aria-label={`Edit ${m.label}`}
                    onClick={() => open(m)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className={secondaryButton}
                    aria-label={`Archive ${m.label}`}
                    onClick={() => void archive(m)}
                  >
                    Archive
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
