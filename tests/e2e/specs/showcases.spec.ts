import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { ORIGIN, signUpWithOrganization } from './session';

const plate = readFileSync(new URL('./fixtures/rating-plate.png', import.meta.url));

async function api<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.ok(), await res.text()).toBe(true);
  return (await res.json()) as T;
}

test.describe('[VIS-029] showcases', () => {
  test('an owner builds a showcase, records consent, approves a photo and publishes it', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const user = await signUpWithOrganization(page, 'Gallery Builders');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Ola',
      lastName: 'Patio',
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '77 Hidden Lane',
      city: 'Springfield',
      region: 'IL',
      countryCode: 'US',
    });
    // A standalone site project: no job, so no job needs completing before publishing.
    const project = await api<{ id: string }>(page, org, '/projects', {
      name: 'Garden terrace',
      customerId: customer.id,
      serviceLocationId: location.id,
    });

    await page.goto(`/app/projects/${project.id}`);
    await page
      .getByTestId('media-file-input')
      .setInputFiles([{ name: 'terrace.png', mimeType: 'image/png', buffer: plate }]);
    await expect(
      page.getByRole('button', { name: /Open terrace\.png/ }).locator('img'),
    ).toBeVisible({ timeout: 30_000 });

    const panel = page.getByRole('region', { name: 'Showcases' });
    await panel.getByRole('button', { name: 'New showcase' }).click();
    await expect(page).toHaveURL(/\/app\/showcases\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Garden terrace' })).toBeVisible();
    await expect(page.getByTestId('publish-blocker')).toHaveText(
      'Record the customer’s consent before publishing.',
    );

    await page.getByRole('button', { name: 'Add photos' }).click();
    const picker = page.getByRole('dialog', { name: 'Add photos to the showcase' });
    await picker.getByRole('checkbox', { name: /terrace\.png/ }).check();
    await picker.getByRole('button', { name: 'Add', exact: true }).click();
    const item = page.getByTestId('showcase-item');
    await expect(item).toHaveCount(1);
    await expect(item).toContainText('Not approved');

    const consent = page.getByRole('form', { name: 'Record consent' });
    await consent.getByLabel('How it was given').selectOption('email');
    await consent.getByLabel('Note (optional)').fill('Agreed by email on handover');
    await consent.getByRole('button', { name: 'Record consent' }).click();
    await expect(page.getByTestId('consent-status')).toHaveText('Granted');
    await expect(page.getByTestId('publish-blocker')).toHaveText(
      'Approve at least one photo before publishing.',
    );

    await item.getByLabel('Public caption').fill('New sandstone terrace');
    await item.getByRole('button', { name: 'Save caption' }).click();
    await expect(page.getByText('Caption saved.')).toBeVisible();
    await item.getByRole('button', { name: 'Approve Photo 1' }).click();
    await expect(item).toContainText('Approved');

    const details = page.getByRole('form', { name: 'Showcase details' });
    await details.getByLabel('Service category').fill('Landscaping');
    await details.getByLabel('Location on the page').selectOption('city');
    await details.getByRole('button', { name: 'Save details' }).click();
    await expect(page.getByText('Shows: Springfield, IL.')).toBeVisible();

    await page.getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByText('Showcase published.')).toBeVisible();
    const href = await page
      .getByRole('link', { name: 'Open the public page' })
      .getAttribute('href');
    expect(href).toMatch(/^\/showcase\/[\w-]+$/);

    // The public page: approved photo, town only, not listed by search engines by default.
    const visitor = await page.context().browser()!.newPage();
    await visitor.goto(`${ORIGIN}${href}`);
    await expect(visitor.getByRole('heading', { level: 1, name: 'Garden terrace' })).toBeVisible();
    await expect(visitor.getByText('Landscaping · Springfield, IL')).toBeVisible();
    await expect(visitor.getByTestId('showcase-public-item')).toHaveCount(1);
    await expect(visitor.getByRole('img', { name: 'New sandstone terrace' })).toBeVisible();
    await expect(visitor.getByText('Hidden Lane')).toHaveCount(0);
    await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);

    // Withdrawn consent takes the page down.
    await consent.getByLabel('Decision').selectOption('withdrawn');
    await consent.getByLabel('How it was given').selectOption('verbal');
    await consent.getByRole('button', { name: 'Record consent' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Record and unpublish' }).click();
    await expect(page.getByTestId('consent-status')).toHaveText('Withdrawn');
    await expect(page.getByText('Draft', { exact: true })).toBeVisible();
    const gone = await visitor.goto(`${ORIGIN}${href}`);
    expect(gone?.status()).toBe(404);
    await visitor.close();

    await page.goto('/app/showcases');
    await expect(page.getByRole('row').filter({ hasText: 'Garden terrace' })).toContainText(
      'Withdrawn',
    );
  });

  test('a publisher chooses showcases for the portfolio and allows one website to embed it', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const user = await signUpWithOrganization(page, 'Portfolio Roofing');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Rae',
      lastName: 'Roof',
    });
    const project = await api<{ id: string }>(page, org, '/projects', {
      name: 'Copper roof',
      customerId: customer.id,
    });
    await page.goto(`/app/projects/${project.id}`);
    await page
      .getByTestId('media-file-input')
      .setInputFiles([{ name: 'roof.png', mimeType: 'image/png', buffer: plate }]);
    await expect(page.getByRole('button', { name: /Open roof\.png/ }).locator('img')).toBeVisible({
      timeout: 30_000,
    });
    const media = await page.request.get(`/api/v1/projects/${project.id}/media`, {
      headers: { 'x-organization-id': org },
    });
    const mediaId = ((await media.json()) as { data: { id: string }[] }).data[0]!.id;
    let s = await api<{ id: string; version: number; items: { id: string }[] }>(
      page,
      org,
      '/showcases',
      { projectId: project.id, title: 'Copper roof', serviceCategory: 'Roofing' },
    );
    s = await api(page, org, `/showcases/${s.id}/items`, { mediaId, caption: 'Finished roof' });
    const send = async (path: string, method: 'PATCH' | 'PUT', data: object) => {
      const res = await page.request.fetch(`/api/v1/showcases/${s.id}${path}`, {
        method,
        headers: { origin: ORIGIN, 'x-organization-id': org },
        data,
      });
      expect(res.ok(), await res.text()).toBe(true);
      return res.json();
    };
    s = await send(`/items/${s.items[0]!.id}`, 'PATCH', { approved: true });
    s = await send('/consent', 'PUT', { status: 'granted', method: 'written', version: s.version });
    await api(page, org, `/showcases/${s.id}/publish`, { version: s.version });

    // Choosing the showcase happens on the showcase itself.
    await page.goto(`/app/showcases/${s.id}`);
    const details = page.getByRole('form', { name: 'Showcase details' });
    await details.getByLabel('Show on the business portfolio').check();
    await details.getByRole('button', { name: 'Save details' }).click();
    await expect(page.getByText('Details saved.')).toBeVisible();

    await page.goto('/app/showcases');
    await page.getByRole('link', { name: 'Portfolio', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Portfolio' })).toBeVisible();
    const form = page.getByRole('form', { name: 'Portfolio settings' });
    await expect(page.getByTestId('portfolio-status')).toHaveText(
      'Not public · 1 published showcase chosen',
    );
    await form.getByLabel('Switch on the public portfolio').check();
    await form.getByLabel('Headline').fill('Roofs we are proud of');
    const sites = form.getByLabel('Websites that may show the gallery');
    await sites.fill('https://www.example.com/gallery');
    await form.getByRole('button', { name: 'Save portfolio' }).click();
    await expect(form.getByRole('alert')).toContainText('is not a website address');
    await sites.fill('https://www.example.com');
    await form.getByRole('button', { name: 'Save portfolio' }).click();
    await expect(page.getByText('Portfolio saved. It is public.')).toBeVisible();
    await expect(page.getByTestId('portfolio-embed-code')).toHaveValue(
      /<iframe src="http:\/\/[^"]+\/portfolio\/[\w-]+\/embed"/,
    );
    const link = (await page.getByTestId('portfolio-link').textContent())!;

    const visitor = await page.context().browser()!.newPage();
    await visitor.goto(link);
    await expect(
      visitor.getByRole('heading', { level: 1, name: 'Roofs we are proud of' }),
    ).toBeVisible();
    await expect(visitor.getByTestId('portfolio-card')).toHaveCount(1);
    await expect(visitor.getByTestId('portfolio-card')).toContainText('Copper roof');
    await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await visitor.getByRole('link', { name: /Copper roof/ }).click();
    await expect(visitor.getByRole('heading', { level: 1, name: 'Copper roof' })).toBeVisible();

    // Only the listed website may frame the gallery; every other page refuses framing.
    const embed = await visitor.request.get(`${link}/embed`);
    expect(embed.status()).toBe(200);
    expect(embed.headers()['content-security-policy']).toContain(
      'frame-ancestors https://www.example.com',
    );
    expect(embed.headers()['x-frame-options']).toBeUndefined();
    const portfolioPage = await visitor.request.get(link);
    expect(portfolioPage.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(portfolioPage.headers()['x-frame-options']).toBe('DENY');
    await visitor.close();
  });
});
