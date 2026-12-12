import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import type { FieldVisit } from '@fsm/contracts';
import { DisplayFormatProvider } from '@/components/display-format';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { displayFormatOf } from '@/lib/format';
import { FieldCacheWriter } from '../../field-cache-writer';
import { VisitWorkspace } from './visit-workspace';

export const metadata: Metadata = { title: 'Visit' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** TEC-002/003, VIS-001…004: one assigned visit, its status actions, notes and capture. */
export default async function FieldVisitPage({ params }: { params: Promise<{ visitId: string }> }) {
  const { visitId } = await params;
  const me = await requireMe(`/field/visits/${visitId}`);
  const organization = await requireActiveOrganization(me);
  const { status, body } = UUID.test(visitId)
    ? await apiGet<FieldVisit>(`/field/visits/${visitId}`, organization.id)
    : { status: 404, body: null };

  return (
    <>
      <Link
        href="/field/today"
        className="mb-3 inline-flex min-h-[var(--fsm-touch-target)] items-center gap-1 text-label text-brand"
      >
        <ChevronLeft aria-hidden="true" className="size-4" />
        Today
      </Link>
      {body ? (
        <DisplayFormatProvider value={displayFormatOf(organization)}>
          <VisitWorkspace
            visit={body}
            organizationId={organization.id}
            organizationTimezone={organization.timezone}
            permissions={organization.membership.permissions}
          />
          <FieldCacheWriter
            kind="visit"
            visit={body}
            meta={{
              userId: me.user.id,
              organizationId: organization.id,
              permissions: organization.membership.permissions,
              format: displayFormatOf(organization),
            }}
          />
        </DisplayFormatProvider>
      ) : (
        <p role="alert" className="text-body text-danger">
          {status === 403
            ? 'You are not assigned to this visit.'
            : status === 404
              ? 'This visit was not found. It may have been cancelled or reassigned.'
              : 'This visit could not be loaded. Check your connection and reload.'}
        </p>
      )}
    </>
  );
}
