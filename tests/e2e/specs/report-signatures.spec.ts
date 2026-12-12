import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { png } from './images';
import { ORIGIN, signUpWithOrganization } from './session';

async function call<T>(
  page: Page,
  org: string,
  method: 'GET' | 'POST',
  path: string,
  data?: object,
) {
  const res = await page.request.fetch(`/api/v1${path}`, {
    method,
    headers: { origin: ORIGIN, 'x-organization-id': org },
    data,
  });
  expect(res.status(), await res.text()).toBeLessThan(300);
  return (await res.json()) as T;
}

async function approvedReport(page: Page, business: string) {
  const user = await signUpWithOrganization(page, business);
  const org = user.organization.id;
  const customer = await call<{ id: string }>(page, org, 'POST', '/customers', {
    customerType: 'individual',
    firstName: 'Sian',
    lastName: 'Signer',
  });
  const project = await call<{ id: string }>(page, org, 'POST', '/projects', {
    name: 'Chimney repoint',
    customerId: customer.id,
  });
  await page.goto(`/app/projects/${project.id}`);
  await page
    .getByTestId('media-file-input')
    .setInputFiles([{ name: 'stack.png', mimeType: 'image/png', buffer: png() }]);
  await expect(page.getByRole('button', { name: /Open stack\.png/ }).locator('img')).toBeVisible({
    timeout: 20_000,
  });
  const media = await call<{ data: { id: string }[] }>(
    page,
    org,
    'GET',
    `/media?projectId=${project.id}`,
  );
  const report = await call<{ id: string; version: number }>(
    page,
    org,
    'POST',
    `/projects/${project.id}/reports`,
    {
      template: 'completion',
      title: 'Chimney completion',
      items: [{ kind: 'photo', mediaId: media.data[0]!.id }],
    },
  );
  await call(page, org, 'POST', `/reports/${report.id}/revisions`, { version: report.version });
  await expect
    .poll(
      async () =>
        (
          await call<{ revisions: { pdfStatus: string }[] }>(
            page,
            org,
            'GET',
            `/reports/${report.id}`,
          )
        ).revisions[0]!.pdfStatus,
      { timeout: 30_000 },
    )
    .toBe('ready');
  await call(page, org, 'POST', `/reports/${report.id}/revisions/1/approve`);

  return { org, report, project };
}

test.describe('[VIS-025] signatures on report revisions', () => {
  test('a customer signs the approved revision on screen; the record names the exact PDF', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const { org, report } = await approvedReport(page, 'Signed Sealed Roofing');
    await page.goto(`/app/reports/${report.id}`);
    const revision = page.getByTestId('report-revision').first();
    await expect(revision).toContainText('Approved');
    await expect(revision.getByRole('button', { name: 'Withdraw' })).toBeVisible();
    await revision.getByRole('button', { name: 'Get signature' }).click();

    const dialog = page.getByRole('dialog', { name: 'Sign revision 1' });
    await dialog.getByLabel('Signer’s name').fill('Sian Signer');
    await dialog.getByLabel('Purpose').selectOption({ label: 'Approve this report' });
    await expect(dialog.getByLabel('Statement the signer agrees to')).toHaveValue(
      'I have reviewed this report and approve it.',
    );
    // Without consent or a signature, nothing is saved.
    await dialog.getByRole('button', { name: 'Save signature' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'The signer must agree to sign electronically.',
    );
    await dialog.getByLabel(/I agree to sign this document electronically/).check();
    await dialog.getByRole('button', { name: 'Save signature' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Ask the signer to sign in the box.');
    await expectNoA11yViolations(page);

    const box = (await dialog.getByRole('img', { name: 'Signature box' }).boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + 20, { steps: 8 });
    await page.mouse.move(box.x + box.width - 20, box.y + box.height - 20, { steps: 8 });
    await page.mouse.up();
    await dialog.getByRole('button', { name: 'Save signature' }).click();
    await expect(page.getByText('Signature saved on revision 1.')).toBeVisible();

    // The revision shows who signed, and can no longer be withdrawn.
    await expect(revision.getByTestId('revision-signatures')).toContainText(
      'Signed by Sian Signer',
    );
    await expect(revision.getByRole('button', { name: 'Withdraw' })).toHaveCount(0);

    // The record names the SHA-256 of the PDF the customer can download.
    const pdf = await page.request.get(`/api/v1/reports/${report.id}/revisions/1/pdf`, {
      headers: { 'x-organization-id': org },
    });
    const hash = createHash('sha256')
      .update(await pdf.body())
      .digest('hex');
    await revision.getByRole('button', { name: 'View signature record' }).click();
    const record = page.getByRole('dialog', { name: 'Signatures on revision 1' });
    await expect(record.getByTestId('signature-record')).toContainText('Approve this report');
    await expect(record.getByTestId('signed-hash')).toHaveText(hash);
    await expect(record.getByRole('img', { name: 'Signature of Sian Signer' })).toBeVisible();
    await record.getByRole('button', { name: 'Close' }).click();
  });

  test('a customer signs remotely through a link that asks for a signature', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const { report, project } = await approvedReport(page, 'Remote Sign Roofing');
    await page.goto(`/app/reports/${report.id}`);
    const revision = page.getByTestId('report-revision').first();
    await revision.getByRole('button', { name: 'Share with customer' }).click();
    const share = page.getByRole('dialog', { name: 'Share revision 1' });
    await share.getByLabel('Ask the customer to sign').selectOption({
      label: 'Accept the work as complete',
    });
    await share.getByRole('button', { name: 'Create link' }).click();
    const url = await page.getByTestId('share-url').inputValue();
    await page.getByRole('button', { name: 'Done' }).click();

    const visitor = await browser.newContext();
    const anon = await visitor.newPage();
    await anon.goto(new URL(url).pathname + new URL(url).hash);
    const box = anon.getByTestId('remote-signature');
    await expect(box.getByRole('heading', { name: 'Accept the work as complete' })).toBeVisible();
    await expect(box).toContainText('I accept the work shown in this report as complete.');
    await box.getByLabel('Your full name').fill('Sian Signer');
    await box.getByRole('button', { name: 'Sign report' }).click();
    await expect(box.getByRole('alert')).toHaveText('Agree to sign electronically first.');
    await box.getByLabel(/I agree to sign this document electronically/).check();
    const pad = (await box.getByRole('img', { name: 'Signature box' }).boundingBox())!;
    await anon.mouse.move(pad.x + 20, pad.y + 40);
    await anon.mouse.down();
    await anon.mouse.move(pad.x + pad.width - 30, pad.y + pad.height - 30, { steps: 10 });
    await anon.mouse.up();
    await expectNoA11yViolations(anon);
    await box.getByRole('button', { name: 'Sign report' }).click();
    await expect(box.getByRole('status')).toContainText('Signed by Sian Signer');
    // Reopening the link shows it as signed; there is no second signature box.
    await anon.reload();
    await expect(anon.getByTestId('remote-signature').getByRole('status')).toContainText(
      'Signed by Sian Signer',
    );
    await expect(anon.getByRole('button', { name: 'Sign report' })).toHaveCount(0);
    await visitor.close();

    // The office sees the signature on the revision and on the link.
    await page.reload();
    await expect(revision.getByTestId('revision-signatures')).toContainText(
      'Signed by Sian Signer',
    );
    await revision.getByRole('button', { name: 'View signature record' }).click();
    await expect(page.getByTestId('signature-record')).toContainText('remotely through the link');
    await page.getByRole('button', { name: 'Close' }).click();
    await page.goto(`/app/projects/${project.id}`);
    await expect(page.getByTestId('share-link-signature')).toContainText('Signed by Sian Signer');
  });
});
