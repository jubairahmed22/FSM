import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import type { ChecklistTemplate } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { textLink } from '@/components/ui';
import { TemplateBuilder } from './template-builder';

export const metadata: Metadata = { title: 'Checklist' };

export default async function ChecklistTemplatePage({
  params,
}: {
  params: Promise<{ templateId: string }>;
}) {
  const { templateId } = await params;
  const me = await requireMe(`/app/settings/checklists/${templateId}`);
  const organization = await requireActiveOrganization(me);
  if (!organization.membership.permissions.includes('checklist.template.manage')) {
    return (
      <EmptyState
        icon={<ShieldAlert className="size-8" />}
        title="Only owners and admins can manage checklists"
      >
        Ask an owner or admin to change this checklist.
      </EmptyState>
    );
  }
  const { status, body } = await apiGet<ChecklistTemplate>(
    `/checklist-templates/${templateId}`,
    organization.id,
  );
  if (status === 404 || !body) notFound();
  return (
    <>
      <p className="mb-2">
        <Link href="/app/settings/checklists" className={textLink}>
          All checklists
        </Link>
      </p>
      <PageHeader
        title={body.name}
        description={
          body.publishedVersion
            ? `Version ${body.publishedVersion} is in use. Changes stay in the draft until you publish.`
            : 'Draft. Publish it to use it on jobs.'
        }
      />
      <TemplateBuilder organizationId={organization.id} initial={body} />
    </>
  );
}
