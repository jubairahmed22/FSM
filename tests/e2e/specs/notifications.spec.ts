import { expect, test } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { signUpWithOrganization } from './session';

test.describe('[NOT-001][NOT-002] notification settings and delivery log', () => {
  test('a member chooses their emails; an owner switches on customer emails and checks delivery', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await signUpWithOrganization(page, 'Notify Heating');
    await page.goto('/app/settings/business');
    await page
      .getByRole('navigation', { name: 'Settings' })
      .getByRole('link', { name: 'Notifications' })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible();
    await expectNoA11yViolations(page);

    // My notifications: on by default, saved as soon as they change.
    const responses = page.getByRole('checkbox', { name: /Quote responses/ });
    await expect(responses).toBeChecked();
    await expect(page.getByRole('checkbox', { name: /My schedule/ })).toBeChecked();
    await responses.uncheck();
    await expect(page.getByText('Emails turned off.')).toBeVisible();

    // Customer visit emails start off.
    const customers = page.getByRole('checkbox', { name: /Email customers about their visits/ });
    await expect(customers).not.toBeChecked();
    await customers.check();
    await expect(page.getByText('Customers will be emailed about their visits.')).toBeVisible();

    await page.reload();
    await expect(page.getByRole('checkbox', { name: /Quote responses/ })).not.toBeChecked();
    await expect(
      page.getByRole('checkbox', { name: /Email customers about their visits/ }),
    ).toBeChecked();

    // A test email is logged, and the worker records how the attempt went.
    await page.getByRole('button', { name: 'Send me a test email' }).click();
    await expect(page.getByText(/Test email on its way to/)).toBeVisible();
    const row = page.getByTestId('notification-row').first();
    await expect(row).toContainText('Test email');
    await expect(async () => {
      await page.reload();
      await expect(page.getByTestId('notification-row').first()).toContainText(/Sent|Failed/, {
        timeout: 1_000,
      });
    }).toPass({ timeout: 30_000 });
    await expectNoA11yViolations(page);

    await page
      .getByRole('navigation', { name: 'Settings' })
      .getByRole('link', { name: 'Audit log' })
      .click();
    await expect(page.getByTestId('audit-row').first()).toContainText(
      'Changed customer email settings',
    );
  });

  test('a customer who asked not to get service emails is recorded as opted out', async ({
    page,
  }) => {
    await signUpWithOrganization(page, 'Consent Plumbing');
    await page.goto('/app/customers/new');
    await page.getByLabel('First name').fill('Quiet');
    await page.getByLabel('Last name').fill('Customer');
    const consent = page.getByRole('checkbox', { name: /Send visit reminders and service emails/ });
    await expect(consent).toBeChecked();
    await consent.uncheck();
    await page.getByRole('button', { name: 'Create customer' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Quiet Customer' })).toBeVisible();
    const state = page.getByTestId('customer-service-emails');
    await expect(state).toContainText('No');
    await expect(state).toContainText('Turned off by Test Owner');
  });
});
