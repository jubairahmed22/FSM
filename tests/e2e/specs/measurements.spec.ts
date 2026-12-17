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

test.describe('[VIS-028] project measurements with method and device', () => {
  test('a measurement is recorded with its method, corrected and archived', async ({ page }) => {
    test.setTimeout(90_000);
    const user = await signUpWithOrganization(page, 'Measured Mile Flooring');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Lena',
      lastName: 'Length',
    });
    const project = await api<{ id: string }>(page, org, '/projects', {
      name: 'Hall floor',
      customerId: customer.id,
    });

    await page.goto(`/app/projects/${project.id}`);
    const panel = page.getByRole('region', { name: 'Measurements' });
    await expect(panel.getByText('not certified survey data')).toBeVisible();
    // Headless Chromium has no AR: the panel offers the manual fallback.
    await expect(
      panel.getByText('This browser cannot take LiDAR or AR measurements.'),
    ).toBeVisible();
    await expect(panel.getByText('No measurements yet.')).toBeVisible();

    await panel.getByRole('button', { name: 'Add measurement' }).click();
    await panel.getByLabel('What was measured').fill('Hall floor area');
    await panel.getByLabel('Value').fill('11.75');
    await panel.getByLabel('Unit').selectOption('m2');
    await panel.getByLabel('How it was measured').selectOption('lidar_scan');
    await panel.getByRole('button', { name: 'Save measurement' }).click();
    await expect(panel.getByText('Name the device that took this measurement')).toBeVisible();

    await panel.getByLabel('Device').fill('iPad Pro');
    await panel.getByRole('button', { name: 'Save measurement' }).click();
    await expect(page.getByText('Measurement recorded')).toBeVisible();
    await expect(panel.getByText('11.75 m² · LiDAR scan (imported) (iPad Pro)')).toBeVisible();

    await panel.getByRole('button', { name: 'Edit Hall floor area' }).click();
    await panel.getByLabel('Value').fill('12');
    await panel.getByRole('button', { name: 'Save measurement' }).click();
    await expect(panel.getByText('12 m² · LiDAR scan (imported) (iPad Pro)')).toBeVisible();

    await panel.getByRole('button', { name: 'Archive Hall floor area' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
    await expect(panel.getByText('No measurements yet.')).toBeVisible();

    await page.reload();
    await expect(page.getByText('Archived a measurement').first()).toBeVisible();

    // A 3D scan exported from a scanning app is uploaded and linked as the source.
    await page.getByTestId('media-file-input').setInputFiles([
      {
        name: 'hall.ply',
        mimeType: '',
        buffer: Buffer.from('ply\nformat ascii 1.0\nelement vertex 1\nend_header\n0 0 0\n'),
      },
    ]);
    await expect(page.getByRole('button', { name: /Open hall\.ply/ })).toBeVisible();
    await page.reload();
    await panel.getByRole('button', { name: 'Add measurement' }).click();
    await panel.getByLabel('What was measured').fill('Hall length');
    await panel.getByLabel('Value').fill('6.2');
    await panel.getByLabel('Source file (optional)').selectOption({ label: 'hall.ply' });
    await panel.getByRole('button', { name: 'Save measurement' }).click();
    await expect(panel.getByText('from hall.ply')).toBeVisible();
  });
});
