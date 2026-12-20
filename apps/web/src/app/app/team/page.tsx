import type { Metadata } from 'next';
import { CircleCheck, CircleMinus, Clock, ShieldAlert } from 'lucide-react';
import type { Branch, BusinessSettings, Invitation, Member, RoleSummary } from '@fsm/contracts';
import { DEFAULT_BUSINESS_HOURS, type BusinessDay } from '@fsm/domain';
import { EmptyState, PageHeader, StatusBadge } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { ProfileButton } from './profile-dialog';
import { InvitationActions, InviteForm, MemberActions } from './team-client';
import { formatterFor } from '@/lib/format';

export const metadata: Metadata = { title: 'Team' };

export default async function TeamPage() {
  const me = await requireMe('/app/team');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);

  if (!permissions.has('users.read')) {
    return (
      <>
        <PageHeader title="Team" />
        <EmptyState
          icon={<ShieldAlert className="size-8" />}
          title="You do not have access to the team list"
        >
          Ask an owner or admin if you need to see or invite team members.
        </EmptyState>
      </>
    );
  }

  const orgId = organization.id;
  const [members, invitations, roles, settings, branchList] = await Promise.all([
    apiGet<{ data: Member[] }>('/members', orgId),
    apiGet<{ data: Invitation[] }>('/invitations', orgId),
    apiGet<{ data: RoleSummary[] }>('/roles', orgId),
    apiGet<BusinessSettings>('/settings/business', orgId),
    apiGet<{ data: Branch[] }>('/branches', orgId),
  ]);
  // ORG-005: branch access is offered once there is more than one branch.
  const branches = (branchList.body?.data ?? []).map(({ id, name }) => ({ id, name }));
  const businessHours = (settings.body?.businessHours ?? DEFAULT_BUSINESS_HOURS) as BusinessDay[];
  const canInvite = permissions.has('users.invite');
  const canManage = permissions.has('users.manage');
  // Offer only roles the inviter could grant; the API enforces the same rule.
  const grantableRoles = (roles.body?.data ?? []).filter((r) =>
    r.permissions.every((p) => permissions.has(p)),
  );
  const fmt = formatterFor(organization);

  return (
    <>
      <PageHeader title="Team" description={`People with access to ${organization.displayName}.`} />
      <div className="grid gap-6">
        {canInvite ? (
          <section
            id="invite"
            aria-labelledby="invite-heading"
            className="rounded-lg border border-border bg-surface p-4"
          >
            <h2 id="invite-heading" className="text-title-sm font-semibold">
              Invite someone
            </h2>
            <p className="mb-3 text-label text-secondary">
              They will get an email with a link that works once and expires in 7 days.
            </p>
            <InviteForm
              organizationId={orgId}
              roles={grantableRoles.map(({ id, name }) => ({ id, name }))}
            />
          </section>
        ) : null}

        <section
          aria-labelledby="members-heading"
          className="rounded-lg border border-border bg-surface"
        >
          <h2
            id="members-heading"
            className="border-b border-border px-4 py-3 text-title-sm font-semibold"
          >
            Members ({members.body?.data.length ?? 0})
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-body">
              <thead className="text-label text-secondary">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Name
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Role
                  </th>
                  <th scope="col" className="hidden px-4 py-2 font-medium sm:table-cell">
                    Joined
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Status
                  </th>
                  {canManage ? (
                    <th scope="col" className="px-4 py-2 font-medium">
                      Change access
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {members.body?.data.map((m) => (
                  <tr key={m.id} className="border-t border-border">
                    <td className="px-4 py-2">
                      <span className="block font-medium">
                        {m.user.name}
                        {m.user.id === me.user.id ? (
                          <span className="text-secondary"> (you)</span>
                        ) : null}
                      </span>
                      <span className="block text-label text-secondary">{m.user.email}</span>
                      {m.jobTitle ? <span className="block text-label">{m.jobTitle}</span> : null}
                      {m.skills.length > 0 ? (
                        <ul
                          aria-label={`${m.user.name}'s skills`}
                          className="mt-1 flex flex-wrap gap-1"
                        >
                          {m.skills.map((skill) => (
                            <li
                              key={skill}
                              className="rounded-full border border-border bg-surface-muted px-2 text-caption"
                            >
                              {skill}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {m.workingHours ? (
                        <span className="block text-caption text-secondary">
                          Personal working hours
                        </span>
                      ) : null}
                      {m.branchScope ? (
                        <span className="block text-caption text-secondary">
                          Branches: {m.branchScope.map((b) => b.name).join(', ')}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-2">{m.role.name}</td>
                    <td className="hidden px-4 py-2 sm:table-cell">{fmt.date(m.joinedAt)}</td>
                    <td className="px-4 py-2">
                      <StatusBadge
                        tone={m.status === 'active' ? 'success' : 'neutral'}
                        icon={
                          m.status === 'active' ? (
                            <CircleCheck className="size-3.5" />
                          ) : (
                            <CircleMinus className="size-3.5" />
                          )
                        }
                      >
                        {m.status === 'active' ? 'Active' : 'Deactivated'}
                      </StatusBadge>
                    </td>
                    {canManage ? (
                      <td className="px-4 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {m.user.id === me.user.id ? null : (
                            <MemberActions
                              organizationId={orgId}
                              member={m}
                              roles={grantableRoles.map(({ id, name }) => ({ id, name }))}
                            />
                          )}
                          <ProfileButton
                            organizationId={orgId}
                            member={m}
                            businessHours={businessHours}
                            branches={branches}
                          />
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section
          aria-labelledby="invitations-heading"
          className="rounded-lg border border-border bg-surface"
        >
          <h2
            id="invitations-heading"
            className="border-b border-border px-4 py-3 text-title-sm font-semibold"
          >
            Open invitations ({invitations.body?.data.length ?? 0})
          </h2>
          {invitations.body?.data.length ? (
            <ul>
              {invitations.body.data.map((inv) => (
                <li
                  key={inv.id}
                  data-testid="invitation-row"
                  className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3 first:border-t-0"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{inv.email}</p>
                    <p className="text-label text-secondary">
                      {inv.role.name} · invited by {inv.invitedBy.name} ·{' '}
                      {inv.status === 'expired' ? 'expired' : `expires ${fmt.date(inv.expiresAt)}`}
                    </p>
                  </div>
                  {inv.status === 'expired' ? (
                    <StatusBadge tone="warning" icon={<Clock className="size-3.5" />}>
                      Expired
                    </StatusBadge>
                  ) : null}
                  {canInvite ? <InvitationActions organizationId={orgId} invitation={inv} /> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-3 text-body text-secondary">No open invitations.</p>
          )}
        </section>
      </div>
    </>
  );
}
