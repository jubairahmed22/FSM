import { createHmac } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { signUpWithOrganization } from './session';

interface Hit {
  headers: IncomingHttpHeaders;
  body: string;
}

/** A stand-in for the customer's system: records requests and answers with queued codes. */
async function receiver() {
  const hits: Hit[] = [];
  const answers: number[] = [];
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      hits.push({ headers: req.headers, body });
      res.statusCode = answers.shift() ?? 200;
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/fsm-events`;
  return { url, hits, answers, close: () => server.close() };
}

function signatureValid(hit: Hit, secret: string) {
  const header = String(hit.headers['fsm-signature']);
  const t = /t=(\d+)/.exec(header)?.[1];
  const expected = createHmac('sha256', secret).update(`${t}.${hit.body}`).digest('hex');
  return header.split(',').includes(`v1=${expected}`);
}

test.describe('[VIS-032] outbound webhooks', () => {
  test('an owner connects an endpoint, receives signed events and replays a failed delivery', async ({
    page,
  }) => {
    const hook = await receiver();
    try {
      await signUpWithOrganization(page, 'Webhook Heating');
      await page.goto('/app/settings/webhooks');
      await page.getByRole('button', { name: 'Add endpoint' }).click();
      const dialog = page.getByRole('dialog', { name: 'Add endpoint' });
      await dialog.getByLabel('Endpoint URL').fill(hook.url);
      await dialog.getByLabel('Description (optional)').fill('Accounts sync');
      await dialog.getByRole('button', { name: 'Add endpoint' }).click();
      await expect(dialog.getByText('Choose at least one event')).toBeVisible();
      await dialog.getByRole('checkbox', { name: 'Customer created' }).check();
      await dialog.getByRole('checkbox', { name: 'Invoice issued' }).check();
      await expectNoA11yViolations(page);
      await dialog.getByRole('button', { name: 'Add endpoint' }).click();

      const secret = (await page.getByTestId('webhook-secret').textContent())!.trim();
      expect(secret).toMatch(/^whsec_/);
      const endpoint = page.getByRole('listitem', { name: hook.url });
      await expect(endpoint).toContainText('Accounts sync');
      await expect(endpoint).toContainText('Customer created, Invoice issued');
      await expect(endpoint).toContainText(`Secret …${secret.slice(-4)}`);
      await page.getByRole('button', { name: 'I have saved it' }).click();
      await expect(page.getByTestId('webhook-secret')).toHaveCount(0);
      await expectNoA11yViolations(page);

      // A business event reaches the endpoint, signed with the secret.
      await page.goto('/app/customers/new');
      await page.getByLabel('First name').fill('Wendy');
      await page.getByLabel('Last name').fill('Hook');
      await page.getByRole('button', { name: 'Create customer' }).click();
      await expect(page.getByRole('heading', { name: 'Wendy Hook' })).toBeVisible();
      await expect.poll(() => hook.hits.length, { timeout: 15_000 }).toBe(1);
      const event = JSON.parse(hook.hits[0]!.body);
      expect(event).toMatchObject({
        type: 'customer.created',
        schema_version: 1,
        data: { object: { type: 'customer' }, actor: { type: 'user' } },
      });
      expect(hook.hits[0]!.headers['fsm-event-id']).toBe(event.id);
      expect(signatureValid(hook.hits[0]!, secret)).toBe(true);

      // The test event fails once (one attempt only), then is sent again from the log.
      hook.answers.push(500);
      await page.goto('/app/settings/webhooks');
      await endpoint.getByRole('button', { name: 'Send test event' }).click();
      await expect.poll(() => hook.hits.length, { timeout: 15_000 }).toBe(2);
      await expect(async () => {
        await page.reload();
        await expect(endpoint.getByRole('link', { name: '1 failed' })).toBeVisible({
          timeout: 1000,
        });
      }).toPass({ timeout: 15_000 });
      await endpoint.getByRole('link', { name: '1 failed' }).click();
      await expect(page.getByRole('heading', { name: 'Webhook delivery log' })).toBeVisible();
      const failed = page.getByTestId('webhook-delivery');
      await expect(failed).toHaveCount(1);
      await expect(failed).toContainText('Test event');
      await expect(failed).toContainText('Failed');
      await expect(failed).toContainText('HTTP 500');
      await failed.getByRole('button', { name: 'Details' }).click();
      await expect(failed).toContainText('"type": "webhook.test"');
      await expect(failed).toContainText('#1');
      await expectNoA11yViolations(page);
      await failed.getByRole('button', { name: 'Send again' }).click();
      await expect.poll(() => hook.hits.length, { timeout: 15_000 }).toBe(3);
      // Same event id on the retry, so the consumer can ignore a duplicate.
      expect(hook.hits[2]!.headers['fsm-event-id']).toBe(hook.hits[1]!.headers['fsm-event-id']);

      await page.goto('/app/settings/webhooks/deliveries');
      await expect(page.getByTestId('webhook-delivery')).toHaveCount(2);
      await expect(async () => {
        await page.reload();
        await expect(page.getByTestId('webhook-delivery').first()).toContainText('Delivered', {
          timeout: 1000,
        });
      }).toPass({ timeout: 15_000 });

      // Rotating keeps the old secret signing during the overlap.
      await page.goto('/app/settings/webhooks');
      await endpoint.getByRole('button', { name: 'Rotate secret' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Rotate secret' }).click();
      const rotated = (await page.getByTestId('webhook-secret').textContent())!.trim();
      expect(rotated).not.toBe(secret);
      await expect(endpoint).toContainText('previous secret also signs until');
      await endpoint.getByRole('button', { name: 'Send test event' }).click();
      await expect.poll(() => hook.hits.length, { timeout: 15_000 }).toBe(4);
      expect(signatureValid(hook.hits[3]!, rotated)).toBe(true);
      expect(signatureValid(hook.hits[3]!, secret)).toBe(true);

      await endpoint.getByRole('button', { name: 'Pause' }).click();
      await expect(endpoint).toContainText('Paused');
      await expect(endpoint.getByRole('button', { name: 'Send test event' })).toBeDisabled();
    } finally {
      hook.close();
    }
  });
});
