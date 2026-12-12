'use client';

import { useRouter } from 'next/navigation';
import { PrimaryButton } from '@/components/form';
import { setActiveOrganization } from '@/lib/client-api';

/** Switch to the business that owns the scanned code, then open its project. */
export function OpenInBusiness({
  organizationId,
  href,
  name,
}: {
  organizationId: string;
  href: string;
  name: string;
}) {
  const router = useRouter();
  return (
    <PrimaryButton
      type="button"
      onClick={() => {
        setActiveOrganization(organizationId);
        router.push(href);
      }}
    >
      Switch to {name} and open
    </PrimaryButton>
  );
}
