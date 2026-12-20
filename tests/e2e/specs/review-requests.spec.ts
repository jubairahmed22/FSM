import { expect, test, type Page } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { ORIGIN, signUpWithOrganization } from './session';

async function api<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.ok(), await res.text()).toBe(true);
  return (await res.json()) as T;
}

test.describe('[VIS-030] review requests', () => {
  test('an owner sets the review link and asks a customer once after a completed job', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Honest Fencing');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Rey',
      lastName: 'Fence',
      email: 'rey.fence@example.test',
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '8 Picket Way',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await api<{ id: string; version: number }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'New fence',
    });
    await api(page, org, `/jobs/${job.id}/complete`, { version: job.version });

    // Without a review link the job page says where to add one.
    await page.goto(`/app/jobs/${job.id}`);
    const panel = page.getByTestId('review-request');
    await expect(panel).toContainText('Add your review page link');
    await expect(panel.getByRole('button', { name: 'Ask for a review' })).toBeDisabled();
    await panel.getByRole('link', { name: 'Notification settings' }).click();

    const field = page.getByLabel('Review page link');
    await field.fill('http://reviews.example.test/honest');
    await page.getByRole('button', { name: 'Save review link' }).click();
    await expect(page.getByText('Use a full https:// link')).toBeVisible();
    await field.fill('https://reviews.example.test/honest');
    await page.getByRole('button', { name: 'Save review link' }).click();
    await expect(page.getByText('Review link saved.', { exact: false })).toBeVisible();
    await expectNoA11yViolations(page);

    await page.goto(`/app/jobs/${job.id}`);
    await panel.getByRole('button', { name: 'Ask for a review' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Send request' }).click();
    await expect(page.getByText('Review request on its way.')).toBeVisible();
    await expect(panel).toContainText('Asked by');
    await expect(panel).toContainText('rey.fence@example.test');
    await expect(panel.getByRole('button', { name: 'Ask for a review' })).toHaveCount(0);
    await expectNoA11yViolations(page);

    // The request shows in the customer's history.
    await page.goto(`/app/customers/${customer.id}?tab=activity`);
    await expect(page.getByText('Asked for a review').first()).toBeVisible();
  });

  test('an owner turns on automatic requests and the job page says when it goes out', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Steady Roofing');
    const org = user.organization.id;
    await page.goto('/app/settings/notifications');
    const delay = page.getByLabel('Ask automatically');
    // Needs a review link first.
    await expect(delay).toBeDisabled();
    await page.getByLabel('Review page link').fill('https://reviews.example.test/steady');
    await page.getByRole('button', { name: 'Save review link' }).click();
    await expect(page.getByText('Review link saved.', { exact: false })).toBeVisible();
    await delay.selectOption('3');
    await expect(
      page.getByText('starting with jobs completed from now on', { exact: false }),
    ).toBeVisible();
    await expectNoA11yViolations(page);

    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Ana',
      lastName: 'Roof',
      email: 'ana.roof@example.test',
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '2 Slate Lane',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await api<{ id: string; version: number }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Re-roof',
    });
    await api(page, org, `/jobs/${job.id}/complete`, { version: job.version });

    await page.goto(`/app/jobs/${job.id}`);
    const panel = page.getByTestId('review-request');
    await expect(panel).toContainText('Goes out automatically on');
    await panel.getByRole('button', { name: 'Send now' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Send request' }).click();
    await expect(panel).toContainText('Asked by');
    await expect(panel).not.toContainText('Goes out automatically');

    // Turning it off again.
    await page.goto('/app/settings/notifications');
    await page.getByLabel('Ask automatically').selectOption('');
    await expect(page.getByText('Automatic review requests are off.')).toBeVisible();
  });
});
