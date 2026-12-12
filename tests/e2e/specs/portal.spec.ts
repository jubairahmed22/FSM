import { expect, test, type Page } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { portalLinkFor } from './outbox';
import { ORIGIN, signUpWithOrganization, uniqueSuffix } from './session';

async function post<T>(page: Page, org: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': org },
    data,
  });
  expect(res.status(), await res.text()).toBeLessThan(300);
  return (await res.json()) as T;
}

test.describe('[CUS-005] customer portal', () => {
  test('the business turns the portal on; a customer signs in by email link and sees only their work', async ({
    page,
    browser,
  }) => {
    const user = await signUpWithOrganization(page, 'Portal Plumbing');
    const org = user.organization.id;
    const slug = (user.organization as unknown as { slug: string }).slug;
    const me = (await (await page.request.get('/api/v1/me')).json()) as { user: { id: string } };

    // Off by default; the owner switches it on.
    await page.goto('/app/settings/notifications');
    await page.getByLabel('Let customers sign in to the customer portal').check();
    await expect(page.getByText('Customers can now sign in to the portal.')).toBeVisible();
    await expect(page.getByRole('link', { name: `/portal/account/${slug}` })).toBeVisible();

    const email = `portal-${uniqueSuffix()}@example.test`;
    const customer = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Petra',
      lastName: 'Portal',
      email,
    });
    const other = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Otto',
      lastName: 'Other',
    });
    const book = async (customerId: string, title: string, days: number) => {
      const location = await post<{ id: string }>(page, org, `/customers/${customerId}/locations`, {
        line1: '5 Mill Lane',
        city: 'Springfield',
        countryCode: 'US',
      });
      const job = await post<{ id: string; number: string }>(page, org, '/jobs', {
        customerId,
        serviceLocationId: location.id,
        title,
      });
      const start = new Date(Date.now() + days * 86_400_000);
      start.setUTCMinutes(0, 0, 0);
      await post(page, org, `/jobs/${job.id}/visits`, {
        startAt: start.toISOString(),
        endAt: new Date(start.getTime() + 2 * 3_600_000).toISOString(),
        assigneeIds: [me.user.id],
      });
      return job;
    };
    const job = await book(customer.id, 'Water heater swap', 3);
    await book(other.id, 'Somebody else’s drain', 4);

    // The customer, on their own device.
    const device = await browser.newContext();
    const visitor = await device.newPage();
    await visitor.goto(`/portal/account/${slug}`);
    await expect(visitor.getByText('Portal Plumbing')).toBeVisible();
    await expect(visitor.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expectNoA11yViolations(visitor);
    await visitor.getByLabel('Email').fill(email.toUpperCase());
    await visitor.getByRole('button', { name: 'Email me a sign-in link' }).click();
    await expect(visitor.getByText('Check your email')).toBeVisible();

    const link = await portalLinkFor(email, slug);
    await visitor.goto(link);
    await visitor.getByRole('button', { name: 'Continue' }).click();
    await expect(visitor.getByRole('heading', { level: 1, name: 'Petra Portal' })).toBeVisible();
    await expect(visitor.getByText(`Signed in as ${email}`)).toBeVisible();
    const upcoming = visitor.getByRole('region', { name: 'Upcoming appointments' });
    await expect(upcoming.getByText('Water heater swap')).toBeVisible();
    await expect(upcoming.getByText(job.number)).toBeVisible();
    await expect(visitor.getByText('Somebody else’s drain')).toHaveCount(0);
    await expect(visitor.getByText('No completed visits yet.')).toBeVisible();
    await expectNoA11yViolations(visitor);

    // The session cookie is http-only and limited to the portal.
    const cookie = (await device.cookies()).find((c) => c.name === 'fsm_portal_session');
    expect(cookie).toMatchObject({ httpOnly: true, path: '/portal', sameSite: 'Lax' });

    await visitor.getByRole('button', { name: 'Sign out' }).click();
    await expect(visitor.getByText('You are signed out.')).toBeVisible();

    // A link works once.
    await visitor.goto(link);
    await visitor.getByRole('button', { name: 'Continue' }).click();
    await expect(
      visitor.getByText(
        'That sign-in link has expired or was already used. Ask for a new one below.',
      ),
    ).toBeVisible();
    await device.close();
  });

  test('an organization without the portal shows that it is not available', async ({ page }) => {
    const user = await signUpWithOrganization(page, 'Portal Off Plumbing');
    const slug = (user.organization as unknown as { slug: string }).slug;
    await page.goto(`/portal/account/${slug}`);
    await expect(page.getByRole('heading', { name: 'Portal not available' })).toBeVisible();
  });
});
