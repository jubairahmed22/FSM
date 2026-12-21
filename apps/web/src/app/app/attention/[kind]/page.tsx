import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { ArrowLeft, CircleCheck } from 'lucide-react';
import { ATTENTION_KINDS, type Attention, type AttentionKind } from '@fsm/contracts';
import { PageHeader } from '@fsm/design-system';
import { textLink } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { displayFormatOf } from '@/lib/format';
import { ATTENTION_COPY, AttentionGroup } from '../../overview/attention';

const isKind = (k: string): k is AttentionKind =>
  (ATTENTION_KINDS as readonly string[]).includes(k);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ kind: string }>;
}): Promise<Metadata> {
  const { kind } = await params;
  return { title: isKind(kind) ? ATTENTION_COPY[kind].title : 'Needs attention' };
}

/** Every item in one needs-attention group, oldest first. */
export default async function AttentionKindPage({ params }: { params: Promise<{ kind: string }> }) {
  await connection();
  const { kind } = await params;
  if (!isKind(kind)) notFound();
  const me = await requireMe(`/app/attention/${kind}`);
  const organization = await requireActiveOrganization(me);
  const result = await apiGet<Attention>(
    `/insights/attention?kind=${kind}&limit=100`,
    organization.id,
  );
  const copy = ATTENTION_COPY[kind];
  const group = result.body?.groups[0];

  return (
    <>
      <Link href="/app/overview" className={`${textLink} mb-2 inline-flex items-center gap-1`}>
        <ArrowLeft aria-hidden="true" className="size-4" />
        Overview
      </Link>
      <PageHeader title={copy.title} description={copy.hint} />
      {!result.body ? (
        <p role="alert" className="text-danger">
          This list could not be loaded. Reload to try again.
        </p>
      ) : !group ? (
        <p
          data-testid="attention-clear"
          className="flex items-center gap-2 rounded-lg border border-border bg-surface p-4"
        >
          <CircleCheck aria-hidden="true" className="size-5 text-success" />
          Nothing here right now.
        </p>
      ) : (
        <>
          <AttentionGroup
            group={group}
            asOf={result.body.asOf}
            locale={organization.locale}
            format={displayFormatOf(organization)}
            full
          />
          {group.count > group.items.length ? (
            <p className="mt-3 text-label text-secondary">
              Showing the oldest {group.items.length} of {group.count}. Deal with these first and
              the rest move up.
            </p>
          ) : null}
        </>
      )}
    </>
  );
}
