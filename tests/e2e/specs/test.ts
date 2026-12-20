import { test as base, expect, type Page } from '@playwright/test';

export { expect, type Page };

const PATCHED = Symbol.for('fsm.goto-waits-for-hydration');

/**
 * Pages are `inert` until React has hydrated them (HydrationGate), because a value entered
 * before then is reset. People cannot type into them early; Playwright can, by script, so
 * `goto` waits for the page to be ready the way a person would. The patch is on the Page
 * prototype so pages opened in extra contexts (a customer's browser) wait too.
 */
export const test = base.extend({
  page: async ({ page }, use) => {
    const proto = Object.getPrototypeOf(page) as Page & { [PATCHED]?: boolean };
    if (!proto[PATCHED]) {
      const goto = proto.goto;
      proto.goto = async function (this: Page, ...args: Parameters<Page['goto']>) {
        const response = await goto.apply(this, args);
        await this.locator('[data-hydration-gate][inert]')
          .first()
          .waitFor({ state: 'detached', timeout: 15_000 })
          .catch(() => {
            // Nothing to wait for: the page was already ready.
          });
        return response;
      };
      proto[PATCHED] = true;
    }
    await use(page);
  },
});
