import { expect, test, type Page } from '@playwright/test';
import { png } from './images';
import { ORIGIN, signUpWithOrganization } from './session';

async function api<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as T;
}

test.describe('[VIS-010] logo watermark', () => {
  test('a manager places the logo and staff send watermarked copies and reports', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const user = await signUpWithOrganization(page, 'Mark Roofing');
    const org = user.organization.id;

    // Upload a logo, then place it.
    await page.goto('/app/settings/business');
    await expect(page.getByTestId('watermark-no-logo')).toBeVisible();
    // The page is server-rendered: a file chosen before it hydrates is ignored, so choose again
    // until the logo shows. A second upload only replaces the first.
    const logo = page.getByRole('img', { name: 'Current logo' });
    await expect(async () => {
      if (!(await logo.isVisible())) {
        await page
          .locator('input[type="file"]')
          .setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png(120, 40) });
      }
      await expect(logo).toBeVisible({ timeout: 4_000 });
    }).toPass({ timeout: 30_000 });
    await page.reload();
    const section = page.getByRole('region', { name: 'Logo watermark' });
    await expect(section.getByTestId('watermark-no-logo')).toHaveCount(0);
    await section.getByLabel('Position').selectOption('top_left');
    await section.getByLabel('Logo width (% of the photo)').fill('25');
    await section.getByLabel('Opacity (%)').fill('60');
    await section.getByRole('button', { name: 'Save watermark' }).click();
    await expect(page.getByText('Watermark saved.')).toBeVisible();
    await expect(section.getByRole('img', { name: 'Logo as it will appear' })).toHaveCSS(
      'opacity',
      '0.6',
    );
    await page.reload();
    await expect(section.getByLabel('Position')).toHaveValue('top_left');

    // A processed photo can be saved with the logo; the plain original stays available.
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Wanda',
      lastName: 'Mark',
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '3 Slate Rd',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await api<{ id: string; project: { id: string } }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Slate repair',
    });
    await page.goto(`/app/projects/${job.project.id}`);
    await page
      .getByTestId('media-file-input')
      .setInputFiles([{ name: 'slates.png', mimeType: 'image/png', buffer: png(96, 64) }]);
    const tile = page.getByRole('button', { name: /Open slates\.png/ });
    await expect(tile.locator('img')).toBeVisible({ timeout: 20_000 });
    await tile.click();
    const viewer = page.getByRole('dialog', { name: 'slates.png' });
    await expect(viewer.getByRole('button', { name: 'Download original' })).toBeVisible();
    const downloading = page.waitForEvent('download');
    await viewer.getByRole('button', { name: 'Download with logo' }).click();
    expect((await downloading).suggestedFilename()).toBe('slates-watermarked.jpg');
    await viewer.getByText('History', { exact: true }).click();
    await expect(viewer.getByTestId('media-history-entry').first()).toContainText(
      'Downloaded a copy with the logo',
    );
    await page.keyboard.press('Escape');

    // A report with the watermark turned on renders with the logo on its photos.
    const reports = page.getByRole('region', { name: 'Photo reports' });
    await reports.getByRole('button', { name: 'New report' }).click();
    const create = page.getByRole('dialog', { name: 'New photo report' });
    await create.getByLabel('Title').fill('Slate repair photos');
    await create.getByRole('button', { name: 'Create and add photos' }).click();
    await page.getByRole('button', { name: 'Add photos' }).click();
    const picker = page.getByRole('dialog', { name: 'Add photos to the report' });
    await picker.getByRole('checkbox', { name: 'slates.png' }).check();
    await picker.getByRole('button', { name: 'Add photos' }).click();
    await page.getByLabel(/Put the company logo on every photo/).check();
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Report saved.')).toBeVisible();
    await page.getByRole('button', { name: 'Generate revision' }).click();
    const revision = page.getByTestId('report-revision').first();
    await expect(revision).toContainText('Awaiting approval', { timeout: 30_000 });

    // A gallery shared with the logo shows the worker-made copies only.
    await page.goto(`/app/projects/${job.project.id}`);
    const links = page.getByRole('region', { name: 'Customer links' });
    await links.getByRole('button', { name: 'Share photos' }).click();
    const choose = page.getByRole('dialog', { name: 'Choose photos to share' });
    await choose.getByRole('checkbox', { name: 'slates.png' }).check();
    await choose.getByRole('button', { name: 'Next' }).click();
    const share = page.getByRole('dialog', { name: 'Share 1 photo' });
    await share.getByRole('checkbox', { name: 'Show our logo on the photos' }).check();
    await share.getByRole('button', { name: 'Create link' }).click();
    const galleryUrl = new URL(await page.getByTestId('share-url').inputValue());
    await page.getByRole('button', { name: 'Done' }).click();

    const visitorContext = await browser.newContext();
    const visitor = await visitorContext.newPage();
    await expect(async () => {
      await visitor.goto(galleryUrl.pathname + galleryUrl.hash);
      await expect(visitor.getByTestId('shared-photo').locator('img')).toBeVisible({
        timeout: 2_000,
      });
    }).toPass({ timeout: 30_000 });
    await expect(visitor.getByText(/still being prepared/)).toHaveCount(0);
    await visitorContext.close();

    await page.reload();
    await expect(
      page.getByRole('region', { name: 'Customer links' }).getByTestId('share-watermark'),
    ).toHaveText('With logo');
  });
});
