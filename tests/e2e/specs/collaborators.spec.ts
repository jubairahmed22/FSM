import { expect, test, type Page } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { png } from './images';
import { collaboratorLinkFor } from './outbox';
import { ORIGIN, signUpWithOrganization, uniqueSuffix } from './session';

async function api<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as T;
}

test.describe('[VIS-020] external project collaborators', () => {
  test('an owner invites a partner who views photos, comments and uploads until removed', async ({
    browser,
  }) => {
    const ownerContext = await browser.newContext();
    const owner = await ownerContext.newPage();
    const user = await signUpWithOrganization(owner, 'Partner Roofing');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(owner, org, '/customers', {
      customerType: 'individual',
      firstName: 'Ira',
      lastName: 'Insured',
    });
    const project = await api<{ id: string }>(owner, org, '/projects', {
      name: 'Storm damage claim',
      customerId: customer.id,
    });

    await owner.goto(`/app/projects/${project.id}`);
    await owner
      .getByTestId('media-file-input')
      .setInputFiles([{ name: 'ridge.png', mimeType: 'image/png', buffer: png(80, 60) }]);
    await expect(owner.getByRole('button', { name: /Open ridge\.png/ }).locator('img')).toBeVisible(
      { timeout: 20_000 },
    );

    // Invite an adjuster with both capabilities.
    const email = `adjuster-${uniqueSuffix()}@e2e.fsm.test`;
    const panel = owner.getByRole('region', { name: 'Outside collaborators' });
    await expect(panel).toContainText('Nobody outside your team has access');
    await panel.getByRole('button', { name: 'Invite' }).click();
    const dialog = owner.getByRole('dialog', { name: 'Invite an outside collaborator' });
    await dialog.getByLabel('Name').fill('Ada Adjuster');
    await dialog.getByLabel('Email').fill(email);
    await dialog.getByRole('checkbox', { name: 'Add photos' }).check();
    await dialog.getByRole('checkbox', { name: 'Read and write comments' }).check();
    await expectNoA11yViolations(owner);
    await dialog.getByRole('button', { name: 'Send invitation' }).click();
    await expect(owner.getByText(`Invitation sent to ${email}.`)).toBeVisible();
    await expect(panel.getByLabel('Invitation link')).toHaveValue(/\/collaborate\/accept#/);
    const row = panel.getByTestId('collaborator').filter({ hasText: 'Ada Adjuster' });
    await expect(row).toContainText('Invited');
    await expect(row).toContainText('View photos · Add photos · Read and write comments');

    // The adjuster opens the emailed link in a fresh browser and creates an account.
    const hash = await collaboratorLinkFor(email);
    const partnerContext = await browser.newContext();
    const partner = await partnerContext.newPage();
    await partner.goto(`/collaborate/accept${hash}`);
    await expect(partner.getByRole('heading', { name: 'Storm damage claim' })).toBeVisible();
    await expect(partner).toHaveURL(/\/collaborate\/accept$/);
    await expectNoA11yViolations(partner);
    await partner.getByRole('link', { name: 'Create an account to continue' }).click();
    await expect(partner.getByLabel('Email')).toHaveValue(email);
    await partner.getByLabel('Your name').fill('Ada Adjuster');
    await partner.getByLabel('Password').fill('a-long-enough-password');
    await partner.getByRole('button', { name: 'Create account' }).click();
    await expect(partner).toHaveURL(/\/collaborate\/accept$/);
    await partner.getByRole('button', { name: 'Accept and open the project' }).click();

    await expect(
      partner.getByRole('heading', { level: 1, name: 'Storm damage claim' }),
    ).toBeVisible();
    await expect(partner.getByText('Shared by Partner Roofing')).toBeVisible();
    // The partner's own choice about emails for new team comments, kept across visits.
    const emails = partner.getByRole('checkbox', { name: /Email me when the team comments/ });
    await expect(emails).toBeChecked();
    await emails.uncheck();
    await expect(emails).not.toBeChecked();
    await expect(emails).toBeEnabled();
    await partner.reload();
    await expect(
      partner.getByRole('checkbox', { name: /Email me when the team comments/ }),
    ).not.toBeChecked();
    const photo = partner.getByTestId('collaboration-photo').first();
    await expect(photo.locator('img')).toBeVisible();
    await expectNoA11yViolations(partner);

    // Comment on the team's photo.
    await photo.click();
    await expect(partner.getByText('No comments yet.')).toBeVisible();
    await partner.getByLabel('Write a comment').fill('Ridge cap damage confirmed.');
    await partner.getByRole('button', { name: 'Post comment' }).click();
    await expect(partner.getByTestId('collaboration-comments')).toContainText(
      'Ridge cap damage confirmed.',
    );

    // Add a photo; it shows once the worker has processed it.
    await partner
      .locator('#collaboration-upload')
      .setInputFiles([{ name: 'gutter.png', mimeType: 'image/png', buffer: png(72, 54) }]);
    await expect(partner.getByTestId('collaboration-photo')).toHaveCount(2);
    await expect(partner.getByTestId('collaboration-photo').locator('img')).toHaveCount(2, {
      timeout: 25_000,
    });

    // The team sees both, attributed, and the collaborator as active.
    await owner.reload();
    await expect(owner.getByRole('button', { name: /Open gutter\.png/ })).toBeVisible();
    const comment = owner.getByTestId('comment').filter({ hasText: 'Ridge cap damage confirmed.' });
    await expect(comment).toContainText('Ada Adjuster');
    await expect(comment).toContainText('External collaborator');
    await expect(row).toContainText('Active');

    // Removing them takes effect on their next request.
    await row.getByRole('button', { name: 'Remove Ada Adjuster' }).click();
    await owner.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await expect(owner.getByText('Ada Adjuster removed.')).toBeVisible();
    await expect(panel.getByTestId('collaborator')).toHaveCount(0);

    await partner.reload();
    await expect(partner.getByRole('heading', { name: 'Project not available' })).toBeVisible();
    await partner.goto('/collaborate');
    await expect(partner.getByText('No projects are shared with you at the moment.')).toBeVisible();

    await ownerContext.close();
    await partnerContext.close();
  });
});
