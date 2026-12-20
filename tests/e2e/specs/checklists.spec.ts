import { expect, test, type Page } from './test';
import { expectNoA11yViolations } from './a11y';
import { ORIGIN, signUpWithOrganization } from './session';

async function post<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.status(), await res.text()).toBeLessThan(300);
  return (await res.json()) as T;
}

async function get<T>(page: Page, organizationId: string, path: string) {
  const res = await page.request.get(`/api/v1${path}`, {
    headers: { 'x-organization-id': organizationId },
  });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as T;
}

test.describe('[VIS-016][VIS-017][JOB-004][JOB-005] checklists and completion requirements', () => {
  test('a required checklist blocks completion until evidence or an audited exception', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Checklist Heating');
    const org = user.organization.id;

    // VIS-016: build and publish a template.
    await page.goto('/app/settings/checklists');
    await expect(page.getByRole('heading', { level: 1, name: 'Checklists' })).toBeVisible();
    await page.getByLabel('New checklist name').fill('Boiler safety');
    await page.getByRole('button', { name: 'Create checklist' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Boiler safety' })).toBeVisible();
    await page.getByRole('button', { name: 'Add field' }).click();
    await page.getByLabel('Field 1 label').fill('Gas isolated?');
    await page.getByRole('button', { name: 'Add field' }).click();
    await page.getByLabel('Field 2 label').fill('Photo of flue');
    await page.getByLabel('Field 2 type').selectOption('photo');
    await page.getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByText('Version 1 published')).toBeVisible();
    await expect(page.getByText(/^Version 1 ·/)).toBeVisible();
    await expectNoA11yViolations(page);

    const customer = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Flue',
      lastName: 'Fisher',
    });
    const location = await post<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '3 Chimney Ct',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await post<{ id: string; number: string }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Boiler service',
    });

    // JOB-004: start the checklist on the job; JOB-005: it blocks completion.
    await page.goto(`/app/jobs/${job.id}`);
    await expect(page.getByTestId('job-status')).toHaveText('Ready to schedule');
    await page.getByLabel('Checklist', { exact: true }).selectOption({ label: 'Boiler safety' });
    await page.getByRole('button', { name: 'Add checklist' }).click();
    const run = page.getByRole('article', { name: 'Checklist Boiler safety' });
    await expect(run.getByTestId('checklist-status')).toHaveText('0 of 2 done');
    await expect(page.getByTestId('completion-blocker')).toHaveText(
      'Checklist "Boiler safety" is not submitted: Gas isolated?, Photo of flue still needed (can be overridden with a reason)',
    );
    await expect(page.getByRole('button', { name: 'Complete job' })).toHaveCount(0);
    await expect(run.getByRole('button', { name: 'Submit checklist' })).toBeDisabled();
    await expectNoA11yViolations(page);

    // The API refuses too.
    const refused = await page.request.post(`/api/v1/jobs/${job.id}/complete`, {
      headers: { origin: ORIGIN, 'x-organization-id': org },
      data: { version: (await get<{ version: number }>(page, org, `/jobs/${job.id}`)).version },
    });
    expect(refused.status()).toBe(409);
    expect(((await refused.json()) as { code: string }).code).toBe('completion_blocked');

    // Exceptions with reasons stand in for the missing answers, and are recorded.
    for (const [field, reason] of [
      ['Gas isolated?', 'Meter outside, isolated by the gas board'],
      ['Photo of flue', 'Flue inaccessible without scaffolding'],
    ] as const) {
      await run.getByRole('button', { name: `Record exception for ${field}` }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('textbox').fill(reason);
      await dialog.getByRole('button', { name: 'Record exception' }).click();
      await expect(run.getByText(`Exception: ${reason}`)).toBeVisible();
    }
    await run.getByRole('button', { name: 'Submit checklist' }).click();
    await expect(run.getByTestId('checklist-status')).toHaveText(/^Submitted/);
    await expect(page.getByText('Nothing is blocking completion.')).toBeVisible();
    await page.getByRole('button', { name: 'Complete job' }).click();
    await expect(page.getByTestId('job-status')).toHaveText('Completed');

    // VIS-017: the submitted checklist downloads as a PDF with its answers and exceptions.
    const downloading = page.waitForEvent('download');
    await run.getByRole('button', { name: 'Download checklist PDF' }).click();
    const pdf = await downloading;
    expect(pdf.suggestedFilename()).toMatch(/-boiler-safety\.pdf$/);

    const audit = await get<{ data: { action: string; metadata: Record<string, unknown> }[] }>(
      page,
      org,
      `/audit-events?entityType=job&entityId=${job.id}`,
    );
    const actions = audit.data.map((e) => e.action);
    expect(actions.filter((a) => a === 'checklist.exception_recorded')).toHaveLength(2);
    expect(actions).toContain('checklist.submitted');
    expect(actions).toContain('job.completed');
  });

  test('an owner can complete over missing requirements only with a reason', async ({ page }) => {
    const user = await signUpWithOrganization(page, 'Override Plumbing');
    const org = user.organization.id;
    const template = await post<{ id: string; version: number }>(
      page,
      org,
      '/checklist-templates',
      {
        name: 'Leak test',
        fields: [{ key: 'pressure', type: 'number', label: 'Pressure (bar)', required: true }],
      },
    );
    await post(page, org, `/checklist-templates/${template.id}/publish`, {
      version: template.version,
    });
    const customer = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Drip',
      lastName: 'Dawson',
    });
    const location = await post<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '4 Valve Vw',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await post<{ id: string; number: string }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Leak repair',
      signatureRequired: true,
    });
    await post(page, org, `/jobs/${job.id}/checklists`, { templateId: template.id });

    await page.goto(`/app/jobs/${job.id}`);
    await expect(page.getByTestId('completion-blocker')).toHaveCount(2);
    await expect(page.getByText('A signature is needed to complete this job.')).toBeVisible();
    await page.getByRole('button', { name: 'Complete with override…' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox').fill('Customer away; signed paper copy on file');
    await dialog.getByRole('button', { name: 'Complete job' }).click();
    await expect(page.getByTestId('job-status')).toHaveText('Completed');
    await expect(page.getByTestId('job-status-reason')).toHaveText(
      'Completed with override: Customer away; signed paper copy on file',
    );
    const audit = await get<{ data: { action: string; metadata: Record<string, unknown> }[] }>(
      page,
      org,
      `/audit-events?entityType=job&entityId=${job.id}`,
    );
    const event = audit.data.find((e) => e.action === 'job.completed_with_override');
    expect(event?.metadata.reason).toBe('Customer away; signed paper copy on file');
    expect(event?.metadata.overridden).toHaveLength(2);
  });
});
