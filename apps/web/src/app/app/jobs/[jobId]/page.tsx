import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Camera, Pencil } from 'lucide-react';
import { CustomFieldList } from '@/components/custom-fields';
import type {
  Asset,
  CustomField,
  Assignee,
  ChangeOrder,
  ChecklistRun,
  ChecklistTemplateSummary,
  CompletionStatus,
  Job,
  JobCustomStatus,
  ReviewRequestStatus,
  Signature,
} from '@fsm/contracts';
import { isJobEditable } from '@fsm/domain';
import { PageHeader } from '@fsm/design-system';
import { formatMoney, secondaryButton } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { ITEM_TYPE_LABELS } from '../../services/labels';
import { JobStatusBadge, PRIORITY_LABELS } from '../status';
import { JobActions } from './job-actions';
import { CustomStatusPicker } from './custom-status';
import { LinkedInvoices } from '../../invoices/linked-invoices';
import { CreateInvoiceAction } from './create-invoice-action';
import { RequirementsPanel } from './requirements-panel';
import { VisitsPanel } from './visits-panel';
import { EquipmentPanel } from './equipment-panel';
import { ChangeOrdersPanel } from './change-orders-panel';
import { ReviewRequestPanel } from './review-request-panel';
import { quoteEditorOptions } from '../../quotes/data';
import { formatterFor } from '@/lib/format';

export const metadata: Metadata = { title: 'Job' };

export default async function JobPage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  const me = await requireMe(`/app/jobs/${jobId}`);
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  const canAssign = permissions.includes('job.assign');
  const canUpdate = permissions.includes('job.update');
  const [{ body: j }, assignees, runs, signatures, completion, templates, customStatuses] =
    await Promise.all([
      apiGet<Job>(`/jobs/${jobId}`, organization.id),
      canAssign
        ? apiGet<{ data: Assignee[] }>('/assignees', organization.id)
        : Promise.resolve({ body: null }),
      apiGet<{ data: ChecklistRun[] }>(`/jobs/${jobId}/checklists`, organization.id),
      apiGet<{ data: Signature[] }>(`/jobs/${jobId}/signatures`, organization.id),
      apiGet<CompletionStatus>(`/jobs/${jobId}/completion`, organization.id),
      canUpdate
        ? apiGet<{ data: ChecklistTemplateSummary[] }>(
            '/checklist-templates?published=true',
            organization.id,
          )
        : Promise.resolve({ body: null }),
      apiGet<{ data: JobCustomStatus[] }>('/job-statuses', organization.id),
    ]);
  if (!j) notFound();
  const open = isJobEditable(j.status);
  // JOB-008: equipment needs customer access; the picker needs the location's active items.
  const equipment = permissions.includes('customer.read')
    ? await (async () => {
        const [linked, available] = await Promise.all([
          apiGet<{ data: Asset[] }>(`/assets?jobId=${j.id}&status=all`, organization.id),
          canUpdate && open
            ? apiGet<{ data: Asset[] }>(
                `/assets?serviceLocationId=${j.serviceLocation.id}`,
                organization.id,
              )
            : Promise.resolve({ body: null }),
        ]);
        return { linked: linked.body?.data ?? [], available: available.body?.data ?? null };
      })()
    : null;
  // JOB-007: extra work priced on its own and added once approved.
  const [changeOrders, coOptions] = await Promise.all([
    apiGet<{ data: ChangeOrder[] }>(`/jobs/${j.id}/change-orders`, organization.id),
    canUpdate && open
      ? quoteEditorOptions(organization.id, permissions)
      : Promise.resolve({ catalog: [] }),
  ]);
  const changeOrderList = changeOrders.body?.data ?? [];
  // VIS-030: a review request once the job is completed.
  const review =
    j.status === 'completed'
      ? (await apiGet<ReviewRequestStatus>(`/jobs/${j.id}/review-request`, organization.id)).body
      : null;
  const money = (amount: string, unitPrice = false) =>
    formatMoney(amount, j.currency, organization.locale, { unitPrice });
  const fmt = (iso: string) => formatterFor(organization).dateTime(iso);
  const customFields =
    Object.keys(j.customFields).length > 0
      ? ((
          await apiGet<{ data: CustomField[] }>(
            '/custom-fields?entity=job&status=all',
            organization.id,
          )
        ).body?.data ?? [])
      : [];
  const showCost = j.lines.some((l) => l.unitCost);
  const duration = j.expectedDurationMinutes
    ? `${Math.floor(j.expectedDurationMinutes / 60)} h${
        j.expectedDurationMinutes % 60 ? ` ${j.expectedDurationMinutes % 60} min` : ''
      }`
    : null;

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href="/app/jobs" className="text-brand underline">
          Jobs
        </Link>
      </nav>
      <PageHeader
        title={`${j.number} · ${j.title}`}
        actions={
          canUpdate ? (
            <div className="flex flex-wrap justify-end gap-2">
              {open ? (
                <Link href={`/app/jobs/${j.id}/edit`} className={secondaryButton}>
                  <Pencil aria-hidden="true" className="size-4" />
                  Edit
                </Link>
              ) : null}
              <JobActions organizationId={organization.id} job={j} />
            </div>
          ) : null
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <span data-testid="job-status">
          <JobStatusBadge status={j.status} />
        </span>
        <CustomStatusPicker
          organizationId={organization.id}
          job={j}
          statuses={customStatuses.body?.data ?? []}
          canUpdate={canUpdate}
        />
        <span className="text-label text-secondary">since {fmt(j.statusChangedAt)}</span>
      </div>
      {j.statusReason ? (
        <p
          data-testid="job-status-reason"
          className="mb-6 rounded-md border border-border bg-surface-muted p-3 text-body"
        >
          <span className="font-medium">
            {j.status === 'cancelled'
              ? 'Cancelled'
              : j.status === 'completed'
                ? 'Completed with override'
                : 'On hold'}
            :
          </span>{' '}
          {j.statusReason}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="grid content-start gap-6">
          <VisitsPanel
            organizationId={organization.id}
            organizationTimezone={organization.timezone}
            job={j}
            canSchedule={permissions.includes('schedule.manage')}
            canOverride={permissions.includes('schedule.override_conflict')}
            canAssign={canAssign}
            canEditTime={permissions.includes('job.update')}
            assignees={assignees.body?.data ?? []}
          />
          <RequirementsPanel
            organizationId={organization.id}
            job={j}
            runs={runs.body?.data ?? []}
            templates={templates.body?.data ?? []}
            signatures={signatures.body?.data ?? []}
            completion={completion.body ?? { blockers: [], canComplete: false, canOverride: false }}
            canManage={canUpdate}
            canException={permissions.includes('job.complete_override')}
          />
          {permissions.includes('invoice.read') ? (
            <section aria-labelledby="invoices-heading" className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="invoices-heading" className="text-title-sm font-semibold">
                  Invoices
                </h2>
                {permissions.includes('invoice.create') &&
                j.status !== 'draft' &&
                j.status !== 'cancelled' ? (
                  <CreateInvoiceAction
                    organizationId={organization.id}
                    jobId={j.id}
                    visits={j.visits
                      .map((v, i) => ({ v, label: `Visit ${i + 1}` }))
                      .filter(({ v }) => v.status !== 'cancelled')
                      .map(({ v, label }) => ({
                        id: v.id,
                        label: v.startAt ? `${label} · ${fmt(v.startAt)}` : label,
                      }))}
                  />
                ) : null}
              </div>
              <LinkedInvoices
                organizationId={organization.id}
                locale={organization.locale}
                filter={{ jobId: j.id }}
                emptyText="Bill the whole job or one visit with Create invoice."
              />
            </section>
          ) : null}
          {equipment ? (
            <EquipmentPanel
              organizationId={organization.id}
              jobId={j.id}
              customerId={j.customer.id}
              linked={equipment.linked}
              available={equipment.available}
              canEdit={canUpdate && open}
            />
          ) : null}
          {review ? (
            <ReviewRequestPanel
              organizationId={organization.id}
              jobId={j.id}
              status={review}
              requestedAtLabel={review.request ? fmt(review.request.requestedAt) : null}
              scheduledForLabel={review.scheduledFor ? fmt(review.scheduledFor) : null}
              canSend={canUpdate}
              canManageSettings={permissions.includes('organization.settings.manage')}
            />
          ) : null}
          {j.description ? (
            <section
              aria-labelledby="scope-heading"
              className="rounded-lg border border-border bg-surface p-4"
            >
              <h2 id="scope-heading" className="mb-2 text-title-sm font-semibold">
                Scope of work
              </h2>
              <p className="whitespace-pre-line text-body">{j.description}</p>
            </section>
          ) : null}
          {j.instructions ? (
            <section
              aria-labelledby="instructions-heading"
              className="rounded-lg border border-dashed border-border-strong bg-surface-muted p-4"
            >
              <h2 id="instructions-heading" className="text-title-sm font-semibold">
                Instructions for the team
              </h2>
              <p className="mb-1 text-caption text-secondary">
                {j.instructionsShareable
                  ? 'The customer can see these.'
                  : 'Internal — never shown to the customer.'}
              </p>
              <p className="whitespace-pre-line text-body">{j.instructions}</p>
            </section>
          ) : null}
          {customFields.length > 0 ? (
            <section
              aria-labelledby="custom-fields-heading"
              className="rounded-lg border border-border bg-surface p-4"
            >
              <h2 id="custom-fields-heading" className="mb-2 text-title-sm font-semibold">
                More details
              </h2>
              <CustomFieldList
                fields={customFields}
                values={j.customFields}
                formatDate={(d) => formatterFor(organization).day(d)}
              />
            </section>
          ) : null}
          <section
            aria-labelledby="lines-heading"
            className="overflow-x-auto rounded-lg border border-border bg-surface"
          >
            <h2 id="lines-heading" className="px-4 pt-3 text-title-sm font-semibold">
              Line items
            </h2>
            {j.lines.length === 0 ? (
              <p className="px-4 py-3 text-body text-secondary">No lines yet.</p>
            ) : (
              <table className="w-full text-left text-body">
                <caption className="sr-only">Line items</caption>
                <thead className="text-label text-secondary">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-medium">
                      Item
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      Qty
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      Unit price
                    </th>
                    {showCost ? (
                      <th
                        scope="col"
                        className="hidden px-4 py-2 text-right font-medium md:table-cell"
                      >
                        Unit cost
                      </th>
                    ) : null}
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      Amount
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {j.lines.map((l) => (
                    <tr
                      key={l.id}
                      data-testid="job-line"
                      className="border-t border-border align-top"
                    >
                      <td className="px-4 py-2">
                        <span className="font-medium">{l.name}</span>
                        <span className="ml-2 text-caption text-secondary">
                          {ITEM_TYPE_LABELS[l.itemType]}
                          {l.taxTreatment === 'exempt' ? ' · tax exempt' : ''}
                        </span>
                        {l.description ? (
                          <span className="block whitespace-pre-line text-label text-secondary">
                            {l.description}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {l.quantity} {l.unit !== 'each' ? l.unit : ''}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {money(l.unitPrice, true)}
                      </td>
                      {showCost ? (
                        <td className="hidden px-4 py-2 text-right tabular-nums text-secondary md:table-cell">
                          {l.unitCost ? money(l.unitCost, true) : '—'}
                        </td>
                      ) : null}
                      <td className="px-4 py-2 text-right tabular-nums">{money(l.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <dl
              aria-label="Totals"
              data-testid="job-totals"
              className="ml-auto grid max-w-xs grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-border px-4 py-3 text-body tabular-nums"
            >
              <dt className="text-secondary">Subtotal</dt>
              <dd className="text-right">{money(j.totals.subtotal)}</dd>
              {/^0(\.0+)?$/.test(j.totals.discount) ? null : (
                <>
                  <dt className="text-secondary">Discounts</dt>
                  <dd className="text-right">−{money(j.totals.discount)}</dd>
                </>
              )}
              <dt className="text-secondary">Tax ({j.taxRate}%)</dt>
              <dd className="text-right">{money(j.totals.tax)}</dd>
              <dt className="font-semibold">Total</dt>
              <dd className="text-right font-semibold" data-testid="job-total">
                {money(j.totals.total)}
              </dd>
            </dl>
          </section>
          <ChangeOrdersPanel
            organizationId={organization.id}
            locale={organization.locale}
            jobId={j.id}
            currency={j.currency}
            taxRate={j.taxRate}
            catalog={coOptions.catalog}
            changeOrders={changeOrderList}
            decidedText={Object.fromEntries(
              changeOrderList.flatMap((c) => (c.decidedAt ? [[c.id, fmt(c.decidedAt)]] : [])),
            )}
            canCreate={canUpdate && open}
            canDecide={canUpdate}
          />
          {j.terms ? (
            <section
              aria-labelledby="terms-heading"
              className="rounded-lg border border-border bg-surface p-4"
            >
              <h2 id="terms-heading" className="mb-2 text-title-sm font-semibold">
                Terms
              </h2>
              <p className="whitespace-pre-line text-label text-secondary">{j.terms}</p>
            </section>
          ) : null}
        </div>
        {/* On a phone the customer, address and links come before the work below. */}
        <div className="order-first grid content-start gap-4 lg:order-none">
          <dl className="grid content-start grid-cols-[7rem_1fr] gap-x-3 gap-y-2 rounded-lg border border-border bg-surface p-4 text-label">
            <dt className="text-secondary">Customer</dt>
            <dd>
              <Link
                href={`/app/customers/${j.customer.id}`}
                className="font-medium text-brand underline"
              >
                {j.customer.name}
              </Link>
            </dd>
            {j.customer.phone ? (
              <>
                <dt className="text-secondary">Phone</dt>
                <dd>
                  <a href={`tel:${j.customer.phone}`} className="text-brand underline">
                    {j.customer.phone}
                  </a>
                </dd>
              </>
            ) : null}
            {j.customer.email ? (
              <>
                <dt className="text-secondary">Email</dt>
                <dd className="break-all">
                  <a href={`mailto:${j.customer.email}`} className="text-brand underline">
                    {j.customer.email}
                  </a>
                </dd>
              </>
            ) : null}
            <dt className="text-secondary">Location</dt>
            <dd>
              {j.serviceLocation.label}
              <br />
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(j.serviceLocation.label)}`}
                target="_blank"
                rel="noreferrer"
                className="text-brand underline"
              >
                Directions<span className="sr-only"> (opens in a new tab)</span>
              </a>
            </dd>
            <dt className="text-secondary">Priority</dt>
            <dd data-testid="job-priority">{PRIORITY_LABELS[j.priority]}</dd>
            {duration ? (
              <>
                <dt className="text-secondary">Expected</dt>
                <dd>{duration}</dd>
              </>
            ) : null}
            {j.quote ? (
              <>
                <dt className="text-secondary">Quote</dt>
                <dd>
                  <Link
                    href={`/app/quotes/${j.quote.id}/revisions/${j.quote.revision}`}
                    className="text-brand underline"
                  >
                    {j.quote.number} (revision {j.quote.revision})
                  </Link>
                </dd>
              </>
            ) : null}
            {j.request ? (
              <>
                <dt className="text-secondary">Request</dt>
                <dd>
                  <Link href={`/app/requests/${j.request.id}`} className="text-brand underline">
                    {j.request.number}
                  </Link>
                </dd>
              </>
            ) : null}
            <dt className="text-secondary">Created</dt>
            <dd>
              {fmt(j.createdAt)}
              {j.createdBy ? ` by ${j.createdBy.name}` : ''}
            </dd>
          </dl>
          {j.project ? (
            <section
              aria-labelledby="project-heading"
              className="grid gap-2 rounded-lg border border-border bg-surface p-4"
            >
              <h2 id="project-heading" className="text-title-sm font-semibold">
                Photos and files
              </h2>
              <p className="text-label text-secondary" data-testid="job-media-count">
                {j.project.mediaCount === 0
                  ? 'Nothing added yet.'
                  : j.project.mediaCount === 1
                    ? '1 item in the project.'
                    : `${j.project.mediaCount} items in the project.`}
              </p>
              <Link href={`/app/projects/${j.project.id}`} className={secondaryButton}>
                <Camera aria-hidden="true" className="size-4" />
                Open project
              </Link>
            </section>
          ) : null}
        </div>
      </div>
    </>
  );
}
