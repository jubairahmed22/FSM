import type { Quote, QuoteDocument } from '@fsm/contracts';
import {
  eq,
  organizations,
  organizationSettings,
  type PostalAddress,
  type Transaction,
} from '@fsm/database';
import type { ObjectStorage } from '../../storage/storage.js';

/**
 * What is stored in quote_revisions.snapshot: the document with the logo's storage key.
 * Revisions issued before date formats were snapshotted have no `dateFormat`.
 */
export type QuoteSnapshot = Omit<QuoteDocument, 'business' | 'dateFormat'> & {
  dateFormat?: QuoteDocument['dateFormat'];
  business: Omit<QuoteDocument['business'], 'logoUrl'> & { logoKey: string | null };
};

/**
 * Builds the customer-facing document from a quote's working copy (QUO-003). Preview and send
 * both use this, so the preview always matches what is issued. Internal notes and costs are
 * deliberately not copied.
 */
export async function buildQuoteSnapshot(
  tx: Transaction,
  organizationId: string,
  quote: Quote,
  revision: number | null,
): Promise<QuoteSnapshot> {
  const [org] = await tx
    .select({
      name: organizations.displayName,
      locale: organizations.locale,
      dateFormat: organizationSettings.dateFormat,
      address: organizationSettings.serviceAddress,
      contactEmail: organizationSettings.contactEmail,
      invoiceEmail: organizationSettings.invoiceEmail,
      contactPhone: organizationSettings.contactPhone,
      invoicePhone: organizationSettings.invoicePhone,
      taxRegistrationNumber: organizationSettings.taxRegistrationNumber,
      footer: organizationSettings.documentFooter,
      logoKey: organizationSettings.logoKey,
    })
    .from(organizations)
    .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
    .where(eq(organizations.id, organizationId));
  return {
    revision,
    number: quote.number,
    title: quote.title,
    currency: quote.currency,
    locale: org!.locale,
    dateFormat: org!.dateFormat,
    issueDate: quote.issueDate,
    expiryDate: quote.expiryDate,
    taxRate: quote.taxRate,
    business: {
      name: org!.name,
      address: (org!.address as PostalAddress | null) ?? null,
      email: org!.invoiceEmail ?? org!.contactEmail ?? null,
      phone: org!.invoicePhone ?? org!.contactPhone ?? null,
      taxRegistrationNumber: org!.taxRegistrationNumber ?? null,
      footer: org!.footer ?? null,
      logoKey: org!.logoKey ?? null,
    },
    customer: { name: quote.customer.name, location: quote.serviceLocation.label },
    message: quote.message,
    terms: quote.terms,
    lines: quote.lines.map((l) => ({
      itemType: l.itemType,
      name: l.name,
      description: l.description,
      unit: l.unit,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      taxTreatment: l.taxTreatment,
      optional: l.optional,
      lineTotal: l.lineTotal,
    })),
    deposit: quote.deposit,
    totals: quote.totals,
  };
}

/** Swaps the stored logo key for a short-lived download URL. */
export async function presentQuoteDocument(
  snapshot: QuoteSnapshot,
  storage: ObjectStorage,
): Promise<QuoteDocument> {
  const { logoKey, ...business } = snapshot.business;
  let logoUrl: string | null = null;
  if (logoKey) {
    // The logo may have been replaced since; a missing object just means no logo.
    logoUrl = (await storage.head(logoKey)) ? await storage.presignDownload(logoKey) : null;
  }
  return {
    ...snapshot,
    dateFormat: snapshot.dateFormat ?? 'locale',
    business: { ...business, logoUrl },
  };
}
