import type { Metadata } from 'next';
import type { BusinessSettings, PaymentAccount, WatermarkProfile } from '@fsm/contracts';
import { PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { Suspense } from 'react';
import { BusinessSettingsForm } from './business-settings-form';
import { PaymentAccountPanel } from './payment-account';
import { WatermarkSettings } from './watermark-settings';

export const metadata: Metadata = { title: 'Business settings' };

export default async function BusinessSettingsPage() {
  const me = await requireMe('/app/settings/business');
  const organization = await requireActiveOrganization(me);
  const canManage = organization.membership.permissions.includes('organization.settings.manage');
  const [{ body }, { body: watermark }, { body: paymentAccount }] = await Promise.all([
    apiGet<BusinessSettings>('/settings/business', organization.id),
    apiGet<WatermarkProfile>('/settings/branding/watermark', organization.id),
    canManage
      ? apiGet<PaymentAccount>('/payment-account', organization.id)
      : Promise.resolve({ body: null }),
  ]);

  return (
    <>
      <PageHeader
        title="Business settings"
        description="Hours, contact details and formats used across scheduling, quotes and invoices."
      />
      {body ? (
        <div className="grid gap-6">
          <BusinessSettingsForm
            organizationId={organization.id}
            initial={body}
            canManage={canManage}
          />
          {paymentAccount?.required ? (
            <Suspense>
              <PaymentAccountPanel
                organizationId={organization.id}
                initial={paymentAccount}
                canManage={canManage}
              />
            </Suspense>
          ) : null}
          {watermark ? (
            <WatermarkSettings
              organizationId={organization.id}
              initial={watermark}
              logoUrl={body.logoUrl}
              canManage={canManage}
            />
          ) : null}
        </div>
      ) : (
        <p role="alert" className="text-danger">
          Settings could not be loaded. Reload the page to try again.
        </p>
      )}
    </>
  );
}
