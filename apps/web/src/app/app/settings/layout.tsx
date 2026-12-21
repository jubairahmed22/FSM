import { requireActiveOrganization, requireMe } from '@/lib/api';
import { SettingsNav } from './settings-nav';

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const me = await requireMe('/app/settings/business');
  const organization = await requireActiveOrganization(me);
  return (
    <div className="grid gap-6">
      <SettingsNav permissions={organization.membership.permissions} />
      {children}
    </div>
  );
}
