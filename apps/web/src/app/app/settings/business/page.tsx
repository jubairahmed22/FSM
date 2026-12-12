import type { Metadata } from 'next';
import type { BusinessSettings, WatermarkProfile } from '@fsm/contracts';
import { PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { BusinessSettingsForm } from './business-settings-form';
import { WatermarkSettings } from './watermark-settings';

export const metadata: Metadata = { title: 'Business settings' };

export default async function BusinessSettingsPage() {
  const me = await requireMe('/app/settings/business');
  const organization = await requireActiveOrganization(me);
  const [{ body }, { body: watermark }] = await Promise.all([
    apiGet<BusinessSettings>('/settings/business', organization.id),
    apiGet<WatermarkProfile>('/settings/branding/watermark', organization.id),
  ]);
  const canManage = organization.membership.permissions.includes('organization.settings.manage');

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
