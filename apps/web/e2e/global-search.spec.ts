import { randomUUID } from 'node:crypto';
import type { ProfileSummary } from '@novacrm/shared';
import type { APIRequestContext, Page } from '@playwright/test';
import { ADMIN, expect, test } from './support/fixtures';

/** The first visit of a page can be slow while `next dev` compiles it. */
const NAVIGATION = { timeout: 20_000 };
const JSON_HEADERS = { 'content-type': 'application/json' };

/** Tests run in parallel: each one searches only for its own records. */
const unique = () => randomUUID().slice(0, 8);

async function logIn(page: Page, user = ADMIN) {
  await page.goto('/ja/login');
  await page.getByLabel('メールアドレス').fill(user.email);
  await page.getByLabel('パスワード').fill(user.password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page).toHaveURL(/\/ja\/home$/, NAVIGATION);
}

/** A new admin user, so other tests do not change its 最近使ったデータ. */
async function createUser(request: APIRequestContext) {
  const login = await request.post('/api/auth/login', { headers: JSON_HEADERS, data: ADMIN });
  expect(login.ok()).toBe(true);
  const profiles = (await (await request.get('/api/profiles')).json()) as ProfileSummary[];
  const user = { email: `e2e-search-${unique()}@example.co.jp`, password: 'e2e-pass-1234' };
  const res = await request.post('/api/users', {
    headers: JSON_HEADERS,
    data: { ...user, lastName: 'E2E', profileId: profiles.find((p) => p.isAdmin)!.id },
  });
  expect(res.status(), await res.text()).toBe(201);
  return user;
}

async function createRecord(request: APIRequestContext, object: string, data: object) {
  const res = await request.post(`/api/records/${object}`, {
    headers: JSON_HEADERS,
    data: { data },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

const box = (page: Page) => page.getByTestId('global-search');
const panel = (page: Page) => page.getByTestId('search-panel');
const option = (page: Page, name: string) =>
  page.getByTestId('search-option').filter({ hasText: name });

test.describe('Global search', () => {
  test('dropdown by object, results page, さらに表示', async ({ page, cleanup }) => {
    const stamp = unique();
    await logIn(page);
    for (let i = 0; i < 11; i++) {
      const id = await createRecord(page.request, 'Account', { Name: `サクラ${stamp}商事${i}` });
      cleanup.record('Account', id);
    }
    const phone = `090-${stamp}`;
    const contact = await createRecord(page.request, 'Contact', {
      Name: `担当者${stamp}`,
      Phone: phone,
    });
    cleanup.record('Contact', contact);

    // Hiragana finds katakana; at most 8 in the dropdown.
    await box(page).fill(`さくら${stamp}`);
    await expect(page.getByTestId('search-group-Account').getByTestId('search-option')).toHaveCount(
      8,
    );

    // A match in another field says which; full-width digits are the same.
    await box(page).fill('０９０－'.replace('－', '-') + stamp);
    await expect(option(page, `担当者${stamp}`)).toContainText(`電話: ${phone}`);
    await box(page).press('ArrowDown');
    await box(page).press('Enter');
    await expect(page).toHaveURL(new RegExp(`/ja/o/Contact/${contact}$`), NAVIGATION);
    await expect(box(page)).toHaveValue('');

    // Enter without a chosen row: the results page.
    await box(page).fill(`さくら${stamp}`);
    await box(page).press('Enter');
    await expect(page).toHaveURL(/\/ja\/search\?q=/, NAVIGATION);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      `「さくら${stamp}」の検索結果`,
    );
    await expect(box(page)).toHaveValue(`さくら${stamp}`);
    const section = page.getByTestId('search-section-Account');
    await expect(section.getByRole('heading')).toHaveText('取引先 (10+)');
    await section.getByRole('button', { name: 'さらに表示' }).click();
    await expect(section.getByTestId('search-row')).toHaveCount(11);
    await expect(section.getByRole('heading')).toHaveText('取引先 (11)');
    await expect(section.getByRole('button', { name: 'さらに表示' })).toHaveCount(0);

    // The language switch keeps the search.
    await page.getByRole('link', { name: 'EN', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      `Search results for "さくら${stamp}"`,
      NAVIGATION,
    );

    await page.goto(`/en/search?q=${stamp}nothing`);
    await expect(page.getByTestId('search-message')).toHaveText(
      `No records match "${stamp}nothing"`,
    );
  });

  test('最近使ったデータ when the box is empty; each page view is sent once', async ({
    page,
    request,
    cleanup,
  }) => {
    const stamp = unique();
    await logIn(page, await createUser(request));
    const [first, second] = [`E2E最近A${stamp}`, `E2E最近B${stamp}`];
    const sent: string[] = [];
    page.on('request', (r) => {
      if (r.url().endsWith('/viewed')) sent.push(r.url());
    });
    for (const name of [first, second]) {
      const id = await createRecord(page.request, 'Account', { Name: name });
      cleanup.record('Account', id);
      const viewed = page.waitForResponse((r) => r.url().endsWith(`/${id}/viewed`));
      await page.goto(`/ja/o/Account/${id}`);
      expect((await viewed).status()).toBe(204);
    }
    await box(page).click();
    await expect(panel(page)).toContainText('最近使ったデータ');
    const names = async () => {
      const texts = await page.getByTestId('search-option').allInnerTexts();
      return texts.map((text) => text.split('\n')[0]);
    };
    await expect.poll(names).toEqual([second, first]);
    expect(sent).toHaveLength(2);

    await box(page).press('Escape');
    await expect(panel(page)).toHaveCount(0);
    await box(page).click();
    await option(page, first).click();
    await expect(page.getByTestId('record-name')).toHaveText(first, NAVIGATION);
    await expect(panel(page)).toHaveCount(0);
    await expect.poll(() => sent.length).toBe(3);
  });

  test('Japanese IME: no search and no submit while composing', async ({ page, cleanup }) => {
    const name = `さくら${unique()}`;
    await logIn(page);
    cleanup.record('Account', await createRecord(page.request, 'Account', { Name: name }));
    const queries: string[] = [];
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (url.pathname.endsWith('/search/suggest')) queries.push(url.searchParams.get('q')!);
    });
    const cdp = await page.context().newCDPSession(page);
    await box(page).click();
    for (const text of ['さ', 'さく', 'さくら']) {
      await cdp.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      });
    }
    // Longer than the typing delay: still nothing is sent.
    await page.waitForTimeout(600);
    expect(queries).toEqual([]);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/ja\/home$/);
    await cdp.send('Input.insertText', { text: name });
    await expect.poll(() => queries).toEqual([name]);
    await expect(option(page, name)).toBeVisible();
    await box(page).press('Enter');
    await expect(page).toHaveURL(/\/ja\/search\?q=/, NAVIGATION);
  });

  test('a search stopped by the time limit asks for more details', async ({ page }) => {
    await logIn(page);
    await page.route('**/api/search/suggest*', (route) =>
      route.fulfill({
        status: 422,
        json: {
          code: 'SEARCH_TOO_BROAD',
          message: { ja: '検索条件をもう少し詳しく入力してください', en: 'x' },
          details: null,
        },
      }),
    );
    await box(page).fill('株式会社');
    await expect(panel(page)).toContainText('検索条件をもう少し詳しく入力してください');
  });

  test('phone: the box has its own row and the page does not scroll sideways', async ({
    page,
    cleanup,
  }) => {
    await page.setViewportSize({ width: 375, height: 700 });
    const name = `さくら${unique()}`;
    await logIn(page);
    cleanup.record('Account', await createRecord(page.request, 'Account', { Name: name }));
    await box(page).fill(name);
    await expect(option(page, name)).toBeVisible();
    const size = await box(page).boundingBox();
    expect(size!.width).toBeGreaterThan(300);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true);
  });
});
