import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Building2, ClipboardList, MapPin, Pencil, Plus, User } from 'lucide-react';
import type {
  Customer,
  CustomField,
  NotificationMessage,
  RequestSummary,
  TimelineEntry,
} from '@fsm/contracts';
import { CustomFieldList } from '@/components/custom-fields';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { DeliveryStatus } from '@/components/delivery-status';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { LinkedJobs } from '../../jobs/linked-jobs';
import { AssetList } from '../../assets/asset-list';
import { LinkedInvoices } from '../../invoices/linked-invoices';
import { LinkedQuotes } from '../../quotes/linked-quotes';
import { RequestStatusBadge } from '../../requests/status';
import {
  AddContactForm,
  AddLocationForm,
  ArchiveButton,
  ContactActions,
  LocationCoordinatesForm,
  LocationStatusButton,
  NoteForm,
} from './profile-client';
import { displayFormatOf, formatterFor } from '@/lib/format';

/** CRM-005: where the last service-email choice came from. */
const SERVICE_EMAIL_SOURCE_WORDS: Record<
  NonNullable<Customer['serviceEmailsChange']>['source'],
  string
> = {
  staff: 'by the team',
  import: 'in a customer import',
  customer_link: 'by the customer from an email link',
  request_form: 'by the customer on the request form',
};

export const metadata: Metadata = { title: 'Customer' };

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'activity', label: 'Activity' },
  { key: 'requests', label: 'Requests' },
  { key: 'quotes', label: 'Quotes' },
  { key: 'jobs', label: 'Jobs' },
  { key: 'equipment', label: 'Equipment' },
  { key: 'invoices', label: 'Invoices and payments' },
] as const;

/** Readable label for a timeline event's audit action. */
const EVENT_LABELS: Record<string, string> = {
  'customer.created': 'Created the customer',
  'customer.updated': 'Edited customer details',
  'customer.archived': 'Archived the customer',
  'customer.restored': 'Restored the customer',
  'customer.contact_added': 'Added a contact',
  'customer.contact_updated': 'Edited a contact',
  'customer.contact_removed': 'Removed a contact',
  'location.created': 'Added a service location',
  'location.updated': 'Edited a service location',
  'location.deactivated': 'Deactivated a service location',
  'location.reactivated': 'Reactivated a service location',
  'request.created': 'Logged a request',
  'request.updated': 'Edited a request',
  'request.assigned': 'Assigned a request',
  'request.status_changed': 'Changed a request status',
  'request.reopened': 'Reopened a request',
  'quote.created': 'Created a quote',
  'quote.updated': 'Edited a quote',
  'quote.voided': 'Voided a quote',
  'quote.sent': 'Sent a quote',
  'quote.revised': 'Reopened a quote for revision',
  'quote.viewed': 'Customer opened a quote',
  'quote.approved': 'Customer approved a quote',
  'quote.changes_requested': 'Customer asked for quote changes',
  'quote.declined': 'Customer declined a quote',
  'quote.expired': 'A quote expired',
  'quote.converted': 'Turned a quote into a job',
  'quote.link_shared': 'Shared a quote link',
  'quote.link_revoked': 'Turned off a quote link',
  'job.created': 'Created a job',
  'job.updated': 'Edited a job',
  'job.status_changed': 'Changed a job status',
  'job.custom_status_changed': 'Changed a job stage',
  'job.completed': 'Completed a job',
  'job.completed_with_override': 'Completed a job with an override',
  'time_entry.edited': 'Edited a time entry',
  'visit.en_route': 'On the way to a visit',
  'visit.arrived': 'Arrived for a visit',
  'visit.work_started': 'Started work on a visit',
  'visit.completed': 'Completed a visit',
  'visit.created': 'Added a visit',
  'visit.rescheduled': 'Rescheduled a visit',
  'visit.unscheduled': 'Unscheduled a visit',
  'visit.updated': 'Edited a visit',
  'visit.cancelled': 'Cancelled a visit',
  'visit.assigned': 'Assigned a technician',
  'visit.unassigned': 'Removed a technician',
  'visit.conflict_overridden': 'Booked over a scheduling conflict',
  'project.created': 'Created a project',
  'invoice.created': 'Created an invoice',
  'invoice.updated': 'Edited an invoice',
  'invoice.issued': 'Issued an invoice',
  'invoice.viewed': 'Customer opened an invoice',
  'invoice.voided': 'Voided an invoice',
  'invoice.link_shared': 'Shared an invoice link',
  'invoice.link_revoked': 'Turned off an invoice link',
  'payment.recorded': 'Recorded a payment',
  'invoice.online_payment_started': 'Customer started paying online',
  'invoice.online_payment_failed': 'Online payment failed',
  'invoice.online_payment_cancelled': 'Online payment cancelled',
  'invoice.online_payment_expired': 'Online payment expired',
  'invoice.online_payment_unallocated': 'Online payment exceeded the balance',
};

export default async function CustomerPage({
  params,
  searchParams,
}: {
  params: Promise<{ customerId: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { customerId } = await params;
  const { tab: requestedTab } = await searchParams;
  const tab = TABS.find((t) => t.key === requestedTab) ?? TABS[0];
  const me = await requireMe(`/app/customers/${customerId}`);
  const organization = await requireActiveOrganization(me);
  const can = (p: string) => organization.membership.permissions.includes(p);
  const { body: customer } = await apiGet<Customer>(
    `/customers/${encodeURIComponent(customerId)}`,
    organization.id,
  );
  if (!customer) notFound();
  // ORG-005: the branch is shown once the organization has more than one.
  const branchCount =
    (await apiGet<{ data: { id: string }[] }>('/branches?status=all', organization.id)).body?.data
      .length ?? 1;
  const timeline =
    tab.key === 'activity'
      ? (
          await apiGet<{ data: TimelineEntry[] }>(
            `/customers/${customer.id}/timeline`,
            organization.id,
          )
        ).body
      : null;
  const fmt = formatterFor(organization);
  const customFields =
    Object.keys(customer.customFields).length > 0
      ? ((
          await apiGet<{ data: CustomField[] }>(
            '/custom-fields?entity=customer&status=all',
            organization.id,
          )
        ).body?.data ?? [])
      : [];
  const card = 'rounded-lg border border-border bg-surface p-4';

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href="/app/customers" className="text-brand underline">
          Customers
        </Link>
      </nav>
      <PageHeader
        title={customer.displayName}
        description={[
          customer.customerType === 'business' ? 'Business' : 'Person',
          customer.status === 'archived' ? 'Archived' : null,
          branchCount > 1 ? `Branch: ${customer.branch.name}` : null,
          customer.tags.length ? customer.tags.join(', ') : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <>
            {can('customer.update') ? (
              <Link
                href={`/app/customers/${customer.id}/edit`}
                className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-surface px-4 font-medium hover:bg-surface-muted"
              >
                <Pencil aria-hidden="true" className="size-4" />
                Edit
              </Link>
            ) : null}
            {can('request.create') && customer.status === 'active' ? (
              <Link
                href={`/app/requests/new?customerId=${customer.id}`}
                className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-surface px-4 font-medium hover:bg-surface-muted"
              >
                <Plus aria-hidden="true" className="size-4" />
                New request
              </Link>
            ) : null}
            {can('job.create') && customer.status === 'active' ? (
              <Link
                href={`/app/jobs/new?customerId=${customer.id}`}
                className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-surface px-4 font-medium hover:bg-surface-muted"
              >
                <Plus aria-hidden="true" className="size-4" />
                New job
              </Link>
            ) : null}
            {can('quote.create') && customer.status === 'active' ? (
              <Link
                href={`/app/quotes/new?customerId=${customer.id}`}
                className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-surface px-4 font-medium hover:bg-surface-muted"
              >
                <Plus aria-hidden="true" className="size-4" />
                New quote
              </Link>
            ) : null}
            {can('customer.archive') ? (
              <ArchiveButton
                organizationId={organization.id}
                customerId={customer.id}
                archived={customer.status === 'archived'}
              />
            ) : null}
          </>
        }
      />

      <nav
        aria-label="Customer sections"
        className="mb-6 flex flex-wrap gap-1 border-b border-border"
      >
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={`/app/customers/${customer.id}${t.key === 'overview' ? '' : `?tab=${t.key}`}`}
            aria-current={t.key === tab.key ? 'page' : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-label font-medium ${
              t.key === tab.key
                ? 'border-brand text-brand'
                : 'border-transparent text-secondary hover:text-primary'
            }`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab.key === 'overview' ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <section aria-labelledby="details-heading" className={card}>
            <h2
              id="details-heading"
              className="mb-3 flex items-center gap-2 text-title-sm font-semibold"
            >
              {customer.customerType === 'business' ? (
                <Building2 aria-hidden="true" className="size-4" />
              ) : (
                <User aria-hidden="true" className="size-4" />
              )}
              Details
            </h2>
            <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 text-body">
              {customer.customerType === 'business' && (customer.firstName || customer.lastName) ? (
                <>
                  <dt className="text-secondary">Contact</dt>
                  <dd>{[customer.firstName, customer.lastName].filter(Boolean).join(' ')}</dd>
                </>
              ) : null}
              <dt className="text-secondary">Email</dt>
              <dd>
                {customer.email ? (
                  <a className="text-brand underline" href={`mailto:${customer.email}`}>
                    {customer.email}
                  </a>
                ) : (
                  '—'
                )}
              </dd>
              <dt className="text-secondary">Phone</dt>
              <dd>
                {customer.phone ? (
                  <a className="text-brand underline" href={`tel:${customer.phone}`}>
                    {customer.phone}
                  </a>
                ) : (
                  '—'
                )}
              </dd>
              <dt className="text-secondary">Customer since</dt>
              <dd>{fmt.dateTime(customer.createdAt)}</dd>
              <dt className="text-secondary">Service emails</dt>
              <dd data-testid="customer-service-emails">
                {customer.serviceEmails ? 'Yes' : 'No'}
                {customer.serviceEmailsChange ? (
                  <span className="block text-label text-secondary">
                    {customer.serviceEmails ? 'Turned on ' : 'Turned off '}
                    {customer.serviceEmailsChange.source === 'staff' &&
                    customer.serviceEmailsChange.by
                      ? `by ${customer.serviceEmailsChange.by.name}`
                      : SERVICE_EMAIL_SOURCE_WORDS[customer.serviceEmailsChange.source]}
                    {', '}
                    {fmt.dateTime(customer.serviceEmailsChange.at)}
                  </span>
                ) : null}
              </dd>
            </dl>
            {customer.internalNotes ? (
              <div className="mt-4 rounded-md bg-surface-muted p-3">
                <p className="text-caption font-medium uppercase tracking-wide text-secondary">
                  Internal notes
                </p>
                <p className="whitespace-pre-wrap text-body">{customer.internalNotes}</p>
              </div>
            ) : null}
            <div className="mt-4">
              <CustomFieldList
                fields={customFields}
                values={customer.customFields}
                formatDate={(d) => fmt.day(d)}
              />
            </div>
          </section>

          <section aria-labelledby="contacts-heading" className={card}>
            <h2 id="contacts-heading" className="mb-3 text-title-sm font-semibold">
              Contacts ({customer.contacts.length})
            </h2>
            {customer.contacts.length === 0 ? (
              <p className="mb-3 text-body text-secondary">No additional contacts.</p>
            ) : (
              <ul className="mb-3 grid gap-2">
                {customer.contacts.map((c) => (
                  <li
                    key={c.id}
                    data-testid="contact-row"
                    className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-2 last:border-b-0"
                  >
                    <div>
                      <p className="font-medium">
                        {c.name}
                        {c.isPrimary ? (
                          <span className="ml-2 rounded-sm bg-brand-subtle px-1.5 text-caption text-brand">
                            Primary
                          </span>
                        ) : null}
                      </p>
                      <p className="text-label text-secondary">
                        {[c.jobTitle, c.email, c.phone].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    {can('customer.update') ? (
                      <ContactActions
                        organizationId={organization.id}
                        customerId={customer.id}
                        contact={c}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {can('customer.update') ? (
              <AddContactForm organizationId={organization.id} customerId={customer.id} />
            ) : null}
          </section>

          <section aria-labelledby="locations-heading" className={`${card} lg:col-span-2`}>
            <h2 id="locations-heading" className="mb-3 text-title-sm font-semibold">
              Service locations ({customer.locations.length})
            </h2>
            {customer.locations.length === 0 ? (
              <p className="mb-3 text-body text-secondary">
                No service locations yet. Jobs need one.
              </p>
            ) : (
              <ul className="mb-3 grid gap-3 md:grid-cols-2">
                {customer.locations.map((l) => (
                  <li
                    key={l.id}
                    data-testid="location-row"
                    className={`rounded-md border border-border p-3 ${l.status === 'inactive' ? 'opacity-70' : ''}`}
                  >
                    <p className="flex items-center gap-2 font-medium">
                      <MapPin aria-hidden="true" className="size-4" />
                      {l.name ?? l.line1}
                      {l.status === 'inactive' ? (
                        <span className="text-caption text-secondary">(inactive)</span>
                      ) : null}
                    </p>
                    <address className="text-label not-italic text-secondary">
                      {[l.line1, l.line2, l.city, l.region, l.postalCode, l.countryCode]
                        .filter(Boolean)
                        .join(', ')}
                    </address>
                    <p className="text-caption text-secondary">Time zone: {l.timezone}</p>
                    <p className="text-caption text-secondary" data-testid="location-coordinates">
                      {l.latitude !== null && l.longitude !== null
                        ? `Map position: ${l.latitude}, ${l.longitude}`
                        : 'No map position'}
                    </p>
                    {l.accessInstructions ? (
                      <p className="mt-1 text-label">Access: {l.accessInstructions}</p>
                    ) : null}
                    {can('customer.update') ? (
                      <>
                        <LocationStatusButton organizationId={organization.id} location={l} />
                        <LocationCoordinatesForm organizationId={organization.id} location={l} />
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {can('customer.update') ? (
              <AddLocationForm
                organizationId={organization.id}
                customerId={customer.id}
                defaultCountry={organization.countryCode}
              />
            ) : null}
          </section>
        </div>
      ) : tab.key === 'activity' ? (
        <div className="grid max-w-3xl gap-4">
          {can('customer.note.create') ? (
            <NoteForm organizationId={organization.id} customerId={customer.id} />
          ) : null}
          {!timeline || timeline.data.length === 0 ? (
            <p className="text-secondary">No activity yet.</p>
          ) : (
            <ol className="grid gap-3" aria-label="Activity, newest first">
              {timeline.data.map((entry) => (
                <li
                  key={entry.id}
                  data-testid="timeline-entry"
                  className="rounded-md border border-border bg-surface p-3"
                >
                  <p className="text-label text-secondary">
                    <time dateTime={entry.occurredAt}>{fmt.dateTime(entry.occurredAt)}</time> ·{' '}
                    {entry.kind === 'message' ? 'Email' : (entry.actor.name ?? 'System')}
                  </p>
                  {entry.kind === 'note' ? (
                    <p className="whitespace-pre-wrap text-body">{entry.body}</p>
                  ) : entry.kind === 'message' ? (
                    <EmailEntry entry={entry} />
                  ) : (
                    <p className="text-body">
                      {EVENT_LABELS[entry.body] ?? readableAction(entry.body)}
                    </p>
                  )}
                  <EntityLink entry={entry} />
                </li>
              ))}
            </ol>
          )}
        </div>
      ) : tab.key === 'requests' ? (
        <CustomerRequests
          organizationId={organization.id}
          customerId={customer.id}
          canRead={can('request.read')}
        />
      ) : tab.key === 'quotes' ? (
        can('quote.read') ? (
          <LinkedQuotes
            organizationId={organization.id}
            locale={organization.locale}
            filter={{ customerId: customer.id }}
            emptyText="Quotes prepared for this customer appear here."
          />
        ) : (
          <p className="text-secondary">You do not have access to quotes.</p>
        )
      ) : tab.key === 'equipment' ? (
        <div className="grid gap-3">
          {can('customer.update') && customer.status === 'active' ? (
            <div>
              <Link
                href={`/app/assets/new?customerId=${customer.id}`}
                className="inline-flex items-center gap-1 text-brand underline"
              >
                <Plus aria-hidden="true" className="size-4" />
                Add equipment
              </Link>
            </div>
          ) : null}
          <AssetList
            organizationId={organization.id}
            query={{ customerId: customer.id, status: 'all' }}
            emptyText="Boilers, units and other equipment you service for this customer appear here, with their warranty and history."
          />
        </div>
      ) : tab.key === 'invoices' ? (
        can('invoice.read') ? (
          <div className="grid gap-3">
            {can('invoice.create') && customer.status === 'active' ? (
              <div>
                <Link
                  href={`/app/invoices/new?customerId=${customer.id}`}
                  className="text-brand underline"
                >
                  New invoice for this customer
                </Link>
              </div>
            ) : null}
            <LinkedInvoices
              organizationId={organization.id}
              locale={organization.locale}
              filter={{ customerId: customer.id }}
              emptyText="Invoices for this customer appear here, with what they still owe."
              showBalance
            />
          </div>
        ) : (
          <p className="text-secondary">You do not have access to invoices.</p>
        )
      ) : can('job.read') ? (
        <LinkedJobs
          organizationId={organization.id}
          format={displayFormatOf(organization)}
          filter={{ customerId: customer.id }}
          emptyText="Jobs for this customer appear here."
        />
      ) : (
        <p className="text-secondary">You do not have access to jobs.</p>
      )}
    </>
  );
}

/** "visit.work_started" reads as "Visit: work started" when no label is written yet. */
function readableAction(action: string) {
  const [subject = '', verb = ''] = action.split('.');
  const words = (text: string) => text.replace(/_/g, ' ');
  return verb
    ? `${words(subject).charAt(0).toUpperCase()}${words(subject).slice(1)}: ${words(verb)}`
    : words(action);
}

/** Where each kind of record a timeline entry is about lives in the app (CRM-003). */
const RECORD_LINKS: Record<string, { noun: string; path: string }> = {
  request: { noun: 'request', path: '/app/requests' },
  quote: { noun: 'quote', path: '/app/quotes' },
  job: { noun: 'job', path: '/app/jobs' },
  project: { noun: 'project', path: '/app/projects' },
  invoice: { noun: 'invoice', path: '/app/invoices' },
};

function EntityLink({ entry }: { entry: TimelineEntry }) {
  const target = entry.entity ? RECORD_LINKS[entry.entity.type] : undefined;
  if (!entry.entity || !target) return null;
  const number = typeof entry.metadata.number === 'string' ? ` ${entry.metadata.number}` : '';
  return (
    <Link href={`${target.path}/${entry.entity.id}`} className="text-label text-brand underline">
      Open {target.noun}
      {number}
    </Link>
  );
}

const EMAIL_LABELS: Record<string, string> = {
  quote: 'Emailed a quote',
  invoice: 'Emailed an invoice',
  visit_customer: 'Emailed a visit update',
  review_request: 'Asked for a review',
};

function EmailEntry({ entry }: { entry: TimelineEntry }) {
  const to =
    typeof entry.metadata.recipientEmail === 'string' ? entry.metadata.recipientEmail : null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-body">
        {EMAIL_LABELS[entry.body] ?? 'Sent an email'}
        {to ? ` to ${to}` : ''}
      </p>
      <DeliveryStatus
        status={entry.metadata.status as NotificationMessage['status']}
        suppressReason={
          (entry.metadata.suppressReason ?? null) as NotificationMessage['suppressReason']
        }
      />
    </div>
  );
}

async function CustomerRequests({
  organizationId,
  customerId,
  canRead,
}: {
  organizationId: string;
  customerId: string;
  canRead: boolean;
}) {
  if (!canRead) {
    return <p className="text-secondary">You do not have access to requests.</p>;
  }
  const { body } = await apiGet<{ data: RequestSummary[] }>(
    `/requests?customerId=${customerId}&status=all&limit=50`,
    organizationId,
  );
  if (!body)
    return (
      <p role="alert" className="text-danger">
        Requests could not be loaded.
      </p>
    );
  if (body.data.length === 0) {
    return (
      <EmptyState icon={<ClipboardList className="size-8" />} title="No requests yet">
        Requests logged for this customer appear here.
      </EmptyState>
    );
  }
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
      {body.data.map((r) => (
        <li
          key={r.id}
          data-testid="linked-request"
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
        >
          <Link href={`/app/requests/${r.id}`} className="font-medium text-brand hover:underline">
            {r.number} · {r.title}
          </Link>
          <RequestStatusBadge status={r.status} />
        </li>
      ))}
    </ul>
  );
}
