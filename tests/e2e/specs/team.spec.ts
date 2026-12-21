import { expect, test } from './test';
import { expectNoA11yViolations } from './a11y';
import { invitationLinkFor } from './outbox';
import { signUpWithOrganization, uniqueSuffix } from './session';

test.describe('[ORG-003] team invitations', () => {
  test('an owner invites a dispatcher who creates an account and joins', async ({ browser }) => {
    const ownerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const owner = await signUpWithOrganization(ownerPage, 'Invite Plumbing');

    await ownerPage.goto('/app/team');
    await expect(ownerPage.getByRole('heading', { level: 1, name: 'Team' })).toBeVisible();
    await expectNoA11yViolations(ownerPage);

    const email = `dana-${uniqueSuffix()}@e2e.fsm.test`;
    await ownerPage.getByLabel('Email').fill(email);
    // Owners can grant every role, including Owner.
    await ownerPage.getByLabel('Role', { exact: true }).selectOption({ label: 'Dispatcher' });
    await ownerPage.getByRole('button', { name: 'Send invitation' }).click();
    await expect(
      ownerPage.getByRole('status').filter({ hasText: `Invitation sent to ${email}` }),
    ).toBeVisible();
    await expect(ownerPage.getByTestId('invitation-row').filter({ hasText: email })).toContainText(
      'Dispatcher',
    );

    const hash = await invitationLinkFor(email);

    // The invitee opens the emailed link in a fresh browser.
    const inviteeContext = await browser.newContext();
    const invitee = await inviteeContext.newPage();
    await invitee.goto(`/invite${hash}`);
    await expect(invitee.getByRole('heading', { name: 'Join Invite Plumbing' })).toBeVisible();
    // The token is removed from the address bar once read.
    await expect(invitee).toHaveURL(/\/invite$/);
    await expectNoA11yViolations(invitee);

    await invitee.getByRole('link', { name: 'Create an account to join' }).click();
    await expect(invitee.getByLabel('Email')).toHaveValue(email);
    await invitee.getByLabel('Your name').fill('Dana Dispatcher');
    await invitee.getByLabel('Password').fill('a-long-enough-password');
    await invitee.getByRole('button', { name: 'Create account' }).click();

    await expect(invitee).toHaveURL(/\/invite$/);
    await invitee.getByRole('button', { name: 'Accept and join' }).click();
    await expect(invitee).toHaveURL(/\/app\/overview$/);
    await expect(invitee.getByTestId('org-switcher')).toHaveValue(owner.organization.id);

    await ownerPage.reload();
    await expect(ownerPage.getByRole('table')).toContainText('Dana Dispatcher');
    await expect(ownerPage.getByTestId('invitation-row')).toHaveCount(0);

    await ownerContext.close();
    await inviteeContext.close();
  });

  test('an owner can revoke an invitation and its link stops working', async ({
    page,
    browser,
  }) => {
    await signUpWithOrganization(page);
    await page.goto('/app/team');
    const email = `revoked-${uniqueSuffix()}@e2e.fsm.test`;
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Role', { exact: true }).selectOption({ label: 'Technician' });
    await page.getByRole('button', { name: 'Send invitation' }).click();
    const row = page.getByTestId('invitation-row').filter({ hasText: email });
    await expect(row).toBeVisible();

    await row.getByRole('button', { name: /Revoke/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click();
    await expect(row).toHaveCount(0);

    const hash = await invitationLinkFor(email);
    const other = await browser.newPage();
    await other.goto(`/invite${hash}`);
    await expect(other.getByRole('alert').filter({ hasText: 'no longer valid' })).toBeVisible();
    await other.close();
  });
});

test.describe('[PRD 5.3] team access changes', () => {
  test('an owner changes a member’s role and deactivates them', async ({ browser }) => {
    const ownerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    await signUpWithOrganization(ownerPage, 'Access Co');

    const email = `member-${uniqueSuffix()}@e2e.fsm.test`;
    await ownerPage.goto('/app/team');
    await ownerPage.getByLabel('Email').fill(email);
    await ownerPage.getByLabel('Role', { exact: true }).selectOption({ label: 'Technician' });
    await ownerPage.getByRole('button', { name: 'Send invitation' }).click();
    await expect(ownerPage.getByTestId('invitation-row').filter({ hasText: email })).toBeVisible();

    const memberContext = await browser.newContext();
    const member = await memberContext.newPage();
    const res = await member.request.post('/api/auth/sign-up/email', {
      headers: { origin: 'http://localhost:3000' },
      data: { name: 'Mo Member', email, password: 'a-long-enough-password' },
    });
    expect(res.ok()).toBe(true);
    await member.goto(`/invite${await invitationLinkFor(email)}`);
    await member.getByRole('button', { name: 'Accept and join' }).click();
    // A technician starts in the field app (PRD 14.1).
    await expect(member).toHaveURL(/\/field\/today$/);

    await ownerPage.reload();
    await ownerPage.getByLabel('Role for Mo Member').selectOption({ label: 'Dispatcher' });
    await expect(
      ownerPage
        .getByRole('row', { name: /Mo Member/ })
        .getByRole('cell')
        .nth(1),
    ).toHaveText('Dispatcher');

    await ownerPage.getByRole('button', { name: 'Deactivate Mo Member' }).click();
    await ownerPage.getByRole('dialog').getByRole('button', { name: 'Deactivate' }).click();
    await expect(ownerPage.getByRole('row', { name: /Mo Member/ })).toContainText('Deactivated');

    // The member's next page load no longer has the workspace.
    await member.goto('/app/overview');
    await expect(member).toHaveURL(/\/onboarding$/);

    await ownerContext.close();
    await memberContext.close();
  });
});
