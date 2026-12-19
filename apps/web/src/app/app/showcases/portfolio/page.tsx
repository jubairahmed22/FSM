import type { Metadata } from 'next';
import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import type { Portfolio } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { PortfolioSettings } from './portfolio-settings';

export const metadata: Metadata = { title: 'Portfolio' };

/** VIS-029: the business's public portfolio of published showcases, and its embed. */
export default async function PortfolioPage() {
  const me = await requireMe('/app/showcases/portfolio');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  if (!permissions.has('showcase.manage') && !permissions.has('showcase.publish')) {
    return (
      <>
        <PageHeader title="Portfolio" />
        <EmptyState icon={<ShieldAlert className="size-8" />} title="You do not have access">
          Ask an owner or admin if you need to change the portfolio.
        </EmptyState>
      </>
    );
  }
  const { body } = await apiGet<Portfolio>('/portfolio', organization.id);
  return (
    <>
      <PageHeader
        title="Portfolio"
        description="One public page listing the published showcases you choose, which you can also show on your own website."
        actions={
          <Link href="/app/showcases" className="text-label font-medium text-brand underline">
            Back to showcases
          </Link>
        }
      />
      {body ? (
        <PortfolioSettings
          organizationId={organization.id}
          initial={body}
          canPublish={permissions.has('showcase.publish')}
        />
      ) : (
        <p role="alert" className="text-body text-danger">
          The portfolio could not be loaded. Reload the page to try again.
        </p>
      )}
    </>
  );
}
