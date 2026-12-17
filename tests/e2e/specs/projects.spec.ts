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
    await expect(failed).toContainText(
      'Failed: The file is not a supported photo, video, PDF or 3D scan.',
    );
    const tile = page.getByRole('button', { name: /Open north-slope\.png/ });
    await expect(tile).toBeVisible();
    await expect(tile).toContainText('Before');
    // The worker verifies the checksum and makes a thumbnail.
    await expect(tile.locator('img')).toBeVisible({ timeout: 20_000 });
    await expect(tile.getByTestId('media-status')).toHaveCount(0);

    // The viewer edits the caption and shows device and server metadata separately.
    await tile.click();
    let viewer = page.getByRole('dialog', { name: 'north-slope.png' });
    await expect(viewer.getByText('Reported by the device')).toBeVisible();
    await expect(viewer.getByText(/SHA-256 [0-9a-f]{12}… · verified/)).toBeVisible();
    await expect(viewer.getByRole('img', { name: 'Photo north-slope.png' })).toBeVisible();
    await viewer.getByLabel('Caption').fill('North slope, cracked flashing');
    await viewer.getByRole('button', { name: 'Save details' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();
    viewer = page.getByRole('dialog', { name: 'North slope, cracked flashing' });
    await expect(viewer).toBeVisible();

    // Tags (VIS-012) and a comment pinned to a point on the photo (VIS-018).
    await viewer.getByLabel('Add tags').fill('Roof, Insurance');
    await viewer.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(viewer.getByTestId('media-tags')).toHaveText(/Insurance.*Roof/);
    await viewer.getByRole('button', { name: 'Mark a point on the photo' }).click();
    await viewer.getByRole('img', { name: 'North slope, cracked flashing' }).click();
    await expect(viewer.getByTestId('new-point')).toBeVisible();
    await viewer.getByLabel('Comment on this photo').fill('Flashing lifts here');
    await viewer.getByRole('button', { name: 'Post comment' }).click();
    const comment = viewer.getByTestId('comment');
    await expect(comment).toContainText('Flashing lifts here');
    await expect(comment).toContainText('Point 1');
    await expect(viewer.getByTestId('photo-stage').getByText('1', { exact: true })).toBeVisible();
    await expectNoA11yViolations(page);
    await page.keyboard.press('Escape');
    const captioned = page.getByRole('button', { name: /Open North slope, cracked flashing/ });
    await expect(captioned).toContainText('1 comment');

    // Search (VIS-033) and the tag filter narrow the library.
    const search = page.getByRole('searchbox', { name: 'Search captions, file names and tags' });
    await search.fill('insur');
    await search.press('Enter');
    await expect(page.getByTestId('media-tile')).toHaveCount(1);
    await search.fill('gutter');
    await search.press('Enter');
    await expect(page.getByText('Nothing matches these filters.')).toBeVisible();
    // Clearing the search brings back everything, including the rejected upload.
    await search.fill('');
    await expect(page.getByTestId('media-tile')).toHaveCount(2);

    // A project-level comment.
    const discussion = page.getByRole('region', { name: 'Comments' });
    await expect(discussion).toContainText('On a photo');
    await discussion.getByLabel('Add a comment').fill('Customer wants the ridge photographed too.');
    await discussion.getByRole('button', { name: 'Post comment' }).click();
    await expect(discussion.getByTestId('comment')).toHaveCount(2);

    await page.reload();
    await expect(page.getByTestId('project-counts')).toHaveText('1 photo · 0 videos · 0 files');
    const activity = page.getByTestId('project-activity');
    await expect(activity).toContainText(
      'Test Owner tagged north-slope.png — added Roof, Insurance',
    );
    await expect(activity).toContainText(
      'Test Owner commented north-slope.png — “Flashing lifts here”',
    );
    await expect(activity).toContainText('Test Owner edited north-slope.png');
    await expect(activity).toContainText('Test Owner uploaded north-slope.png');
    await expect(activity).toContainText('upload rejected not-a-photo.png');
    await expect(activity).toContainText('Test Owner created the job');
    await expectNoA11yViolations(page);

    await page.goto(`/app/jobs/${job.id}`);
    await expect(page.getByTestId('job-media-count')).toHaveText('1 item in the project.');
  });

  test('[VIS-034] an archived photo can be restored, and its history records downloads', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Archive Glazing');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Gil',
      lastName: 'Glass',
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '2 Pane St',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await api<{ id: string; project: { id: string } }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Shopfront glazing',
    });
    await page.goto(`/app/projects/${job.project.id}`);
    await page
      .getByTestId('media-file-input')
      .setInputFiles([{ name: 'cracked-pane.png', mimeType: 'image/png', buffer: png() }]);
    const tile = page.getByRole('button', { name: /Open cracked-pane\.png/ });
    await expect(tile.locator('img')).toBeVisible({ timeout: 20_000 });

    // Saving the original goes through the server, which records it.
    await tile.click();
    let viewer = page.getByRole('dialog', { name: 'cracked-pane.png' });
    await viewer.getByRole('button', { name: 'Download original' }).click();
    await expect(page.getByText('Download started.')).toBeVisible();
    await viewer.getByText('History', { exact: true }).click();
    const history = viewer.getByTestId('media-history-entry');
    await expect(history.first()).toContainText('Downloaded');
    await expect(history.first()).toContainText('Test Owner');
    await expect(history.last()).toContainText('Uploaded');
    await expectNoA11yViolations(page);

    // Archiving hides it from the project; the Archived view shows it read-only.
    await viewer.getByRole('button', { name: 'Archive' }).click();
    const reason = page.getByRole('dialog', { name: 'Archive cracked-pane.png?' });
    await reason.getByLabel('Reason').fill('Duplicate of the wide shot');
    await reason.getByRole('button', { name: 'Archive' }).click();
    await expect(page.getByText('Archived. The original is kept for the record.')).toBeVisible();
    await expect(page.getByTestId('media-tile')).toHaveCount(0);

    const archivedView = page.getByRole('button', { name: 'Archived items' });
    await archivedView.click();
    await expect(archivedView).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Add files' })).toHaveCount(0);
    await page.getByRole('button', { name: /Open cracked-pane\.png/ }).click();
    viewer = page.getByRole('dialog', { name: 'cracked-pane.png' });
    await expect(viewer.getByRole('status')).toContainText('Archived');
    await expect(viewer.getByLabel('Caption')).toHaveCount(0);
    await viewer.getByText('History', { exact: true }).click();
    await expect(viewer.getByTestId('media-history-entry').first()).toContainText(
      'Archived · Duplicate of the wide shot',
    );
    await expectNoA11yViolations(page);
    await viewer.getByRole('button', { name: 'Restore to the project' }).click();
    await expect(page.getByText('Restored to the project.')).toBeVisible();
    await expect(page.getByText('Nothing in this project is archived.')).toBeVisible();

    // Back in the project, with the whole story in the activity feed.
    await archivedView.click();
    await expect(page.getByTestId('media-tile')).toHaveCount(1);
    await page.reload();
    const activity = page.getByTestId('project-activity');
    await expect(activity).toContainText('Test Owner restored cracked-pane.png');
    await expect(activity).toContainText(
      'Test Owner archived cracked-pane.png — Duplicate of the wide shot',
    );
    await expect(activity).toContainText('Test Owner downloaded cracked-pane.png');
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

    // Labels classify projects and filter the directory (VIS-012).
    await page.getByLabel('Add labels').fill('Warranty');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByTestId('project-labels')).toHaveText('Warranty');
    await page.goto('/app/projects');
    await expect(page.getByTestId('project-card')).toContainText('Warranty');
    await page.getByLabel('Label').selectOption('Warranty');
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(page.getByTestId('project-card')).toHaveCount(1);
    await page.getByTestId('project-card').getByRole('link').click();

    await page.getByRole('button', { name: 'Archive', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
    await expect(page.getByText(/Archived on/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add files' })).toHaveCount(0);

    await page.goto('/app/projects');
    await expect(page.getByTestId('project-card')).toHaveCount(0);
    await page.getByRole('link', { name: 'Archived' }).click();
    await expect(page.getByTestId('project-card')).toHaveCount(1);
    await expectNoA11yViolations(page);
  });

  test('[VIS-009][VIS-007] markup is saved as revisions and photos pair as before and after', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Markup Plumbing');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Mo',
      lastName: 'Markup',
    });
    const project = await api<{ id: string }>(page, org, '/projects', {
      name: 'Bathroom refit',
      customerId: customer.id,
    });
    await page.goto(`/app/projects/${project.id}`);
    await page.getByLabel('Category for new uploads').selectOption({ label: 'Before' });
    await page
      .getByTestId('media-file-input')
      .setInputFiles([{ name: 'sink-before.png', mimeType: 'image/png', buffer: png(64, 48) }]);
    await expect(
      page.getByRole('button', { name: /Open sink-before\.png/ }).locator('img'),
    ).toBeVisible({
      timeout: 20_000,
    });
    await page.getByLabel('Category for new uploads').selectOption({ label: 'After' });
    await page
      .getByTestId('media-file-input')
      .setInputFiles([{ name: 'sink-after.png', mimeType: 'image/png', buffer: png(64, 47) }]);
    const after = page.getByRole('button', { name: /Open sink-after\.png/ });
    await expect(after.locator('img')).toBeVisible({ timeout: 20_000 });

    // Draw an arrow and a numbered marker, then save.
    await after.click();
    const viewer = page.getByRole('dialog', { name: 'sink-after.png' });
    await viewer.getByRole('button', { name: 'Mark up' }).click();
    const canvas = viewer.getByTestId('markup-canvas');
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 5 });
    await page.mouse.up();
    await viewer.getByRole('button', { name: 'Numbered marker' }).click();
    await canvas.click({ position: { x: box.width * 0.8, y: box.height * 0.3 } });
    await expect(viewer.getByText('1 arrow, marker 1')).toBeVisible();
    await expectNoA11yViolations(page);
    await viewer.getByRole('button', { name: 'Save markup' }).click();
    await expect(
      page.getByText('Markup saved as revision 1. The original is unchanged.'),
    ).toBeVisible();
    await expect(viewer.getByTestId('markup-summary')).toContainText('1 arrow, marker 1');
    await expect(viewer.getByTestId('markup-summary')).toContainText('Revision 1 by Test Owner');
    await expect(viewer.getByTestId('markup-layer')).toBeVisible();

    // A second revision; the first stays available.
    await viewer.getByRole('button', { name: 'Edit markup' }).click();
    await viewer.getByRole('button', { name: 'Undo' }).click();
    await viewer.getByRole('button', { name: 'Save markup' }).click();
    await expect(viewer.getByTestId('markup-summary')).toContainText('1 arrow');
    await viewer.getByLabel('Revision').selectOption({ index: 1 });
    await expect(viewer.getByTestId('markup-summary')).toContainText('1 arrow, marker 1');
    await expect(viewer.getByRole('button', { name: 'Restore revision 1 and edit' })).toBeVisible();
    await viewer.getByRole('button', { name: 'Show markup' }).click();
    await expect(viewer.getByTestId('markup-layer')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Pair the photos; categories suggest which is which.
    const pairs = page.getByRole('region', { name: 'Before and after' });
    await pairs.getByRole('button', { name: 'New pair' }).click();
    const dialog = page.getByRole('dialog', { name: 'New before and after pair' });
    await dialog.getByLabel('Name').fill('Vanity sink');
    await expect(dialog.getByLabel('Before photo')).toHaveValue(/.+/);
    await expect(dialog.getByLabel('Before photo').locator('option:checked')).toHaveText(
      'sink-before.png',
    );
    await expect(dialog.getByLabel('After photo').locator('option:checked')).toHaveText(
      'sink-after.png',
    );
    await dialog.getByLabel('Caption').fill('New basin and tap');
    await dialog.getByRole('button', { name: 'Save pair' }).click();
    const pair = pairs.getByTestId('comparison');
    await expect(pair).toContainText('Vanity sink');
    await expect(pair.getByRole('img', { name: 'Before: sink-before.png' })).toBeVisible();
    await expect(pair).toContainText('Internal only');
    await pair.getByRole('button', { name: 'Slider' }).click();
    await pair.getByLabel('Before shown').fill('30');
    await expect(pair.getByLabel('Before shown')).toHaveAttribute(
      'aria-valuetext',
      '30% before, 70% after',
    );
    await pair.getByRole('button', { name: /Approve for customers/ }).click();
    await expect(pair).toContainText('Approved for customers');
    await expectNoA11yViolations(page);

    await page.reload();
    const activity = page.getByTestId('project-activity');
    await expect(activity).toContainText('Test Owner edited a before/after pair — “Vanity sink”');
    await expect(activity).toContainText('Test Owner marked up sink-after.png — revision 2');
    await expect(page.getByTestId('comparison')).toContainText('Approved for customers');
  });

  test('[VIS-009] a blurred area never reaches customers, who get a blurred copy', async ({
    page,
    browser,
  }) => {
    const user = await signUpWithOrganization(page, 'Blur Fencing');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Pia',
      lastName: 'Private',
    });
    const project = await api<{ id: string }>(page, org, '/projects', {
      name: 'Front fence',
      customerId: customer.id,
    });
    await page.goto(`/app/projects/${project.id}`);
    await page
      .getByTestId('media-file-input')
      .setInputFiles([{ name: 'fence.png', mimeType: 'image/png', buffer: png(160, 120) }]);
    const tile = page.getByRole('button', { name: /Open fence\.png/ });
    await expect(tile.locator('img')).toBeVisible({ timeout: 20_000 });

    await tile.click();
    const viewer = page.getByRole('dialog', { name: 'fence.png' });
    await viewer.getByRole('button', { name: 'Mark up' }).click();
    await viewer.getByRole('button', { name: 'Blur' }).click();
    await expect(viewer.getByTestId('blur-help')).toContainText(
      'Customers never see a blurred area',
    );
    await expect(viewer.getByRole('group', { name: 'Colour' })).toBeHidden();
    const canvas = viewer.getByTestId('markup-canvas');
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, { steps: 5 });
    await page.mouse.up();
    await expect(viewer.getByText('1 blurred area')).toBeVisible();
    await expect(viewer.getByTestId('blur-area')).toHaveCount(1);
    await expectNoA11yViolations(page);
    await viewer.getByRole('button', { name: 'Save markup' }).click();
    await expect(viewer.getByTestId('markup-summary')).toContainText('1 blurred area');
    // The worker makes the copy in the background; the viewer checks back until it is ready.
    await expect(viewer.getByTestId('redaction-status')).toHaveText(
      'Customers see a blurred copy.',
      { timeout: 20_000 },
    );
    const media = await page.request.get(`/api/v1/projects/${project.id}/media`, {
      headers: { 'x-organization-id': org },
    });
    const photoId = ((await media.json()) as { data: { id: string }[] }).data[0]!.id;
    await page.keyboard.press('Escape');

    // A customer link shows the blurred copy, not the preview of the original.
    const created = await api<{ url: string }>(page, org, `/projects/${project.id}/share-links`, {
      kind: 'gallery',
      title: 'Fence photos',
      items: [{ mediaId: photoId }],
    });
    const visitor = await (await browser.newContext()).newPage();
    const url = new URL(created.url);
    await visitor.goto(url.pathname + url.hash);
    await expect(visitor.getByRole('heading', { level: 1, name: 'Fence photos' })).toBeVisible();
    const shown = visitor.getByRole('main').locator('img[src*="/media/"]');
    await expect(shown).toHaveCount(1);
    await expect(shown).toHaveAttribute('src', /redacted-r1\.webp/);
    await expect(visitor.getByTestId('blur-area')).toHaveCount(0);
    await visitor.context().close();
  });

  test('[VIS-013] albums, bulk actions and the company photo feed', async ({ page }) => {
    const user = await signUpWithOrganization(page, 'Album Builders');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'business',
      companyName: 'Hillside Homes',
    });
    const project = await api<{ id: string }>(page, org, '/projects', {
      name: 'Loft conversion',
      customerId: customer.id,
    });
    await page.goto(`/app/projects/${project.id}`);
    await page.getByTestId('media-file-input').setInputFiles([
      { name: 'beam.png', mimeType: 'image/png', buffer: png(64, 48) },
      { name: 'stairs.png', mimeType: 'image/png', buffer: png(48, 64) },
      { name: 'window.png', mimeType: 'image/png', buffer: png(40, 40) },
    ]);
    await expect(page.getByTestId('media-tile')).toHaveCount(3);

    // An album, then a bulk add and a bulk tag.
    await page.getByRole('button', { name: 'New album' }).click();
    await page.getByLabel('Album name').fill('Structure');
    await page.getByRole('button', { name: 'Create album' }).click();
    const albums = page.getByRole('group', { name: 'Albums' });
    await expect(albums.getByRole('button', { name: 'Structure (0)' })).toBeVisible();

    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.getByLabel('Select beam.png').check();
    await page.getByLabel('Select stairs.png').check();
    const bar = page.getByRole('region', { name: 'Selected items' });
    await expect(bar).toContainText('2 selected');
    await bar.getByLabel('Album').selectOption({ label: 'Structure' });
    await bar.getByRole('button', { name: 'Add to album' }).click();
    await expect(page.getByText('Added 2 items.')).toBeVisible();
    await expect(albums.getByRole('button', { name: 'Structure (2)' })).toBeVisible();

    await page.getByLabel('Select window.png').check();
    await bar.getByLabel('Add tags').fill('Glazing');
    await bar.getByRole('button', { name: 'Tag', exact: true }).click();
    await expect(page.getByText('Tagged 1 item.')).toBeVisible();
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Done selecting' }).click();

    await albums.getByRole('button', { name: 'Structure (2)' }).click();
    await expect(page.getByTestId('media-tile')).toHaveCount(2);

    // The company feed shows everything and filters by tag; an item opens in its project.
    await page.getByRole('link', { name: 'Photos', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Photos' })).toBeVisible();
    await expect(page.getByTestId('feed-item')).toHaveCount(3);
    await expect(page.getByTestId('feed-item').first()).toContainText(
      'Loft conversion · Hillside Homes',
    );
    await page.getByLabel('Tag').selectOption({ label: 'Glazing' });
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByTestId('feed-item')).toHaveCount(1);
    await expectNoA11yViolations(page);
    await page.getByTestId('feed-item').getByRole('link').click();
    await expect(page.getByRole('dialog', { name: 'window.png' })).toBeVisible();
  });

  test('[VIS-013] a selection is downloaded, shared and put in a report in one go', async ({
    page,
    browser,
  }) => {
    const user = await signUpWithOrganization(page, 'Selection Roofing');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'business',
      companyName: 'Orchard Lofts',
    });
    const project = await api<{ id: string }>(page, org, '/projects', {
      name: 'Dormer rebuild',
      customerId: customer.id,
    });
    await page.goto(`/app/projects/${project.id}`);
    await page.getByTestId('media-file-input').setInputFiles([
      { name: 'ridge.png', mimeType: 'image/png', buffer: png(64, 48) },
      { name: 'flashing.png', mimeType: 'image/png', buffer: png(48, 64) },
      { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') },
    ]);
    await expect(page.getByTestId('media-tile')).toHaveCount(3);
    await expect(page.getByTestId('media-tile').getByText('Processing')).toHaveCount(0, {
      timeout: 20_000,
    });

    await page.getByRole('button', { name: 'Select', exact: true }).click();
    const bar = page.getByRole('region', { name: 'Selected items' });
    await bar.getByRole('button', { name: 'Select all shown' }).click();
    await expect(bar).toContainText('3 selected');
    await expect(bar.getByTestId('bulk-photo-note')).toContainText('1 other item is left out');

    // Every original is signed for download and audited. (Local storage serves files inline,
    // so the browser's save prompt itself is not checked here.)
    const signing = page.waitForResponse((r) => r.url().endsWith('/api/v1/media/bulk-download'));
    await bar.getByRole('button', { name: 'Download' }).click();
    const signed = (await (await signing).json()) as { files: { fileName: string }[] };
    expect(signed.files.map((f) => f.fileName).sort()).toEqual([
      'flashing.png',
      'notes.pdf',
      'ridge.png',
    ]);
    await expect(page.getByText('Downloading 3 files.')).toBeVisible();

    // The photos, and only the photos, go into one share link.
    await bar.getByRole('button', { name: 'Share…' }).click();
    await page
      .getByRole('dialog', { name: 'Share 2 photos' })
      .getByRole('button', { name: 'Create link' })
      .click();
    const url = new URL(await page.getByTestId('share-url').inputValue());
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    const visitor = await (await browser.newContext()).newPage();
    await visitor.goto(url.pathname + url.hash);
    await expect(visitor.getByTestId('shared-photo')).toHaveCount(2);

    // A new report starts with the photos; adding them again skips both.
    await bar.getByRole('button', { name: 'Add to report…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add 2 photos to a report' });
    await expect(dialog.getByRole('combobox', { name: 'Report' })).toBeEnabled();
    await expect(dialog.getByRole('combobox', { name: 'Report' })).toHaveValue('new');
    await dialog.getByLabel('Report title').fill('Dormer progress');
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Create report' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Dormer progress' })).toBeVisible();
    await expect(page.getByTestId('report-item')).toHaveCount(2);

    await page.goto(`/app/projects/${project.id}`);
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.getByLabel('Select ridge.png').check();
    await bar.getByRole('button', { name: 'Add to report…' }).click();
    const again = page.getByRole('dialog', { name: 'Add 1 photo to a report' });
    await expect(again.getByRole('combobox', { name: 'Report' })).toBeEnabled();
    await expect(again.getByRole('combobox', { name: 'Report' })).toHaveValue(/[0-9a-f-]{36}/);
    await again.getByRole('button', { name: 'Add photos' }).click();
    await expect(
      page.getByText('Added 0 photos to Dormer progress. 1 skipped: Already in the report'),
    ).toBeVisible();
  });
});
