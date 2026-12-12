import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import type { Showcase } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { ShowcaseEditor } from './showcase-editor';

export const metadata: Metadata = { title: 'Showcase' };

export default async function ShowcasePage({
  params,
}: {
  params: Promise<{ showcaseId: string }>;
}) {
  const { showcaseId } = await params;
  const me = await requireMe(`/app/showcases/${showcaseId}`);
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  if (!permissions.has('showcase.manage') && !permissions.has('showcase.publish')) {
    return (
      <>
        <PageHeader title="Showcase" />
        <EmptyState
          icon={<ShieldAlert className="size-8" />}
          title="You do not have access to showcases"
        >
          Ask an owner or admin if you need to build or publish showcases.
        </EmptyState>
      </>
    );
  }
  const { body } = await apiGet<Showcase>(`/showcases/${showcaseId}`, organization.id);
  if (!body) notFound();
  return (
    <ShowcaseEditor
      organizationId={organization.id}
      initial={body}
      canManage={permissions.has('showcase.manage')}
      canPublish={permissions.has('showcase.publish')}
    />
  );
}
