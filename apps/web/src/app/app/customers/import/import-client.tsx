'use client';

import { useMemo, useState, type ChangeEvent } from 'react';
import Link from 'next/link';
import { CircleAlert, CircleCheck, CircleX, Download, Upload } from 'lucide-react';
import {
  CUSTOMER_IMPORT_FIELDS,
  CUSTOMER_IMPORT_MAX_ROWS,
  type CustomerImportField,
  type CustomerImportPreviewResult,
  type CustomerImportResult,
  type CustomerImportRow,
} from '@fsm/contracts';
import { csvCell, guessCustomerImportMapping, parseCsv } from '@fsm/domain';
import { StatusBadge } from '@fsm/design-system';
import { sendJson } from '@/lib/client-api';
import { useFeedback } from '@/components/feedback';

const FIELD_LABELS: Record<CustomerImportField, string> = {
  customerType: 'Type (individual or business)',
  firstName: 'First name',
  lastName: 'Last name',
  companyName: 'Company name',
  email: 'Email',
  phone: 'Phone',
  tags: 'Tags (separated by ;)',
  internalNotes: 'Internal notes',
  serviceEmails: 'Service emails (yes or no)',
  locationName: 'Location name',
  line1: 'Address line 1',
  line2: 'Address line 2',
  city: 'City',
  region: 'Region or state',
  postalCode: 'Postal code',
  countryCode: 'Country code (e.g. GB)',
  accessInstructions: 'Access instructions',
};

const TEMPLATE_EXAMPLE: Partial<Record<CustomerImportField, string>> = {
  customerType: 'individual',
  firstName: 'Jo',
  lastName: 'Example',
  email: 'jo@example.com',
  phone: '020 7946 0000',
  tags: 'residential;gutters',
  serviceEmails: 'yes',
  line1: '1 High Street',
  city: 'Leeds',
  postalCode: 'LS1 1AA',
};

const primaryButton =
  'inline-flex h-10 items-center gap-2 rounded-md bg-brand px-4 font-medium text-brand-contrast hover:bg-brand-hover disabled:opacity-50';
const secondaryButton =
  'inline-flex h-10 items-center gap-2 rounded-md border border-border bg-surface px-4 font-medium hover:bg-surface-muted disabled:opacity-50';
const section = 'grid gap-4 rounded-lg border border-border bg-surface p-4';
const control = 'h-10 rounded-md border border-border-strong bg-surface px-2 text-body';

function templateCsv() {
  const header = CUSTOMER_IMPORT_FIELDS.join(',');
  const example = CUSTOMER_IMPORT_FIELDS.map((f) => csvCell(TEMPLATE_EXAMPLE[f] ?? '')).join(',');
  return `${header}\r\n${example}\r\n`;
}

type Parsed = { fileName: string; headers: string[]; rows: string[][] };

export function CustomerImport({ organizationId }: { organizationId: string }) {
  const { toast } = useFeedback();
  const [file, setFile] = useState<Parsed | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<(CustomerImportField | null)[]>([]);
  const [preview, setPreview] = useState<CustomerImportPreviewResult | null>(null);
  const [createAnyway, setCreateAnyway] = useState<Set<number>>(new Set());
  const [result, setResult] = useState<CustomerImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  const templateHref = useMemo(
    () => `data:text/csv;charset=utf-8,${encodeURIComponent(templateCsv())}`,
    [],
  );

  const repeated = useMemo(() => {
    const seen = new Set<string>();
    const dupes = new Set<string>();
    for (const field of mapping) {
      if (!field) continue;
      if (seen.has(field)) dupes.add(field);
      seen.add(field);
    }
    return dupes;
  }, [mapping]);

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    setFile(null);
    setPreview(null);
    setResult(null);
    setFileError(null);
    if (!chosen) return;
    const [headers, ...rows] = parseCsv(await chosen.text());
    if (!headers || rows.length === 0) {
      setFileError('This file has no rows under the heading row.');
      return;
    }
    if (rows.length > CUSTOMER_IMPORT_MAX_ROWS) {
      setFileError(
        `This file has ${rows.length} rows. Import up to ${CUSTOMER_IMPORT_MAX_ROWS} at a time; split larger files.`,
      );
      return;
    }
    setFile({ fileName: chosen.name, headers, rows });
    setMapping(guessCustomerImportMapping(headers) as (CustomerImportField | null)[]);
  }

  function mappedRows(): CustomerImportRow[] {
    return file!.rows.map((cells) => {
      const row: CustomerImportRow = {};
      mapping.forEach((field, i) => {
        if (field) row[field] = cells[i] ?? '';
      });
      return row;
    });
  }

  function changeMapping(index: number, value: string) {
    setMapping((m) => m.map((f, i) => (i === index ? ((value || null) as typeof f) : f)));
    setPreview(null);
    setResult(null);
  }

  async function check() {
    setBusy(true);
    const res = await sendJson<CustomerImportPreviewResult>(
      '/api/v1/customers/import/preview',
      { rows: mappedRows() },
      { organizationId },
    );
    setBusy(false);
    if (!res.ok) {
      toast(res.problem.detail ?? 'Could not check the file.', 'error');
      return;
    }
    setPreview(res.data);
    setCreateAnyway(new Set());
  }

  async function runImport() {
    setBusy(true);
    const res = await sendJson<CustomerImportResult>(
      '/api/v1/customers/import',
      { rows: mappedRows(), createDuplicates: [...createAnyway] },
      { organizationId },
    );
    setBusy(false);
    if (!res.ok) {
      toast(res.problem.detail ?? 'Could not import the file.', 'error');
      return;
    }
    setResult(res.data);
    toast(`Imported ${res.data.created.length} customers.`, 'success');
  }

  const toCreate = preview
    ? preview.counts.ready + preview.rows.filter((r) => createAnyway.has(r.row)).length
    : 0;
  const nothingMapped = mapping.every((f) => !f);

  return (
    <div className="grid max-w-5xl gap-6">
      <section aria-labelledby="file-heading" className={section}>
        <h2 id="file-heading" className="text-title-sm font-semibold">
          1. Choose a CSV file
        </h2>
        <p className="text-body text-secondary">
          Save your spreadsheet as CSV with one customer per row and a heading row. Use our template
          if you are starting from scratch. Up to {CUSTOMER_IMPORT_MAX_ROWS} rows per file.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <label className={`${primaryButton} cursor-pointer`}>
            <Upload aria-hidden="true" className="size-4" />
            Choose file
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={onFile}
              aria-label="CSV file"
            />
          </label>
          <a
            href={templateHref}
            download="customer-import-template.csv"
            className={secondaryButton}
          >
            <Download aria-hidden="true" className="size-4" />
            Download template
          </a>
          {file ? (
            <span className="text-body" data-testid="import-file">
              {file.fileName}: {file.rows.length} {file.rows.length === 1 ? 'row' : 'rows'}
            </span>
          ) : null}
        </div>
        {fileError ? (
          <p role="alert" className="text-label font-medium text-danger">
            {fileError}
          </p>
        ) : null}
      </section>

      {file ? (
        <section aria-labelledby="map-heading" className={section}>
          <h2 id="map-heading" className="text-title-sm font-semibold">
            2. Match your columns
          </h2>
          <p className="text-body text-secondary">
            We matched the columns we recognised. Columns set to “Ignore” are not imported.
          </p>
          <table className="w-full text-left text-body">
            <thead className="text-label text-secondary">
              <tr>
                <th className="py-2 pr-4 font-medium">Your column</th>
                <th className="py-2 pr-4 font-medium">First row</th>
                <th className="py-2 font-medium">Import as</th>
              </tr>
            </thead>
            <tbody>
              {file.headers.map((header, i) => (
                <tr key={`${header}-${i}`} className="border-t border-border">
                  <td className="py-2 pr-4 font-medium">{header || `Column ${i + 1}`}</td>
                  <td className="max-w-64 truncate py-2 pr-4 text-secondary">
                    {file.rows[0]?.[i] ?? ''}
                  </td>
                  <td className="py-2">
                    <select
                      aria-label={`Import ${header || `column ${i + 1}`} as`}
                      value={mapping[i] ?? ''}
                      onChange={(e) => changeMapping(i, e.target.value)}
                      className={control}
                    >
                      <option value="">Ignore</option>
                      {CUSTOMER_IMPORT_FIELDS.map((f) => (
                        <option key={f} value={f}>
                          {FIELD_LABELS[f]}
                        </option>
                      ))}
                    </select>
                    {mapping[i] && repeated.has(mapping[i]!) ? (
                      <p className="mt-1 text-caption font-medium text-danger">
                        Two columns are matched to {FIELD_LABELS[mapping[i]!]}. Pick one.
                      </p>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div>
            <button
              type="button"
              className={primaryButton}
              disabled={busy || repeated.size > 0 || nothingMapped}
              onClick={check}
            >
              Check rows
            </button>
          </div>
        </section>
      ) : null}

      {preview && !result ? (
        <section aria-labelledby="preview-heading" className={section}>
          <h2 id="preview-heading" className="text-title-sm font-semibold">
            3. Review and import
          </h2>
          <p className="text-body" data-testid="import-counts">
            {preview.counts.ready} ready, {preview.counts.duplicate} possible duplicates,{' '}
            {preview.counts.invalid} with problems.
          </p>
          <p className="text-body text-secondary">
            Rows with problems are not imported; fix them in your file and import them later.
            Possible duplicates are skipped unless you tick “Create anyway”.
          </p>
          <div className="max-h-[32rem] overflow-auto">
            <table className="w-full text-left text-body">
              <thead className="sticky top-0 bg-surface text-label text-secondary">
                <tr>
                  <th className="py-2 pr-4 font-medium">Row</th>
                  <th className="py-2 pr-4 font-medium">Customer</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 font-medium">Details</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.row} className="border-t border-border align-top" data-row={r.row}>
                    <td className="py-2 pr-4 tabular-nums">{r.row}</td>
                    <td className="py-2 pr-4">{r.displayName ?? '—'}</td>
                    <td className="py-2 pr-4">
                      {r.status === 'ready' ? (
                        <StatusBadge tone="success" icon={<CircleCheck className="size-3.5" />}>
                          Ready
                        </StatusBadge>
                      ) : r.status === 'duplicate' ? (
                        <StatusBadge tone="warning" icon={<CircleAlert className="size-3.5" />}>
                          Possible duplicate
                        </StatusBadge>
                      ) : (
                        <StatusBadge tone="danger" icon={<CircleX className="size-3.5" />}>
                          Problem
                        </StatusBadge>
                      )}
                    </td>
                    <td className="py-2">
                      {r.errors.length > 0 ? (
                        <ul className="list-disc pl-5">
                          {r.errors.map((e) => (
                            <li key={e.field}>
                              {FIELD_LABELS[e.field as CustomerImportField] ?? e.field}: {e.message}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {r.status === 'duplicate' ? (
                        <div className="grid gap-1">
                          {r.matches.map((m) => (
                            <span key={m.id}>
                              Matches{' '}
                              <Link
                                href={`/app/customers/${m.id}`}
                                className="font-medium text-brand underline"
                                target="_blank"
                              >
                                {m.displayName}
                              </Link>
                            </span>
                          ))}
                          {r.duplicateOfRow ? (
                            <span>Same email or phone as row {r.duplicateOfRow}</span>
                          ) : null}
                          <label className="inline-flex items-center gap-2">
                            <input
                              type="checkbox"
                              className="size-4"
                              checked={createAnyway.has(r.row)}
                              onChange={(e) =>
                                setCreateAnyway((s) => {
                                  const next = new Set(s);
                                  if (e.target.checked) next.add(r.row);
                                  else next.delete(r.row);
                                  return next;
                                })
                              }
                            />
                            Create anyway
                          </label>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <button
              type="button"
              className={primaryButton}
              disabled={busy || toCreate === 0}
              onClick={runImport}
            >
              Import {toCreate} {toCreate === 1 ? 'customer' : 'customers'}
            </button>
          </div>
        </section>
      ) : null}

      {result ? (
        <section aria-labelledby="result-heading" className={section} role="status">
          <h2 id="result-heading" className="text-title-sm font-semibold">
            Import finished
          </h2>
          <p className="text-body" data-testid="import-result">
            {result.created.length} created, {result.skipped.length} skipped as duplicates,{' '}
            {result.failed.length} not imported.
          </p>
          {result.failed.length > 0 ? (
            <p className="text-body text-secondary">
              Rows not imported: {result.failed.map((f) => f.row).join(', ')}.
            </p>
          ) : null}
          <div>
            <Link href="/app/customers" className={primaryButton}>
              View customers
            </Link>
          </div>
        </section>
      ) : null}
    </div>
  );
}
