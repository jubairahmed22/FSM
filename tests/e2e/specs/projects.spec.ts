import { deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { ORIGIN, signUpWithOrganization } from './session';

// A 64×48 PNG, generated so the worker has real pixels to make derivatives from.
function png(width = 64, height = 48): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.concat(
    Array.from({ length: height }, (_, y) =>
      Buffer.concat([
        Buffer.from([0]),
        Buffer.from(Array.from({ length: width }, (_, x) => [x * 4, y * 5, 160]).flat()),
      ]),
    ),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function api<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as T;
}

test.describe('[VIS-001][VIS-005][VIS-011] work projects and photos', () => {
  test('a job’s project collects photos with checked uploads, details and activity', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Photo Roofing');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Pia',
      lastName: 'Photo',
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '7 Slate Rd',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await api<{ id: string; number: string }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Roof leak',
    });

    // The job links to its project.
    await page.goto(`/app/jobs/${job.id}`);
    await expect(page.getByTestId('job-media-count')).toHaveText('Nothing added yet.');
    await page.getByRole('link', { name: 'Open project' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: `${job.number} · Roof leak` }),
    ).toBeVisible();
    await expect(page.getByText('No photos yet. Take a photo or add files')).toBeVisible();

    // Upload a photo tagged "Before" and a file that only pretends to be one.
    await page.getByLabel('Category for new uploads').selectOption({ label: 'Before' });
    await page.getByTestId('media-file-input').setInputFiles([
      { name: 'north-slope.png', mimeType: 'image/png', buffer: png() },
      { name: 'not-a-photo.png', mimeType: 'image/png', buffer: Buffer.from('<html>nope</html>') },
    ]);
    const failed = page.getByTestId('upload-item').filter({ hasText: 'not-a-photo.png' });
    await expect(failed).toContainText('Failed: The file is not a supported photo, video or PDF.');
    const tile = page.getByRole('button', { name: /Open north-slope\.png/ });
    await expect(tile).toBeVisible();
    await expect(tile).toContainText('Before');
    // The worker verifies the checksum and makes a thumbnail.
    await expect(tile.locator('img')).toBeVisible({ timeout: 20_000 });
    await expect(tile.getByTestId('media-status')).toHaveCount(0);

    // The viewer edits the caption and shows device and server metadata separately.
    await tile.click();
    const viewer = page.getByRole('dialog', { name: 'north-slope.png' });
    await expect(viewer.getByText('Reported by the device')).toBeVisible();
    await expect(viewer.getByText(/SHA-256 [0-9a-f]{12}… · verified/)).toBeVisible();
    await expect(viewer.getByRole('img', { name: 'Photo north-slope.png' })).toBeVisible();
    await viewer.getByLabel('Caption').fill('North slope, cracked flashing');
    await viewer.getByRole('button', { name: 'Save details' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'North slope, cracked flashing' })).toBeVisible();
    await expectNoA11yViolations(page);
    await page.keyboard.press('Escape');

    await page.reload();
    await expect(page.getByTestId('project-counts')).toHaveText('1 photo · 0 videos · 0 files');
    const activity = page.getByTestId('project-activity');
    await expect(activity).toContainText('Test Owner edited north-slope.png');
    await expect(activity).toContainText('Test Owner uploaded north-slope.png');
    await expect(activity).toContainText('upload rejected not-a-photo.png');
    await expect(activity).toContainText('Test Owner created the job');
    await expectNoA11yViolations(page);

    await page.goto(`/app/jobs/${job.id}`);
    await expect(page.getByTestId('job-media-count')).toHaveText('1 item in the project.');
  });

  test('standalone projects are listed, created and archived', async ({ page }) => {
    const user = await signUpWithOrganization(page, 'Site Records');
    const org = user.organization.id;
    await api(page, org, '/customers', {
      customerType: 'business',
      companyName: 'Harbor Storage',
    });
    await page.goto('/app/projects');
    await expect(page.getByRole('link', { name: 'Projects', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await page.getByRole('link', { name: 'New project' }).click();
    await page.getByLabel('Project name').fill('Annual warranty inspection');
    await page.getByRole('combobox', { name: 'Customer' }).fill('Harbor');
    await page.getByRole('option', { name: /Harbor Storage/ }).click();
    await page.getByRole('button', { name: 'Create project' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Annual warranty inspection' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Archive' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
    await expect(page.getByText(/Archived on/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add files' })).toHaveCount(0);

    await page.goto('/app/projects');
    await expect(page.getByTestId('project-card')).toHaveCount(0);
    await page.getByRole('link', { name: 'Archived' }).click();
    await expect(page.getByTestId('project-card')).toHaveCount(1);
    await expectNoA11yViolations(page);
  });
});
