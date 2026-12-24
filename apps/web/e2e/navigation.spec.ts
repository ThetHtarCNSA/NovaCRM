import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { ADMIN, expect, test } from './support/fixtures';
import { navReady } from './support/nav';

// Main tab bar on one line with 「さらに表示」 (Salesforce) and the ⚙ Setup
// menu of the header. Seeded by `db:seed` (E2E database only).
const NAVIGATION = { timeout: 20_000 };
const STANDARD = { email: 'user@example.co.jp', password: 'demo1234' };
const JSON_HEADERS = { 'content-type': 'application/json' };
const OBJECT_COUNT = 20;

async function logIn(page: Page, user: { email: string; password: string }) {
  await page.goto('/ja/login');
  await page.getByLabel('メールアドレス').fill(user.email);
  await page.getByLabel('パスワード').fill(user.password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page).toHaveURL(/\/ja\/home$/, NAVIGATION);
}

/** Tabs shown in the bar (links), top-level only. */
const barTabs = (page: Page) => page.getByTestId('app-nav').locator('a[data-testid^="nav-tab-"]');

/** Every visible tab and the 「さらに表示」 button sit on the same line as ホーム. */
async function expectOneLine(page: Page) {
  const nav = await navReady(page);
  const items = nav.locator('a[data-testid^="nav-tab-"], [data-testid="nav-more"]');
  const boxes = await items.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top), right: r.right };
    }),
  );
  expect(boxes.length).toBeGreaterThan(0);
  expect(new Set(boxes.map((b) => b.top)).size, 'tabs on one line').toBe(1);
  const navBox = (await nav.boundingBox())!;
  expect(navBox.height).toBeLessThan(50); // one 44px row + border
  // Nothing is cut off at the right edge.
  for (const b of boxes) expect(b.right).toBeLessThanOrEqual(navBox.x + navBox.width + 0.5);
}

async function openMore(page: Page): Promise<Locator> {
  await page.getByTestId('nav-more').click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}

// One worker runs these tests in order, with one set of 20 objects.
test.describe.configure({ mode: 'default' });

test.describe('Main tab bar with 20 objects', () => {
  const stamp = Date.now().toString(36);
  const apiNames = Array.from(
    { length: OBJECT_COUNT },
    (_, i) => `E2E_Nav_${stamp}_${String(i + 1).padStart(2, '0')}__c`,
  );
  const labelJa = (i: number) => `E2Eナビ${stamp}-${String(i + 1).padStart(2, '0')}`;
  /** Created last, so it is the last tab (tabs: standard objects, then creation order). */
  const devApiName = apiNames[OBJECT_COUNT - 1]!;
  let admin: APIRequestContext;

  test.beforeAll(async ({ playwright }, testInfo) => {
    admin = await playwright.request.newContext({ baseURL: testInfo.project.use.baseURL });
    const login = await admin.post('/api/auth/login', { headers: JSON_HEADERS, data: ADMIN });
    expect(login.ok()).toBe(true);
    for (const [i, apiName] of apiNames.entries()) {
      const res = await admin.post('/api/metadata/objects', {
        headers: JSON_HEADERS,
        data: {
          apiName: apiName.replace(/__c$/, ''),
          labelJa: labelJa(i),
          labelEn: `E2E Nav ${stamp} ${i + 1}`,
          pluralJa: labelJa(i),
          pluralEn: `E2E Nav ${stamp} ${i + 1}s`,
          deploymentStatus: apiName === devApiName ? 'in_development' : 'deployed',
          hasTab: true,
        },
      });
      expect(res.status(), `create ${apiName}: ${await res.text()}`).toBe(201);
    }
  });

  test.afterAll(async () => {
    for (const apiName of [...apiNames].reverse()) {
      await admin.delete(`/api/metadata/objects/${apiName}`, { headers: JSON_HEADERS });
    }
    await admin.dispose();
  });

  test('one line; the rest is in 「さらに表示」; an overflow tab opens and stays visible', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await logIn(page, ADMIN);
    await expectOneLine(page);
    await expect(page.getByTestId('nav-tab-home')).toHaveAttribute('aria-current', 'page');

    // Every one of our objects is in the bar or in the menu, exactly once. (Other tests
    // create objects in parallel, so the total number of tabs is not fixed.)
    const keys = async (selector: string, prefix: string) =>
      (
        await page
          .locator(selector)
          .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!))
      ).map((id) => id.slice(prefix.length));
    const inBar = await keys('[data-testid="app-nav"] a[data-testid^="nav-tab-"]', 'nav-tab-');
    await openMore(page);
    const inMenu = await keys('[role="menu"] [data-testid^="nav-more-item-"]', 'nav-more-item-');
    expect(inBar.length).toBeGreaterThan(1);
    expect(inMenu.length).toBeGreaterThan(0);
    expect(inBar.filter((k) => inMenu.includes(k))).toEqual([]);
    for (const apiName of apiNames) {
      expect(
        [...inBar, ...inMenu].filter((k) => k === apiName),
        apiName,
      ).toHaveLength(1);
    }

    // The 開発中 badge is shown in the menu too (admins only).
    const devItem = page.getByTestId(`nav-more-item-${devApiName}`);
    await expect(devItem).toHaveText(`${labelJa(OBJECT_COUNT - 1)}開発中`);

    // Open an object from the menu: its tab is swapped into the bar, still one line.
    await devItem.click();
    await expect(page).toHaveURL(new RegExp(`/ja/o/${devApiName}$`), NAVIGATION);
    const active = page.getByTestId(`nav-tab-${devApiName}`);
    await expect(active).toBeVisible();
    await expect(active).toHaveAttribute('aria-current', 'page');
    await expectOneLine(page);
    await openMore(page);
    await expect(page.getByTestId(`nav-more-item-${devApiName}`)).toHaveCount(0);
    await page.keyboard.press('Escape');

    // A record page of the object keeps its tab in the bar too (records go with the object).
    const res = await page.request.post(`/api/records/${devApiName}`, {
      headers: JSON_HEADERS,
      data: { data: { Name: 'ナビ確認' } },
    });
    expect(res.status()).toBe(201);
    const { id } = (await res.json()) as { id: string };
    await page.goto(`/ja/o/${devApiName}/${id}`);
    await expect(page.getByTestId('record-name')).toHaveText('ナビ確認', NAVIGATION);
    await expect(page.getByTestId(`nav-tab-${devApiName}`)).toHaveAttribute('aria-current', 'page');
    await expectOneLine(page);
  });

  test('keyboard: open 「さらに表示」 with Enter, move with the arrows, close with Esc', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await logIn(page, ADMIN);
    await navReady(page);
    const more = page.getByTestId('nav-more');
    await more.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem').nth(1)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(more).toBeFocused();
    // Enter on an item opens it.
    await page.keyboard.press('Enter');
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    const href = await menu.getByRole('menuitem').first().getAttribute('href');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`${href}$`), NAVIGATION);
  });

  test('resizing the window and switching the language recalculate the bar', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 800 });
    await logIn(page, ADMIN);
    await expectOneLine(page);
    const wide = await barTabs(page).count();

    await page.setViewportSize({ width: 1000, height: 800 });
    await expect.poll(() => barTabs(page).count()).toBeLessThan(wide);
    await expectOneLine(page);

    await page.setViewportSize({ width: 1600, height: 800 });
    await expect.poll(() => barTabs(page).count()).toBe(wide);

    // English labels have other widths: measured again, still one line.
    await page.getByRole('link', { name: 'EN' }).click();
    await expect(page).toHaveURL(/\/en\/home$/, NAVIGATION);
    await expect(page.getByTestId('nav-tab-home')).toHaveText('Home');
    await expectOneLine(page);
    await expect(page.getByTestId('nav-more')).toHaveText('More');
    const menu = await openMore(page);
    await expect(page.getByTestId(`nav-more-item-${devApiName}`)).toHaveText(
      `E2E Nav ${stamp} ${OBJECT_COUNT}sIn dev`,
    );
    await expect(menu.getByRole('menuitem').first()).toBeVisible();
  });

  test('phone width: ホーム + 「さらに表示」 with every object', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await logIn(page, ADMIN);
    await expectOneLine(page);
    await expect(barTabs(page)).toHaveCount(1);
    await expect(page.getByTestId('nav-tab-home')).toBeVisible();
    await openMore(page);
    for (const apiName of ['Account', 'Contact', 'Lead', 'Opportunity', ...apiNames]) {
      await expect(page.getByTestId(`nav-more-item-${apiName}`), apiName).toBeVisible();
    }
    await page.getByTestId('nav-more-item-Account').click();
    await expect(page).toHaveURL(/\/ja\/o\/Account$/, NAVIGATION);
    // On a phone the current object stays in the menu, marked as current.
    await expect(barTabs(page)).toHaveCount(1);
    await openMore(page);
    await expect(page.getByTestId('nav-more-item-Account')).toHaveAttribute('aria-current', 'page');
  });

  test('Standard User: no ⚙ Setup menu; deployed objects only', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await logIn(page, STANDARD);
    await expectOneLine(page);
    await expect(page.getByTestId('user-initials')).toBeVisible();
    await expect(page.getByTestId('setup-menu-button')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '設定メニューを開く' })).toHaveCount(0);
    await openMore(page);
    await expect(page.getByTestId(`nav-more-item-${apiNames[OBJECT_COUNT - 2]}`)).toBeVisible();
    await expect(page.getByTestId(`nav-more-item-${devApiName}`)).toHaveCount(0);
    await page.keyboard.press('Escape');
    // /setup is still protected.
    await page.goto('/ja/setup');
    await expect(page).toHaveURL(/\/ja\/home$/, NAVIGATION);
  });
});

test.describe('⚙ Setup menu (admin)', () => {
  test('left of the avatar; keyboard opens it and 「設定」 goes to Setup', async ({ page }) => {
    await logIn(page, ADMIN);
    const gear = page.getByRole('button', { name: '設定メニューを開く' });
    await expect(gear).toBeVisible();
    const gearBox = (await gear.boundingBox())!;
    const avatarBox = (await page.getByTestId('user-initials').boundingBox())!;
    expect(gearBox.x + gearBox.width).toBeLessThanOrEqual(avatarBox.x);

    await gear.focus();
    await page.keyboard.press('Enter');
    const item = page.getByRole('menuitem', { name: '設定' });
    await expect(item).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/ja\/setup\/objects$/, NAVIGATION);

    // English label.
    await page.getByRole('link', { name: 'EN' }).click();
    await expect(page).toHaveURL(/\/en\/setup\/objects$/, NAVIGATION);
    await page.getByRole('button', { name: 'Open setup menu' }).click();
    await expect(page.getByRole('menuitem', { name: 'Setup' })).toBeVisible();
  });
});
