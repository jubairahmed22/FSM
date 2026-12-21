import { expect, test, type Page } from './test';
import { expectNoA11yViolations } from './a11y';
import { ORIGIN, signUpWithOrganization } from './session';

async function call<T>(page: Page, org: string, path: string, data: object, status = 201) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': org },
    data,
  });
  expect(res.status(), await res.text()).toBe(status);
  return (await res.json()) as T;
}

/** What the device holds for offline use: saved visit ids and whether the offline page is kept. */
function deviceCache(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('fsm-field-cache', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('entries');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const req = db.transaction('entries').objectStore('entries').getAllKeys();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    const shell = await caches.match('/field/offline');
    return { keys: keys.map(String).sort(), shell: Boolean(shell) };
  });
}

test.describe('[TEC-007] offline read cache', () => {
  test('assigned work opens without signal, offline changes sync or show their conflict, sign-out wipes the copy', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const user = await signUpWithOrganization(page, 'Offline Read Plumbing');
    const org = user.organization.id;
    const me = (await (await page.request.get('/api/v1/me')).json()) as { user: { id: string } };
    const customer = await call<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Cellar',
      lastName: 'Carter',
      phone: '+15555550199',
    });
    const location = await call<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '9 Well St',
      city: 'Springfield',
      countryCode: 'US',
      accessInstructions: 'Key under the blue pot',
    });
    const book = async (title: string, hoursAhead: number) => {
      const job = await call<{ id: string; number: string }>(page, org, '/jobs', {
        customerId: customer.id,
        serviceLocationId: location.id,
        title,
      });
      const start = new Date(Date.now() + hoursAhead * 60 * 60_000);
      start.setUTCSeconds(0, 0);
      const booked = await call<{ visits: { id: string; version: number }[] }>(
        page,
        org,
        `/jobs/${job.id}/visits`,
        {
          startAt: start.toISOString(),
          endAt: new Date(start.getTime() + 60 * 60_000).toISOString(),
          assigneeIds: [me.user.id],
        },
      );
      return { job, visit: booked.visits[0]! };
    };
    const soon = await book('Leaking valve', 1);
    const doomed = await book('Drain survey', 2);
    const later = await book('Boiler service', 4 * 24);

    // With a connection, Today saves the list and the details of the visits due soonest.
    await page.goto('/field/today');
    await expect(
      page.getByRole('link', { name: `${later.job.number} Boiler service, Cellar Carter` }),
    ).toBeVisible();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect
      .poll(() => deviceCache(page), { timeout: 30_000 })
      .toEqual({
        keys: ['meta', 'today', `visit:${doomed.visit.id}`, `visit:${soon.visit.id}`].sort(),
        shell: true,
      });

    // No signal: the visit still opens, from the copy on the device.
    await context.setOffline(true);
    await page.goto(`/field/visits/${soon.visit.id}`);
    await expect(page).toHaveURL(/\/field\/offline\?from=/);
    await expect(page.getByRole('heading', { level: 1, name: 'Leaking valve' })).toBeVisible();
    await expect(page.getByTestId('offline-banner')).toContainText('You are offline.');
    await expect(page.getByTestId('offline-banner')).toContainText('It may be out of date.');
    await expect(page.getByText('Key under the blue pot')).toBeVisible();
    await expectNoA11yViolations(page);

    // Changes made offline are queued as usual.
    await page.getByRole('button', { name: 'On my way' }).click();
    await expect(page.getByTestId('visit-status')).toHaveText('En route');
    await expect(page.getByTestId('sync-status')).toHaveText('1 waiting to sync · offline');

    // The saved list: the visit four days out is listed but its details were not kept.
    await page.getByRole('link', { name: 'Today' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    await expect(
      page.getByRole('listitem', { name: /Boiler service.*not saved for offline use/ }),
    ).toBeVisible();
    await page
      .getByRole('link', { name: `${doomed.job.number} Drain survey, Cellar Carter` })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Drain survey' })).toBeVisible();
    await page.getByRole('button', { name: 'On my way' }).click();
    await expect(page.getByTestId('sync-status')).toHaveText('2 waiting to sync · offline');

    // Meanwhile the office cancels that visit.
    await call(
      page,
      org,
      `/visits/${doomed.visit.id}/cancel`,
      { reason: 'Customer rebooked', version: doomed.visit.version },
      200,
    );

    // Back online: the first change goes through; the conflict is shown, not lost.
    await context.setOffline(false);
    await expect(page.getByTestId('sync-status')).toHaveText('1 failed to sync', {
      timeout: 30_000,
    });
    const field = (await (
      await page.request.get(`/api/v1/field/visits/${soon.visit.id}`, {
        headers: { 'x-organization-id': org },
      })
    ).json()) as { status: string };
    expect(field.status).toBe('en_route');
    await page.goto('/field/sync');
    await expect(page.getByText(/On my way · J-\d+/)).toBeVisible();
    await page.getByRole('button', { name: 'Discard…' }).click();
    await page.getByRole('button', { name: 'Discard for good' }).click();
    await expect(page.getByTestId('sync-status')).toHaveText('All changes saved');

    // Signing out (on Profile) removes the copy from the device.
    await page
      .getByRole('navigation', { name: 'Field' })
      .getByRole('link', { name: 'Profile' })
      .click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    await expect.poll(() => deviceCache(page)).toEqual({ keys: [], shell: false });
  });
});
