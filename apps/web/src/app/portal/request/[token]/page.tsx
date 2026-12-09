import type { Metadata } from 'next';
import type { PublicRequestForm } from '@fsm/contracts';
import { apiGet } from '@/lib/api';
import { PublicRequestFormView } from './public-form';

export const metadata: Metadata = { title: 'Request service', robots: { index: false } };

/** REQ-004 hosted form; no sign-in. Unknown or disabled tokens get a neutral message. */
export default async function PublicRequestPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const { body } = await apiGet<PublicRequestForm>(
    `/public/request-forms/${encodeURIComponent(token)}`,
  );
  return (
    <main id="main" className="flex min-h-dvh justify-center px-4 py-10">
      <div className="w-full max-w-xl">
        {body ? (
          <>
            <header className="mb-6 flex items-center gap-3">
              {body.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- short-lived presigned URL
                <img src={body.logoUrl} alt="" className="max-h-12 max-w-40 object-contain" />
              ) : null}
              <h1 className="text-title font-semibold">
                Request service from {body.organizationName}
              </h1>
            </header>
            {body.introText ? (
              <p className="mb-6 text-body text-secondary">{body.introText}</p>
            ) : null}
            <PublicRequestFormView token={token} organizationName={body.organizationName} />
          </>
        ) : (
          <div className="rounded-lg border border-border bg-surface p-6">
            <h1 className="text-title-sm font-semibold">This form is not available</h1>
            <p className="mt-2 text-body text-secondary">
              The link may be out of date. Please contact the business directly.
            </p>
          </div>
        )}
      </div>
    </main>
  );
}
