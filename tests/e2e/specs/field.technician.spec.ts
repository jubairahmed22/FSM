import { expect, test, type Page } from './test';
import { expectNoA11yViolations } from './a11y';
import { invitationLinkFor } from './outbox';
import { ORIGIN, signUpWithOrganization, uniqueSuffix } from './session';

async function post<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as T;
}

test.describe('[PRD 14.1][TEC-001] a technician’s own app', () => {
  test('a technician lands on Today, hears about a new visit, and has Jobs, Alerts and Profile', async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const ownerContext = await browser.newContext();
    const owner = await ownerContext.newPage();
    const { organization } = await signUpWithOrganization(owner, 'Thumb Heating');
    const org = organization.id;

    // The office invites a technician.
    const email = `tech-${uniqueSuffix()}@e2e.fsm.test`;
    await owner.goto('/app/team');
    await owner.getByLabel('Email').fill(email);
    await owner.getByLabel('Role', { exact: true }).selectOption({ label: 'Technician' });
    await owner.getByRole('button', { name: 'Send invitation' }).click();
    await expect(owner.getByTestId('invitation-row').filter({ hasText: email })).toBeVisible();

    const techContext = await browser.newContext({
      viewport: { width: 412, height: 915 },
      isMobile: true,
      hasTouch: true,
    });
    const tech = await techContext.newPage();
    await tech.goto(`/invite${await invitationLinkFor(email)}`);
    await tech.getByRole('link', { name: 'Create an account to join' }).click();
    await tech.getByLabel('Your name').fill('Tomi Tech');
    await tech.getByLabel('Password').fill('a-long-enough-password');
    await tech.getByRole('button', { name: 'Create account' }).click();
    await tech.getByRole('button', { name: 'Accept and join' }).click();

    // Technicians start in the field app, not the office overview.
    await expect(tech).toHaveURL(/\/field\/today$/);
    await expect(tech.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    await tech.goto('/');
    await expect(tech).toHaveURL(/\/field\/today$/);
    await tech.goto('/app/overview');
    await expect(tech).toHaveURL(/\/field\/today$/);
    const me = (await (await tech.request.get('/api/v1/me')).json()) as { user: { id: string } };

    // Every tab works; nothing is greyed out.
    const tabs = tech.getByRole('navigation', { name: 'Field' });
    for (const name of ['Today', 'Jobs', 'Alerts', 'Profile']) {
      await expect(tabs.getByRole('link', { name })).not.toHaveAttribute('aria-disabled', 'true');
    }
    await tabs.getByRole('link', { name: 'Alerts' }).click();
    await expect(tech.getByText("You're all caught up")).toBeVisible();
    await tabs.getByRole('link', { name: 'Jobs' }).click();
    await expect(tech.getByText('No jobs for you yet')).toBeVisible();
    await expect(tabs.getByRole('link', { name: 'Jobs' })).toHaveAttribute('aria-current', 'page');

    // The office books a visit for the technician three days out.
    const customer = await post<{ id: string }>(owner, org, '/customers', {
      customerType: 'individual',
      firstName: 'Avery',
      lastName: 'Attic',
    });
    const location = await post<{ id: string }>(owner, org, `/customers/${customer.id}/locations`, {
      line1: '9 Loft Lane',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await post<{ id: string; number: string }>(owner, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Boiler check',
    });
    const start = new Date(Date.now() + 3 * 86_400_000);
    start.setUTCHours(15, 0, 0, 0);
    const booked = await post<{ visits: { id: string }[] }>(owner, org, `/jobs/${job.id}/visits`, {
      startAt: start.toISOString(),
      endAt: new Date(start.getTime() + 60 * 60_000).toISOString(),
      assigneeIds: [me.user.id],
    });
    const visitId = booked.visits[0]!.id;

    // The alert shows with a count, and opens the visit.
    await tech.reload();
    await expect(tabs.getByTestId('unread-alerts')).toHaveText('1 unread');
    await expect(
      tech.getByRole('link', { name: `${job.number} Boiler check, Avery Attic` }),
    ).toBeVisible();
    await tabs.getByRole('link', { name: 'Alerts' }).click();
    const alert = tech.getByRole('link', {
      name: new RegExp(`A visit for ${job.number} Boiler check is booked`),
    });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('New:');
    await expect(tabs.getByTestId('unread-alerts')).toHaveCount(0);
    await expectNoA11yViolations(tech);
    await alert.click();
    await expect(tech).toHaveURL(new RegExp(`/field/visits/${visitId}$`));
    await expect(tech.getByRole('heading', { level: 1, name: 'Boiler check' })).toBeVisible();

    // Jobs: the job is coming up, and opens the same visit.
    await tabs.getByRole('link', { name: 'Jobs' }).click();
    await tech.getByRole('link', { name: `${job.number} Boiler check, Avery Attic` }).click();
    await expect(tech).toHaveURL(new RegExp(`/field/visits/${visitId}$`));

    // Profile: who they are, their email choices, and no way into office-only screens.
    await tabs.getByRole('link', { name: 'Profile' }).click();
    await expect(tech.getByTestId('profile-name')).toHaveText('Tomi Tech');
    await expect(tech.getByText('Technician at Thumb Heating')).toBeVisible();
    await expect(tech.getByRole('checkbox', { name: /visit/i }).first()).toBeChecked();
    await expect(tech.getByRole('link', { name: 'Open the office app' })).toHaveCount(0);
    await expectNoA11yViolations(tech);

    // If they do open the office, the menu only offers what their role allows.
    await tech.goto('/app/jobs');
    await tech.getByRole('button', { name: 'Menu' }).click();
    const menu = tech.getByRole('dialog', { name: 'Menu' });
    await expect(menu.getByRole('link', { name: 'Jobs' })).toBeVisible();
    await expect(menu.getByRole('link', { name: 'Field app' })).toBeVisible();
    for (const hidden of ['Quotes', 'Invoices', 'Schedule', 'Requests', 'Team', 'Reports']) {
      await expect(menu.getByRole('link', { name: hidden })).toHaveCount(0);
    }
    await menu.getByRole('link', { name: 'Field app' }).click();
    await expect(tech).toHaveURL(/\/field\/today$/);

    // Signing out lives on Profile.
    await tabs.getByRole('link', { name: 'Profile' }).click();
    await tech.getByRole('button', { name: 'Sign out' }).click();
    await expect(tech).toHaveURL(/\/sign-in/);

    await ownerContext.close();
    await techContext.close();
  });
});
