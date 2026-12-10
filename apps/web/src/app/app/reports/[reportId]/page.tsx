import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Report } from '@fsm/contracts';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { ReportEditor } from './report-editor';

export const metadata: Metadata = { title: 'Photo report' };

/** VIS-021 (C.5.7): build a photo report, generate revisions, approve and share them. */
export default async function ReportPage({ params }: { params: Promise<{ reportId: string }> }) {
  const { reportId } = await params;
  const me = await requireMe(`/app/reports/${reportId}`);
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  const { body: report } = await apiGet<Report>(`/reports/${reportId}`, organization.id);
  if (!report) notFound();
  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href={`/app/projects/${report.project.id}`} className="text-brand underline">
          {report.project.title}
        </Link>
      </nav>
      <ReportEditor
        organizationId={organization.id}
        locale={organization.locale}
        timezone={organization.timezone}
        initial={report}
        canEdit={permissions.has('report.create')}
        canApprove={permissions.has('report.approve')}
        canShare={permissions.has('share.manage')}
      />
    </>
  );
}
