import type { Metadata } from 'next';
import Link from 'next/link';
import { ShieldAlert, Sparkles } from 'lucide-react';
import type { ShowcaseSummary } from '@fsm/contracts';
import { SHOWCASE_CONSENT_LABELS } from '@fsm/domain';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { formatterFor } from '@/lib/format';
import { ShowcaseBadge } from './showcase-badge';

export const metadata: Metadata = { title: 'Showcases' };

/** VIS-029: every showcase the member can see, newest change first. */
export default async function ShowcasesPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string }>;
}) {
  const me = await requireMe('/app/showcases');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  if (!permissions.has('showcase.manage') && !permissions.has('showcase.publish')) {
    return (
      <>
        <PageHeader title="Showcases" />
        <EmptyState
          icon={<ShieldAlert className="size-8" />}
          title="You do not have access to showcases"
        >
          Ask an owner or admin if you need to build or publish showcases.
        </EmptyState>
      </>
    );
  }
  const { state: rawState } = await searchParams;
  const state = rawState === 'archived' ? 'archived' : 'active';
  const { body } = await apiGet<{ data: ShowcaseSummary[] }>(
    `/showcases?state=${state}`,
    organization.id,
  );
  const format = formatterFor(organization);
  return (
    <>
      <PageHeader
        title="Showcases"
        description="Public pages of approved photos from finished work, published only with the customer’s consent. Start one from a project."
        actions={
          <Link
            href="/app/showcases/portfolio"
            className="text-label font-medium text-brand underline"
          >
            Portfolio
          </Link>
        }
      />
      <nav aria-label="Showcase state" className="mb-4">
        <ul className="flex gap-1 border-b border-border">
          {(
            [
              ['active', 'Active'],
              ['archived', 'Archived'],
            ] as const
          ).map(([key, label]) => (
            <li key={key}>
              <Link
                href={key === 'active' ? '/app/showcases' : '/app/showcases?state=archived'}
                aria-current={state === key ? 'page' : undefined}
                className="-mb-px inline-flex h-10 items-center border-b-2 border-transparent px-3 text-label font-medium text-secondary hover:text-primary aria-[current=page]:border-brand aria-[current=page]:text-primary"
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {!body ? (
        <p role="alert" className="text-body text-danger">
          Showcases could not be loaded. Reload the page to try again.
        </p>
      ) : body.data.length === 0 ? (
        <EmptyState icon={<Sparkles className="size-8" />} title="No showcases yet">
          Open a finished job’s project and choose “New showcase”.
        </EmptyState>
      ) : (
        <table className="w-full text-left text-body">
          <thead className="text-label text-secondary">
            <tr>
              <th scope="col" className="py-2 pr-3 font-medium">
                Showcase
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                Project
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                Status
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                Consent
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                Approved
              </th>
              <th scope="col" className="py-2 font-medium">
                Changed
              </th>
            </tr>
          </thead>
          <tbody>
            {body.data.map((s) => (
              <tr key={s.id} className="border-t border-border">
                <td className="py-2 pr-3">
                  <Link
                    href={`/app/showcases/${s.id}`}
                    className="font-medium text-brand underline"
                  >
                    {s.title}
                  </Link>
                </td>
                <td className="py-2 pr-3">
                  <Link href={`/app/projects/${s.project.id}`} className="underline">
                    {s.project.name}
                  </Link>
                </td>
                <td className="py-2 pr-3">
                  <ShowcaseBadge status={s.status} />
                </td>
                <td className="py-2 pr-3">{SHOWCASE_CONSENT_LABELS[s.consentStatus]}</td>
                <td className="py-2 pr-3">
                  {s.approvedCount} of {s.itemCount}
                </td>
                <td className="py-2">{format.date(s.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
