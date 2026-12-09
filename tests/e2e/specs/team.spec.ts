import { expect, test } from '@playwright/test';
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
    await ownerPage.getByLabel('Role').selectOption({ label: 'Dispatcher' });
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
    await page.getByLabel('Role').selectOption({ label: 'Technician' });
    await page.getByRole('button', { name: 'Send invitation' }).click();
    const row = page.getByTestId('invitation-row').filter({ hasText: email });
    await expect(row).toBeVisible();

    page.once('dialog', (dialog) => void dialog.accept());
    await row.getByRole('button', { name: /Revoke/ }).click();
    await expect(row).toHaveCount(0);

    const hash = await invitationLinkFor(email);
    const other = await browser.newPage();
    await other.goto(`/invite${hash}`);
    await expect(other.getByRole('alert').filter({ hasText: 'no longer valid' })).toBeVisible();
    await other.close();
  });
});
