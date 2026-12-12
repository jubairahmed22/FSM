import type { Metadata } from 'next';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { QrResolution } from '@fsm/contracts';
import { ACTIVE_ORG_COOKIE, API_INTERNAL_URL, requireMe } from '@/lib/api';
import { OpenInBusiness } from './open-in-business';

export const metadata: Metadata = {
  title: 'Project QR code',
  robots: { index: false, follow: false },
};

type Lookup =
  { ok: true; resolution: QrResolution } | { ok: false; code: 'qr_revoked' | 'qr_not_found' };

async function lookup(token: string, organizationId: string): Promise<Lookup> {
  const jar = await cookies();
  const res = await fetch(`${API_INTERNAL_URL}/api/v1/qr-codes/${encodeURIComponent(token)}`, {
    cache: 'no-store',
    headers: { cookie: jar.toString(), 'x-organization-id': organizationId },
  });
  if (res.ok) return { ok: true, resolution: (await res.json()) as QrResolution };
  const body = (await res.json().catch(() => null)) as { code?: string } | null;
  return { ok: false, code: body?.code === 'qr_revoked' ? 'qr_revoked' : 'qr_not_found' };
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main id="main" className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-lg border border-border bg-surface p-6">
        <h1 className="text-title font-semibold text-primary">{title}</h1>
        <div className="mt-3 flex flex-col gap-3 text-body text-secondary">{children}</div>
      </div>
    </main>
  );
}

/**
 * VIS-026: where a printed project QR code lands. Sign-in is required; the code opens the
 * project only for members who can see it. Turned-off codes, archived and completed projects
 * say so instead of opening silently. Outside the /app shell so sign-in returns here.
 */
export default async function QrCodePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const me = await requireMe(`/q/${token}`);
  const remembered = (await cookies()).get(ACTIVE_ORG_COOKIE)?.value;
  const memberships = [...me.memberships].sort(
    (a, b) => Number(b.organizationId === remembered) - Number(a.organizationId === remembered),
  );
  if (memberships.length === 0) redirect('/onboarding');

  let revoked = false;
  for (const [i, m] of memberships.entries()) {
    const found = await lookup(token, m.organizationId);
    if (!found.ok) {
      revoked ||= found.code === 'qr_revoked';
      continue;
    }
    const { resolution: r } = found;
    const href = `/app/projects/${r.projectId}`;
    if (i > 0) {
      return (
        <Panel title={r.projectName}>
          <p>This code belongs to {m.displayName}, not the business you are working in.</p>
          <OpenInBusiness organizationId={m.organizationId} href={href} name={m.displayName} />
        </Panel>
      );
    }
    if (r.archived) {
      return (
        <Panel title={r.projectName}>
          <p data-testid="qr-archived">
            This project is archived. Its photos and files are kept, but no new work is expected
            here.
          </p>
          <Link href={href} className="font-medium text-brand underline">
            View the archived project
          </Link>
        </Panel>
      );
    }
    if (r.status === 'completed') {
      return (
        <Panel title={r.projectName}>
          <p data-testid="qr-completed">This project is marked complete.</p>
          <Link href={href} className="font-medium text-brand underline">
            Open the project
          </Link>
        </Panel>
      );
    }
    redirect(href);
  }

  return revoked ? (
    <Panel title="This QR code is turned off">
      <p data-testid="qr-revoked">
        Someone replaced or turned off this code. Ask the office for a new label.
      </p>
      <Link href="/app/projects" className="font-medium text-brand underline">
        Go to projects
      </Link>
    </Panel>
  ) : (
    <Panel title="Project not found">
      <p data-testid="qr-not-found">
        This code does not open a project you can see. If you think you should have access, ask the
        office.
      </p>
      <Link href="/app/projects" className="font-medium text-brand underline">
        Go to projects
      </Link>
    </Panel>
  );
}
