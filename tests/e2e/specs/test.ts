import { test as base, expect, type Page } from '@playwright/test';

export { expect, type Page };

/**
 * Office and field pages are `inert` until React has hydrated them (HydrationGate), because a
 * value entered before then is reset. People cannot type into them early; Playwright can, by
 * script, so `goto` waits for the page to be ready the way a person would.
 */
export const test = base.extend({
  page: async ({ page }, use) => {
    const goto = page.goto.bind(page);
    page.goto = async (...args: Parameters<Page['goto']>) => {
      const response = await goto(...args);
      await page
        .locator('#main [inert]')
        .first()
        .waitFor({ state: 'detached', timeout: 15_000 })
        .catch(() => {
          // Pages without the gate (public pages, sign-in) have nothing to wait for.
        });
      return response;
    };
    await use(page);
  },
});
