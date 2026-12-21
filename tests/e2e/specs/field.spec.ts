import { deflateSync } from 'node:zlib';
import { expect, test, type Page } from './test';
import { expectNoA11yViolations } from './a11y';
import { ORIGIN, signUpWithOrganization } from './session';

// A small PNG with real pixels; a different width gives different bytes and checksum.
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

async function post<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as T;
}

async function get<T>(page: Page, organizationId: string, path: string) {
  const res = await page.request.get(`/api/v1${path}`, {
    headers: { 'x-organization-id': organizationId },
  });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as T;
}

test.describe('[PLAT-003] technician workspace (mobile)', () => {
  test('opens to Today with bottom navigation and large touch targets', async ({ page }) => {
    await signUpWithOrganization(page, 'Field Shell');
    await page.goto('/field/today');
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    await expect(page.getByText('No visits today')).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Field' });
    const today = nav.getByRole('link', { name: 'Today' });
    await expect(today).toHaveAttribute('aria-current', 'page');
    const box = await today.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    for (const name of ['Jobs', 'Alerts', 'Profile']) {
      await expect(nav.getByRole('link', { name })).not.toHaveAttribute('aria-current', 'page');
    }
    await expect(page.getByTestId('sync-status')).toHaveText('All changes saved');
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/manifest.webmanifest',
    );
    await expectNoA11yViolations(page);
  });
});

test.describe('[TEC-001][TEC-002][TEC-003][TEC-004][TEC-006][VIS-001][VIS-002][VIS-003][VIS-004] field work offline', () => {
  test('status, note, 30 photos and a video made offline all sync once, with nothing lost or duplicated', async ({
    page,
    context,
  }) => {
    test.setTimeout(180_000);
    const user = await signUpWithOrganization(page, 'Offline Electric');
    const org = user.organization.id;
    const me = (await (await page.request.get('/api/v1/me')).json()) as { user: { id: string } };
    const customer = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Basement',
      lastName: 'Bailey',
      phone: '+15555550123',
    });
    const location = await post<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '1 Cellar Rd',
      city: 'Springfield',
      countryCode: 'US',
      accessInstructions: 'Side gate, code 2468',
    });
    const job = await post<{ id: string; number: string }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Panel upgrade',
      instructions: 'Customer is on a payment plan; do not discuss price.',
    });
    const start = new Date(Date.now() + 60 * 60_000);
    start.setUTCSeconds(0, 0);
    const booked = await post<{ visits: { id: string }[] }>(page, org, `/jobs/${job.id}/visits`, {
      startAt: start.toISOString(),
      endAt: new Date(start.getTime() + 2 * 60 * 60_000).toISOString(),
      assigneeIds: [me.user.id],
    });
    const visit = booked.visits[0]!;
    const { project } = await get<{ project: { id: string } | null }>(page, org, `/jobs/${job.id}`);
    expect(project).not.toBeNull();

    // TEC-001/002: the visit is on Today with what the technician needs on site.
    await page.goto('/field/today');
    await page.getByRole('link', { name: `${job.number} Panel upgrade, Basement Bailey` }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Panel upgrade' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Call +15555550123' })).toHaveAttribute(
      'href',
      'tel:+15555550123',
    );
    await expect(page.getByText('Side gate, code 2468')).toBeVisible();
    await expect(
      page.getByText('Internal instructions · not shared with the customer'),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Directions' })).toHaveAttribute(
      'href',
      /google\.com\/maps/,
    );
    await expectNoA11yViolations(page);

    // No signal from here on: every change is kept on the device.
    await context.setOffline(true);
    await page.getByRole('button', { name: 'On my way' }).click();
    await expect(page.getByTestId('visit-status')).toHaveText('En route');
    await page.getByRole('button', { name: 'Arrived' }).click();
    await expect(page.getByTestId('visit-status')).toHaveText('On site');
    await expect(page.getByText('Waiting to sync', { exact: true })).toBeVisible();
    await page
      .getByLabel('Added to the job’s project for the team')
      .fill('Main breaker is 60A, needs 200A');
    await page.getByRole('button', { name: 'Save note' }).click();
    await expect(page.getByText('1 note waiting to sync')).toBeVisible();

    const files = [
      ...Array.from({ length: 30 }, (_, i) => ({
        name: `panel-${String(i + 1).padStart(2, '0')}.png`,
        mimeType: 'image/png',
        buffer: png(40 + i, 30),
      })),
      {
        name: 'walkthrough.webm',
        mimeType: 'video/webm',
        buffer: Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(2048, 7)]),
      },
    ];
    await page.getByLabel('Add photos or video from this device').setInputFiles(files);
    await expect(page.getByTestId('media-waiting')).toHaveText('31 waiting to upload');
    await expect(page.getByTestId('sync-status')).toHaveText('34 waiting to sync · offline');

    // Back online: the queue drains in order and nothing is lost.
    await context.setOffline(false);
    await expect(page.getByTestId('sync-status')).toHaveText('All changes saved', {
      timeout: 120_000,
    });
    await expect(page.getByTestId('media-waiting')).toHaveText('All captures uploaded');
    await expect(page.getByTestId('visit-status')).toHaveText('On site');

    const field = await get<{
      status: string;
      timeEntries: { kind: string; endedAt: string | null }[];
    }>(page, org, `/field/visits/${visit.id}`);
    expect(field.status).toBe('on_site');
    expect(field.timeEntries.map((t) => [t.kind, t.endedAt === null])).toEqual([
      ['travel', false],
      ['on_site', true],
    ]);
    const media = await get<{
      data: { originalFilename: string; visitId: string | null; status: string; kind: string }[];
    }>(page, org, `/projects/${project!.id}/media?limit=100`);
    expect(media.data).toHaveLength(31);
    expect(new Set(media.data.map((m) => m.originalFilename)).size).toBe(31);
    expect(media.data.filter((m) => m.kind === 'video')).toHaveLength(1);
    expect(media.data.some((m) => m.status === 'uploading')).toBe(false);
    expect(media.data.every((m) => m.visitId === visit.id)).toBe(true);
    const comments = await get<{ data: { body: string }[] }>(
      page,
      org,
      `/projects/${project!.id}/comments`,
    );
    expect(comments.data.filter((c) => c.body === 'Main breaker is 60A, needs 200A')).toHaveLength(
      1,
    );

    // Online, the rest of the visit: start work and complete.
    await page.getByRole('button', { name: 'Start work' }).click();
    await expect(page.getByTestId('visit-status')).toHaveText('In progress');
    await page.getByRole('button', { name: 'Complete visit' }).click();
    await expect(page.getByText('This visit is complete.')).toBeVisible();
    await expect(page.getByTestId('sync-status')).toHaveText('All changes saved');
    await expect
      .poll(
        async () => (await get<{ status: string }>(page, org, `/field/visits/${visit.id}`)).status,
      )
      .toBe('completed');

    // The sync page agrees.
    await page.goto('/field/sync');
    await expect(
      page.getByText('All changes saved. Nothing is waiting on this device.'),
    ).toBeVisible();
  });

  test('a change the server refuses stays visible and can be discarded', async ({ page }) => {
    const user = await signUpWithOrganization(page, 'Refusal Roofing');
    const org = user.organization.id;
    const me = (await (await page.request.get('/api/v1/me')).json()) as { user: { id: string } };
    const customer = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Hold',
      lastName: 'Harper',
    });
    const location = await post<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '2 Pause Pl',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await post<{ id: string; number: string; version: number }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Gutter clean',
    });
    const start = new Date(Date.now() + 30 * 60_000);
    const booked = await post<{ visits: { id: string }[] }>(page, org, `/jobs/${job.id}/visits`, {
      startAt: start.toISOString(),
      endAt: new Date(start.getTime() + 60 * 60_000).toISOString(),
      assigneeIds: [me.user.id],
    });
    const visit = booked.visits[0]!;
    await page.goto(`/field/visits/${visit.id}`);
    await expect(page.getByRole('button', { name: 'On my way' })).toBeVisible();

    // The office puts the job on hold while the technician's tap is in flight.
    const current = await get<{ version: number }>(page, org, `/jobs/${job.id}`);
    const hold = await page.request.post(`/api/v1/jobs/${job.id}/status`, {
      headers: { origin: ORIGIN, 'x-organization-id': org },
      data: { action: 'hold', reason: 'Customer asked to wait', version: current.version },
    });
    expect(hold.status(), await hold.text()).toBe(200);

    await page.getByRole('button', { name: 'On my way' }).click();
    await expect(page.getByTestId('sync-status')).toHaveText('1 failed to sync');
    await expect(page.getByRole('alert').filter({ hasText: 'not accepted' })).toContainText(
      'A change was not accepted',
    );
    await expect(page.getByTestId('visit-status')).toHaveText('Scheduled');

    await page.getByTestId('sync-status').click();
    await expect(page.getByRole('heading', { name: 'Sync' })).toBeVisible();
    await expect(page.getByText('Not accepted')).toBeVisible();
    await page.getByRole('button', { name: 'Discard…' }).click();
    await page.getByRole('button', { name: 'Discard for good' }).click();
    await expect(
      page.getByText('All changes saved. Nothing is waiting on this device.'),
    ).toBeVisible();
  });
});

test.describe('[VIS-016][VIS-015][TEC-005][JOB-005] checklist, evidence and signature in the field', () => {
  test('the visit cannot be completed until its checklist has evidence and is submitted', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const user = await signUpWithOrganization(page, 'Evidence Electric');
    const org = user.organization.id;
    const me = (await (await page.request.get('/api/v1/me')).json()) as { user: { id: string } };
    const template = await post<{ id: string; version: number }>(
      page,
      org,
      '/checklist-templates',
      {
        name: 'Panel sign-off',
        fields: [
          { key: 'isolated', type: 'yes_no', label: 'Supply isolated?', required: true },
          { key: 'panel', type: 'photo', label: 'Photo of panel', required: true, minPhotos: 1 },
        ],
      },
    );
    const published = await page.request.post(
      `/api/v1/checklist-templates/${template.id}/publish`,
      {
        headers: { origin: ORIGIN, 'x-organization-id': org },
        data: { version: template.version },
      },
    );
    expect(published.status()).toBe(200);
    const customer = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Sign',
      lastName: 'Sanders',
    });
    const location = await post<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '5 Proof Pl',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await post<{ id: string; number: string }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Consumer unit swap',
      signatureRequired: true,
    });
    const start = new Date(Date.now() + 30 * 60_000);
    const booked = await post<{ visits: { id: string }[]; project: { id: string } | null }>(
      page,
      org,
      `/jobs/${job.id}/visits`,
      {
        startAt: start.toISOString(),
        endAt: new Date(start.getTime() + 60 * 60_000).toISOString(),
        assigneeIds: [me.user.id],
      },
    );
    const visit = booked.visits[0]!;
    await post(page, org, `/jobs/${job.id}/checklists`, {
      templateId: template.id,
      visitId: visit.id,
    });
    await post(page, org, `/projects/${booked.project!.id}/tasks`, {
      title: 'Label the new breakers',
      assigneeUserId: me.user.id,
    });

    await page.goto(`/field/visits/${visit.id}`);
    for (const step of ['On my way', 'Arrived', 'Start work']) {
      await page.getByRole('button', { name: step }).click();
    }
    await expect(page.getByTestId('visit-status')).toHaveText('In progress');
    await expect(page.getByRole('button', { name: 'Complete visit' })).toBeDisabled();
    await expect(page.getByTestId('complete-blocked')).toContainText('Panel sign-off');
    await expect(page.getByTestId('sync-status')).toHaveText('All changes saved');

    // Answers and evidence are kept on the device while offline.
    await context.setOffline(true);
    const checklist = page.getByRole('article', { name: 'Checklist Panel sign-off' });
    await checklist.getByRole('button', { name: 'Yes' }).click();
    await expect(checklist.getByRole('button', { name: 'Yes' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(checklist.getByRole('button', { name: 'Submit checklist' })).toBeDisabled();
    await checklist
      .getByLabel('Add photo for Photo of panel')
      .setInputFiles({ name: 'panel.png', mimeType: 'image/png', buffer: png(50, 40) });
    await expect(checklist.getByTestId('evidence-count')).toHaveText('1 of 1 photo');
    await checklist.getByRole('button', { name: 'Submit checklist' }).click();
    await expect(checklist.getByText('Submission waiting to sync')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Complete visit' })).toBeEnabled();

    // TEC-005: the customer signs on the screen.
    await page.getByRole('button', { name: 'Capture signature' }).click();
    await page.getByLabel('Signer’s name').fill('Sign Sanders');
    const pad = page.getByTestId('signature-canvas');
    await pad.scrollIntoViewIfNeeded();
    const box = (await pad.boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + 20, { steps: 8 });
    await page.mouse.move(box.x + box.width - 20, box.y + box.height - 20, { steps: 8 });
    await page.mouse.up();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByTestId('signature-status')).toHaveText(
      '1 signature captured · 1 waiting to sync',
    );
    await page.getByRole('button', { name: 'Complete visit' }).click();

    await context.setOffline(false);
    await expect(page.getByTestId('sync-status')).toHaveText('All changes saved', {
      timeout: 60_000,
    });
    await expect(page.getByText('This visit is complete.')).toBeVisible();

    const runs = await get<{
      data: { status: string; responses: { fieldKey: string; mediaIds: string[] }[] }[];
    }>(page, org, `/jobs/${job.id}/checklists`);
    expect(runs.data[0]!.status).toBe('submitted');
    expect(runs.data[0]!.responses.find((r) => r.fieldKey === 'panel')!.mediaIds).toHaveLength(1);
    const signatures = await get<{ data: { signerName: string; image: string }[] }>(
      page,
      org,
      `/jobs/${job.id}/signatures`,
    );
    expect(signatures.data).toHaveLength(1);
    expect(signatures.data[0]!.image).toMatch(/^data:image\/png;base64,/);
    const completion = await get<{ blockers: unknown[]; canComplete: boolean }>(
      page,
      org,
      `/jobs/${job.id}/completion`,
    );
    expect(completion).toMatchObject({ blockers: [], canComplete: true });

    // VIS-015: the technician's task for this project, ticked off on site.
    await page.reload();
    await page.getByRole('checkbox', { name: 'Label the new breakers' }).check();
    await expect(page.getByRole('checkbox', { name: 'Label the new breakers' })).toBeChecked();
    await expect
      .poll(async () =>
        (
          await get<{ data: { status: string }[] }>(
            page,
            org,
            `/projects/${booked.project!.id}/tasks`,
          )
        ).data.map((t) => t.status),
      )
      .toEqual(['done']);
  });
});
