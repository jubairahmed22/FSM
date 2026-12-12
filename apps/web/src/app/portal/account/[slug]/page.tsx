import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { CalendarClock, History, Receipt } from 'lucide-react';
import type { PortalInfo, PortalOverview } from '@fsm/contracts';
import { displayFormatter, type DisplayFormat } from '@fsm/domain';
import { formatMoney, secondaryButton } from '@/components/ui';
import { PORTAL_COOKIE, portalApi } from '@/lib/portal';
import { VisitStatusBadge, formatWindow } from '../../../app/jobs/status';
import { PortalSignInForm } from './sign-in-form';

export const metadata: Metadata = {
  title: 'Your account',
  robots: { index: false, follow: false },
};

const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/;

const ERRORS: Record<string, string> = {
  link: 'That sign-in link has expired or was already used. Ask for a new one below.',
  rate_limited: 'Too many attempts. Wait a few minutes and try again.',
};

function Shell({
  name,
  logoUrl,
  children,
}: {
  name: string;
  logoUrl: string | null;
  children: React.ReactNode;
}) {
  return (
    <main id="main" className="flex min-h-dvh justify-center px-4 py-10">
      <div className="w-full max-w-3xl">
        <header className="mb-6 flex items-center gap-3">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL
            <img src={logoUrl} alt="" className="h-10 w-auto max-w-40 object-contain" />
          ) : null}
          <span className="text-title font-semibold">{name}</span>
        </header>
        {children}
      </div>
    </main>
  );
}

/**
 * CUS-005: the customer portal. Signed out, it asks for an email and sends a sign-in link.
 * Signed in, it shows the customer's appointments to come and their service history, from
 * their own record only.
 */
export default async function PortalPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ error?: string; 'signed-out'?: string }>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const info = SLUG.test(slug)
    ? await portalApi<PortalInfo>(`/${slug}`)
    : { status: 404, body: null };
  if (!info.body) {
    return (
      <main id="main" className="flex min-h-dvh items-start justify-center px-4 py-16">
        <div className="w-full max-w-sm rounded-lg border border-border bg-surface p-6">
          <h1 className="text-title font-semibold">Portal not available</h1>
          <p className="mt-2 text-body text-secondary">
            This customer portal is not available. Contact the business directly.
          </p>
        </div>
      </main>
    );
  }

  const session = (await cookies()).get(PORTAL_COOKIE)?.value;
  const overview = session
    ? await portalApi<PortalOverview>('/overview', {
        body: { session },
        forwardedFor: (await headers()).get('x-forwarded-for'),
      })
    : null;

  if (!overview?.body) {
    const notice = query.error
      ? (ERRORS[query.error] ?? ERRORS.link)
      : session
        ? 'Your session has ended. Sign in again.'
        : query['signed-out']
          ? 'You are signed out.'
          : null;
    return (
      <Shell name={info.body.organizationName} logoUrl={info.body.logoUrl}>
        <div className="mx-auto w-full max-w-sm rounded-lg border border-border bg-surface p-6">
          <h1 className="mb-1 text-title font-semibold">Sign in</h1>
          <p className="mb-4 text-body text-secondary">
            See your upcoming appointments and your service history.
          </p>
          {notice ? (
            <p
              role={query.error ? 'alert' : 'status'}
              className={`mb-4 text-label ${query.error ? 'text-danger' : 'text-secondary'}`}
            >
              {notice}
            </p>
          ) : null}
          <PortalSignInForm slug={slug} />
        </div>
      </Shell>
    );
  }

  const o = overview.body;
  const format: DisplayFormat = {
    locale: o.organization.locale,
    timeZone: o.organization.timezone,
    dateFormat: o.organization.dateFormat,
    timeFormat: o.organization.timeFormat,
  };
  const f = displayFormatter(format);
  const contact = [o.organization.phone, o.organization.email].filter(Boolean).join(' · ');

  return (
    <Shell name={o.organization.name} logoUrl={o.organization.logoUrl}>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-title font-semibold">{o.customer.name}</h1>
          <p className="text-label text-secondary">Signed in as {o.signedInAs}</p>
        </div>
        <form method="post" action={`/portal/account/${slug}/sign-out`}>
          <button type="submit" className={secondaryButton}>
            Sign out
          </button>
        </form>
      </div>

      <section aria-labelledby="upcoming" className="mb-8">
        <h2 id="upcoming" className="mb-2 flex items-center gap-2 text-label font-semibold">
          <CalendarClock aria-hidden="true" className="size-4" />
          Upcoming appointments
        </h2>
        {o.upcoming.length === 0 ? (
          <p className="text-body text-secondary">No appointments are booked.</p>
        ) : (
          <ul className="grid gap-2">
            {o.upcoming.map((v) => (
              <li key={v.id} className="rounded-md border border-border bg-surface p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body font-medium">
                    {formatWindow(format, v, v.timezone !== format.timeZone)}
                  </span>
                  <VisitStatusBadge status={v.status} />
                </div>
                <p className="text-label">
                  {v.job.title} <span className="text-secondary">· {v.job.number}</span>
                </p>
                <p className="text-label text-secondary">{v.location.label}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="history" className="mb-8">
        <h2 id="history" className="mb-2 flex items-center gap-2 text-label font-semibold">
          <History aria-hidden="true" className="size-4" />
          Service history
        </h2>
        {o.history.length === 0 ? (
          <p className="text-body text-secondary">No completed visits yet.</p>
        ) : (
          <ul className="grid gap-2">
            {o.history.map((v) => (
              <li key={v.id} className="rounded-md border border-border bg-surface p-3">
                <p className="text-body font-medium">
                  Completed{' '}
                  {displayFormatter({ ...format, timeZone: v.timezone }).date(
                    new Date(v.completedAt),
                  )}
                </p>
                <p className="text-label">
                  {v.job.title} <span className="text-secondary">· {v.job.number}</span>
                </p>
                <p className="text-label text-secondary">{v.location.label}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="invoices" className="mb-8">
        <h2 id="invoices" className="mb-2 flex items-center gap-2 text-label font-semibold">
          <Receipt aria-hidden="true" className="size-4" />
          Invoices
        </h2>
        {o.invoices.length === 0 ? (
          <p className="text-body text-secondary">No invoices yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border bg-surface">
            <table className="w-full text-label">
              <thead className="text-left text-secondary">
                <tr>
                  <th className="px-3 py-2 font-medium">Invoice</th>
                  <th className="px-3 py-2 font-medium">Issued</th>
                  <th className="px-3 py-2 text-right font-medium">Total</th>
                  <th className="px-3 py-2 text-right font-medium">Balance</th>
                </tr>
              </thead>
              <tbody>
                {o.invoices.map((i) => (
                  <tr key={i.number} className="border-t border-border">
                    <td className="px-3 py-2">
                      {i.number} <span className="text-secondary">· {i.title}</span>
                    </td>
                    <td className="px-3 py-2">{f.day(i.issuedOn)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatMoney(i.total, i.currency, format.locale)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatMoney(i.balance, i.currency, format.locale)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {contact ? (
        <p className="text-label text-secondary">
          Questions or changes? Contact {o.organization.name}: {contact}
        </p>
      ) : null}
    </Shell>
  );
}
