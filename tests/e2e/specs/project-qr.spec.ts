import { expect, test, type Page } from '@playwright/test';
import { ORIGIN, signUpWithOrganization } from './session';

async function api<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.status(), await res.text()).toBeLessThan(300);
  return (await res.json()) as T;
}

test.describe('[VIS-026] project QR code', () => {
  test('an office user prints a code; scanning opens the project and old codes stop', async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000);
    const user = await signUpWithOrganization(page, 'Quick Response Roofing');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Rita',
      lastName: 'Scan',
    });
    const project = await api<{ id: string; version: number }>(page, org, '/projects', {
      name: 'Gutter survey',
      customerId: customer.id,
    });

    await page.goto(`/app/projects/${project.id}`);
    const panel = page.getByRole('region', { name: 'QR code' });
    await expect(panel.getByText('No QR code yet.')).toBeVisible();
    await panel.getByRole('button', { name: 'Make QR code' }).click();
    await expect(page.getByText('QR code made.')).toBeVisible();
    await expect(panel.getByRole('img', { name: 'QR code that opens this project' })).toBeVisible();
    const first = (await panel.getByTestId('qr-url').textContent())!.trim();
    expect(first).toMatch(/\/q\/[A-Za-z0-9_-]{22}$/);

    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Download label PDF' }).click();
    expect((await download).suggestedFilename()).toBe('gutter-survey-qr-code.pdf');

    // Scanning while signed in lands on the project.
    await page.goto(new URL(first).pathname);
    await expect(page).toHaveURL(`/app/projects/${project.id}`);

    // Signed out, the scan asks for sign-in and comes back to the code.
    const stranger = await browser.newContext();
    const anon = await stranger.newPage();
    await anon.goto(new URL(first).pathname);
    await expect(anon).toHaveURL(/\/sign-in\?next=%2Fq%2F/);
    await stranger.close();

    // Replacing the code turns the printed one off.
    await panel.getByRole('button', { name: 'Replace code' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Replace code' }).click();
    await expect(page.getByText('QR code replaced.')).toBeVisible();
    const second = (await panel.getByTestId('qr-url').textContent())!.trim();
    expect(second).not.toBe(first);
    await page.goto(new URL(first).pathname);
    await expect(page.getByTestId('qr-revoked')).toBeVisible();

    // An archived project is announced rather than opened.
    await api(page, org, `/projects/${project.id}/archive`, { version: project.version });
    await page.goto(new URL(second).pathname);
    await expect(page.getByTestId('qr-archived')).toBeVisible();
    await page.getByRole('link', { name: 'View the archived project' }).click();
    await expect(page).toHaveURL(`/app/projects/${project.id}`);
    await expect(panel.getByRole('button', { name: 'Replace code' })).toHaveCount(0);
  });
});
