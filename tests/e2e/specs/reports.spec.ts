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

test.describe('[VIS-021][VIS-019] photo reports and customer links', () => {
  test('a report is built, rendered, approved and shared behind a passcode', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const user = await signUpWithOrganization(page, 'Report Roofing');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Rhea',
      lastName: 'Report',
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '12 Tile St',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await api<{ id: string; project: { id: string } }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Roof repair',
    });

    // Two photos, processed by the worker.
    await page.goto(`/app/projects/${job.project.id}`);
    await page.getByTestId('media-file-input').setInputFiles([
      { name: 'ridge.png', mimeType: 'image/png', buffer: png(80, 60) },
      { name: 'valley.png', mimeType: 'image/png', buffer: png(60, 80) },
    ]);
    for (const name of ['ridge.png', 'valley.png']) {
      await expect(
        page.getByRole('button', { name: new RegExp(`Open ${name}`) }).locator('img'),
      ).toBeVisible({ timeout: 20_000 });
    }

    // Start a report from the project.
    const reports = page.getByRole('region', { name: 'Photo reports' });
    await expect(reports.getByText('No reports yet.')).toBeVisible();
    await reports.getByRole('button', { name: 'New report' }).click();
    const create = page.getByRole('dialog', { name: 'New photo report' });
    await create.getByLabel('Title').fill('Roof repair completion');
    await create.getByRole('button', { name: 'Create and add photos' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Roof repair completion' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Add photos' }).click();
    const picker = page.getByRole('dialog', { name: 'Add photos to the report' });
    await picker.getByRole('checkbox', { name: 'ridge.png' }).check();
    await picker.getByRole('checkbox', { name: 'valley.png' }).check();
    await picker.getByRole('button', { name: 'Add photos' }).click();
    await expect(page.getByTestId('report-item')).toHaveCount(2);
    await page.getByLabel('1. Photo caption').fill('Ridge rebedded');
    await page.getByLabel('Summary for the customer').fill('Ridge and valley repaired.');
    await expect(page.getByRole('button', { name: 'Generate revision' })).toBeDisabled();
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Report saved.')).toBeVisible();

    // Generate: the worker renders the PDF, then it can be approved.
    await page.getByRole('button', { name: 'Generate revision' }).click();
    const revision = page.getByTestId('report-revision').first();
    await expect(revision).toContainText('Revision 1');
    await expect(revision).toContainText('Awaiting approval', { timeout: 30_000 });
    await expectNoA11yViolations(page);
    await revision.getByRole('button', { name: 'Approve' }).click();
    await page
      .getByRole('dialog', { name: 'Approve revision 1?' })
      .getByRole('button', { name: 'Approve' })
      .click();
    await expect(revision).toContainText('Approved');
    const downloading = page.waitForEvent('download');
    await revision.getByRole('button', { name: 'Download PDF' }).click();
    expect((await downloading).suggestedFilename()).toBe('Roof-repair-completion-r1.pdf');

    // Share with a passcode; the link is shown once.
    await revision.getByRole('button', { name: 'Share with customer' }).click();
    const share = page.getByRole('dialog', { name: 'Share revision 1' });
    await share.getByLabel('Passcode (optional)').fill('roof-2026');
    await share.getByRole('button', { name: 'Create link' }).click();
    const url = await page.getByTestId('share-url').inputValue();
    expect(url).toMatch(/\/share#[\w-]{40,}$/);
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(revision).toContainText('1 active link');

    // The customer opens it without signing in.
    const customerContext = await browser.newContext();
    const visitor = await customerContext.newPage();
    const path = new URL(url).pathname + new URL(url).hash;
    await visitor.goto(path);
    await visitor.getByLabel('Passcode').fill('wrong-one');
    await visitor.getByRole('button', { name: 'Open' }).click();
    await expect(visitor.getByText('That passcode is not right.')).toBeVisible();
    await visitor.getByLabel('Passcode').fill('roof-2026');
    await visitor.getByRole('button', { name: 'Open' }).click();
    await expect(
      visitor.getByRole('heading', { level: 1, name: 'Roof repair completion' }),
    ).toBeVisible();
    await expect(visitor.getByText('Shared by Report Roofing')).toBeVisible();
    await expect(visitor.getByTestId('shared-report-item')).toHaveCount(2);
    await expect(visitor.getByText('Ridge rebedded')).toBeVisible();
    await expect(visitor.getByRole('img', { name: 'Ridge rebedded' })).toBeVisible();
    await expectNoA11yViolations(visitor);
    const customerPdf = visitor.waitForEvent('download');
    await visitor.getByRole('button', { name: 'Download PDF' }).click();
    expect((await customerPdf).suggestedFilename()).toMatch(/r1\.pdf$/);

    // The team sees the visits.
    await page.goto(`/app/projects/${job.project.id}`);
    const links = page.getByRole('region', { name: 'Customer links' });
    const row = links.getByTestId('share-link');
    await expect(row).toContainText('Roof repair completion');
    await expect(row.getByTestId('share-link-access')).toContainText('Opened 2 times');
    await row.getByRole('button', { name: 'History' }).click();
    await expect(row.getByTestId('share-link-history')).toContainText(
      /Downloaded the PDF.*Viewed.*Refused: wrong passcode/s,
    );
    await expect(
      page.getByRole('region', { name: 'Photo reports' }).getByTestId('report-row'),
    ).toContainText('Approved');

    // Photos can be shared directly, and links turned off.
    await links.getByRole('button', { name: 'Share photos' }).click();
    const choose = page.getByRole('dialog', { name: 'Choose photos to share' });
    await choose.getByRole('checkbox', { name: 'valley.png' }).check();
    await choose.getByRole('button', { name: 'Next' }).click();
    await page
      .getByRole('dialog', { name: 'Share 1 photo' })
      .getByRole('button', { name: 'Create link' })
      .click();
    const galleryUrl = new URL(await page.getByTestId('share-url').inputValue());
    await page.getByRole('button', { name: 'Done' }).click();
    await visitor.goto(galleryUrl.pathname + galleryUrl.hash);
    await expect(visitor.getByTestId('shared-photo')).toHaveCount(1);

    const galleryRow = links.getByTestId('share-link').filter({ hasText: '1 photo' });
    await galleryRow.getByRole('button', { name: 'Turn off' }).click();
    await page
      .getByRole('dialog', { name: /Turn off/ })
      .getByRole('button', { name: 'Turn off link' })
      .click();
    await expect(galleryRow).toContainText('Turned off');
    await visitor.reload();
    await expect(visitor.getByText('This link was turned off')).toBeVisible();
    await customerContext.close();
  });
});
