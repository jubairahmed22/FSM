import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { QuoteDocument } from '@fsm/contracts';
import { PageHeader } from '@fsm/design-system';
import { PdfDownload } from '@/components/pdf-download';
import { QuoteDocumentView } from '@/components/quote-document';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';

export const metadata: Metadata = { title: 'Quote revision' };

/** C-1: an issued revision exactly as the customer received it. */
export default async function QuoteRevisionPage({
  params,
}: {
  params: Promise<{ quoteId: string; revision: string }>;
}) {
  const { quoteId, revision } = await params;
  const me = await requireMe(`/app/quotes/${quoteId}/revisions/${revision}`);
  const organization = await requireActiveOrganization(me);
  if (!/^\d{1,6}$/.test(revision)) notFound();
  const { body } = await apiGet<QuoteDocument>(
    `/quotes/${quoteId}/revisions/${revision}`,
    organization.id,
  );
  if (!body) notFound();
  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href={`/app/quotes/${quoteId}`} className="text-brand underline">
          Back to {body.number}
        </Link>
      </nav>
      <PageHeader
        actions={
          <PdfDownload
            path={`/api/v1/quotes/${quoteId}/revisions/${body.revision}/pdf`}
            organizationId={organization.id}
          />
        }
        title={`${body.number} · revision ${body.revision}`}
        description="Issued revisions never change."
      />
      <div className="max-w-4xl">
        <QuoteDocumentView document={body} />
      </div>
    </>
  );
}
