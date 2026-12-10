import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { QuoteDocument } from '@fsm/contracts';
import { PageHeader } from '@fsm/design-system';
import { PdfDownload } from '@/components/pdf-download';
import { QuoteDocumentView } from '@/components/quote-document';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';

export const metadata: Metadata = { title: 'Quote preview' };

/** QUO-003: exactly what sending would issue, built by the same server code. */
export default async function QuotePreviewPage({
  params,
}: {
  params: Promise<{ quoteId: string }>;
}) {
  const { quoteId } = await params;
  const me = await requireMe(`/app/quotes/${quoteId}/preview`);
  const organization = await requireActiveOrganization(me);
  const { body } = await apiGet<QuoteDocument>(`/quotes/${quoteId}/preview`, organization.id);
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
            path={`/api/v1/quotes/${quoteId}/preview/pdf`}
            organizationId={organization.id}
          />
        }
        title={`Preview of ${body.number}`}
        description="This is what the customer will see. Internal notes and costs are never included."
      />
      <div className="max-w-4xl">
        <QuoteDocumentView document={body} />
      </div>
    </>
  );
}
