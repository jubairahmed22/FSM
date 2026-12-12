import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { ORIGIN, signUpWithOrganization } from './session';

const plate = readFileSync(new URL('./fixtures/rating-plate.png', import.meta.url));

async function api<T>(page: Page, organizationId: string, path: string, data?: object) {
  const headers = { origin: ORIGIN, 'x-organization-id': organizationId };
  const res = data
    ? await page.request.post(`/api/v1${path}`, { headers, data })
    : await page.request.get(`/api/v1${path}`, { headers });
  expect(res.ok(), await res.text()).toBe(true);
  return (await res.json()) as T;
}

test.describe('[VIS-008] text scanning', () => {
  test('staff scan a rating plate, correct the text and save the serial number to equipment', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const user = await signUpWithOrganization(page, 'Plate Heating');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Rhea',
      lastName: 'Plate',
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '8 Boiler Ln',
      city: 'Springfield',
      countryCode: 'US',
    });
    const boiler = await api<{ id: string }>(page, org, '/assets', {
      serviceLocationId: location.id,
      name: 'Basement boiler',
    });
    const job = await api<{ project: { id: string } }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Boiler service',
    });

    await page.goto(`/app/projects/${job.project.id}`);
    await page
      .getByTestId('media-file-input')
      .setInputFiles([{ name: 'plate.png', mimeType: 'image/png', buffer: plate }]);
    const tile = page.getByRole('button', { name: /Open plate\.png/ });
    await expect(tile.locator('img')).toBeVisible({ timeout: 20_000 });
    await tile.click();
    const viewer = page.getByRole('dialog', { name: 'plate.png' });
    const panel = viewer.getByRole('region', { name: 'Text in photo' });
    await panel.getByRole('button', { name: 'Scan for text' }).click();

    // The worker reads the plate; the values it names are offered for confirmation.
    const candidates = panel.getByTestId('text-scan-candidate');
    await expect(candidates.filter({ hasText: 'Serial number: AB12345678' })).toBeVisible({
      timeout: 60_000,
    });
    await expect(candidates.filter({ hasText: 'Model: XR-2000' })).toBeVisible();

    // A correction changes what is offered.
    const text = panel.getByLabel('Text read from the photo');
    await text.fill(((await text.inputValue()) + '\nSERIAL NO: ZZ99887766').trim());
    await panel.getByRole('button', { name: 'Save text' }).click();
    await expect(page.getByText('Text saved.')).toBeVisible();
    await expect(candidates.filter({ hasText: 'ZZ99887766' })).toBeVisible();
    await expect(panel).toContainText('corrected by');

    await candidates
      .filter({ hasText: 'Serial number: AB12345678' })
      .getByRole('button', { name: 'Save to equipment…' })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Save to equipment' });
    await expect(dialog.getByLabel('Equipment')).toHaveValue(boiler.id);
    await expect(dialog.getByTestId('fill-equipment-current')).toHaveText(
      'Currently: not recorded',
    );
    const save = dialog.getByRole('button', { name: 'Save' });
    await expect(save).toBeDisabled();
    await dialog.getByLabel('I checked this value against the photo').check();
    await save.click();
    await expect(page.getByText('Saved to Basement boiler.')).toBeVisible();

    const saved = await api<{ serialNumber: string }>(page, org, `/assets/${boiler.id}`);
    expect(saved.serialNumber).toBe('AB12345678');

    await viewer.getByText('History', { exact: true }).click();
    await expect(viewer.getByTestId('media-history-entry').first()).toContainText(
      'Saved a scanned value to equipment',
    );
  });
});
