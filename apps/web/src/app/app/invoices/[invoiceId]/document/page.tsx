import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Invoice, InvoiceDocument } from '@fsm/contracts';
import { PageHeader } from '@fsm/design-system';
import { InvoiceDocumentView } from '@/components/invoice-document';
import { PdfDownload } from '@/components/pdf-download';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';

export const metadata: Metadata = { title: 'Invoice document' };

/** FIN-002: the issued document, or for a draft exactly what issuing would freeze. */
export default async function InvoiceDocumentPage({
  params,
}: {
  params: Promise<{ invoiceId: string }>;
}) {
  const { invoiceId } = await params;
  const me = await requireMe(`/app/invoices/${invoiceId}/document`);
  const organization = await requireActiveOrganization(me);
  const [{ body }, { body: invoice }] = await Promise.all([
    apiGet<InvoiceDocument>(`/invoices/${invoiceId}/document`, organization.id),
    apiGet<Invoice>(`/invoices/${invoiceId}`, organization.id),
  ]);
  if (!body || !invoice) notFound();
  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href={`/app/invoices/${invoiceId}`} className="text-brand underline">
          Back to {body.number}
        </Link>
      </nav>
      <PageHeader
        actions={
          <PdfDownload
            path={`/api/v1/invoices/${invoiceId}/pdf`}
            organizationId={organization.id}
          />
        }
        title={body.issued ? `${body.number} as issued` : `Preview of ${body.number}`}
        description="This is what the customer sees. Internal notes and costs are never included."
      />
      <div className="max-w-4xl">
        <InvoiceDocumentView
          document={body}
          paid={invoice.lifecycle === 'issued' ? invoice.paid : undefined}
          balance={invoice.balance}
          credited={invoice.lifecycle === 'issued' ? invoice.credited : undefined}
        />
      </div>
    </>
  );
}
