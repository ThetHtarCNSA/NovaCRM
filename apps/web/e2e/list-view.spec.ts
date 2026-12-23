import { type APIRequestContext, expect, type Page, test } from '@playwright/test';

// Seeded by `npm run db:seed` (local/CI only).
/** The first visit of a page can be slow while `next dev` compiles it. */
const NAVIGATION = { timeout: 20_000 };
const ADMIN = { email: 'admin@example.co.jp', password: 'demo1234' };
const STANDARD = { email: 'user@example.co.jp', password: 'demo1234' };
const READ_ONLY = { email: 'readonly@example.co.jp', password: 'demo1234' };

/** State-changing API calls need the JSON content type (CSRF defence). */
const JSON_HEADERS = { 'content-type': 'application/json' };

async function logIn(page: Page, user: { email: string; password: string }) {
  await page.goto('/ja/login');
  await page.getByLabel('メールアドレス').fill(user.email);
  await page.getByLabel('パスワード').fill(user.password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page).toHaveURL(/\/ja\/home$/, NAVIGATION);
}

async function createRecord(request: APIRequestContext, object: string, name: string) {
  const res = await request.post(`/api/records/${object}`, {
    headers: JSON_HEADERS,
    data: { data: { Name: name } },
  });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function deleteRecord(request: APIRequestContext, object: string, id: string) {
  await request.delete(`/api/records/${object}/${id}`, { headers: JSON_HEADERS });
}

async function deleteObject(request: APIRequestContext, apiName: string) {
  await request.delete(`/api/metadata/objects/${apiName}`, { headers: JSON_HEADERS });
}

/** Names in the list's name column, top to bottom. */
async function rowNames(page: Page): Promise<string[]> {
  return page.getByTestId('record-row').locator('th').allInnerTexts();
}

const count = (page: Page) => page.getByTestId('record-count');

test.describe('List view (admin)', () => {
  test('open Accounts from the tab, search, sort, open a record', async ({ page }) => {
    const stamp = Date.now().toString(36);
    const prefix = `E2E並び${stamp}`;
    await logIn(page, ADMIN);
    const ids = [];
    for (const suffix of ['B', 'A', 'C']) {
      ids.push(await createRecord(page.request, 'Account', `${prefix} ${suffix}`));
    }

    try {
      await page.getByTestId('nav-tab-Account').click();
      await expect(page).toHaveURL(/\/ja\/o\/Account$/, NAVIGATION);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('取引先');
      await expect(page.getByTestId('nav-tab-Account')).toHaveAttribute('aria-current', 'page');
      await expect(count(page)).toHaveText(/^\d+ 件$/);
      await expect(page.getByRole('button', { name: '新規' })).toBeVisible();

      // Search
      await page.getByRole('searchbox', { name: 'このリストを検索' }).fill(prefix);
      await page.getByRole('searchbox', { name: 'このリストを検索' }).press('Enter');
      await expect(page).toHaveURL(/[?&]q=/, NAVIGATION);
      await expect(count(page)).toHaveText('3 件');
      await expect(page.getByTestId('record-row')).toHaveCount(3);

      // Sort by the record name: ascending, then descending.
      const nameHeader = page.getByTestId('column-Name');
      await nameHeader.getByRole('link').click();
      await expect(page).toHaveURL(/sort=Name&dir=asc/, NAVIGATION);
      await expect(nameHeader).toHaveAttribute('aria-sort', 'ascending');
      await expect.poll(() => rowNames(page)).toEqual(['A', 'B', 'C'].map((s) => `${prefix} ${s}`));
      await nameHeader.getByRole('link').click();
      await expect(page).toHaveURL(/sort=Name&dir=desc/, NAVIGATION);
      await expect(nameHeader).toHaveAttribute('aria-sort', 'descending');
      await expect.poll(() => rowNames(page)).toEqual(['C', 'B', 'A'].map((s) => `${prefix} ${s}`));
      // The search survives sorting.
      await expect(page.getByRole('searchbox', { name: 'このリストを検索' })).toHaveValue(prefix);

      // No match
      await page.getByRole('searchbox', { name: 'このリストを検索' }).fill(`${prefix}存在しない`);
      await page.getByRole('searchbox', { name: 'このリストを検索' }).press('Enter');
      await expect(page.getByTestId('record-empty')).toHaveText('該当するレコードはありません');
      await expect(count(page)).toHaveText('0 件');

      // The name links to the record.
      await page.getByRole('searchbox', { name: 'このリストを検索' }).fill(`${prefix} A`);
      await page.getByRole('searchbox', { name: 'このリストを検索' }).press('Enter');
      await expect(count(page)).toHaveText('1 件');
      await page.getByRole('link', { name: `${prefix} A` }).click();
      await expect(page).toHaveURL(new RegExp(`/ja/o/Account/${ids[1]}$`), NAVIGATION);
      await expect(page.getByTestId('record-name')).toHaveText(`${prefix} A`);
      await expect(page.getByTestId('nav-tab-Account')).toHaveAttribute('aria-current', 'page');
    } finally {
      for (const id of ids) await deleteRecord(page.request, 'Account', id);
    }
  });

  test('次へ / 前へ and the browser Back button keep the cursor history; delete a row', async ({
    page,
  }) => {
    test.slow(); // creates 55 records
    const stamp = Date.now().toString(36);
    const apiName = `E2E_Page_${stamp}__c`;
    await logIn(page, ADMIN);
    const created = await page.request.post('/api/metadata/objects', {
      headers: JSON_HEADERS,
      data: {
        apiName: `E2E_Page_${stamp}`,
        labelJa: `E2Eページ${stamp}`,
        labelEn: `E2E Page ${stamp}`,
        pluralJa: `E2Eページ${stamp}`,
        pluralEn: `E2E Pages ${stamp}`,
        deploymentStatus: 'deployed',
        hasTab: true,
      },
    });
    expect(created.status()).toBe(201);

    try {
      // 55 records = 2 pages of 50, created 11 at a time.
      for (let batch = 0; batch < 5; batch++) {
        await Promise.all(
          Array.from({ length: 11 }, (_, i) =>
            createRecord(page.request, apiName, `P-${String(batch * 11 + i + 1).padStart(3, '0')}`),
          ),
        );
      }
      await page.goto(`/ja/o/${apiName}?sort=Name&dir=asc`);
      await expect(count(page)).toHaveText('55 件', NAVIGATION);
      await expect(page.getByTestId('record-row')).toHaveCount(50);
      await expect(page.getByTestId('page-number')).toHaveText('1 ページ');
      await expect(page.getByRole('button', { name: '前へ' })).toBeDisabled();
      const firstPage = page.url();

      // 次へ
      await page.getByRole('link', { name: '次へ' }).click();
      await expect(page).toHaveURL(/[?&]c=/, NAVIGATION);
      await expect(page.getByTestId('page-number')).toHaveText('2 ページ');
      await expect
        .poll(() => rowNames(page))
        .toEqual(['P-051', 'P-052', 'P-053', 'P-054', 'P-055']);
      await expect(page.getByRole('button', { name: '次へ' })).toBeDisabled();
      await expect(count(page)).toHaveText('55 件');
      const secondPage = page.url();

      // 前へ
      await page.getByRole('link', { name: '前へ' }).click();
      await expect(page).toHaveURL(firstPage, NAVIGATION);
      await expect(page.getByTestId('page-number')).toHaveText('1 ページ');
      expect((await rowNames(page))[0]).toBe('P-001');

      // Browser Back / Forward
      await page.getByRole('link', { name: '次へ' }).click();
      await expect(page).toHaveURL(secondPage, NAVIGATION);
      await page.goBack();
      await expect(page).toHaveURL(firstPage, NAVIGATION);
      await expect(page.getByTestId('page-number')).toHaveText('1 ページ');
      expect((await rowNames(page))[0]).toBe('P-001');
      await page.goForward();
      await expect(page).toHaveURL(secondPage, NAVIGATION);
      await expect
        .poll(() => rowNames(page))
        .toEqual(['P-051', 'P-052', 'P-053', 'P-054', 'P-055']);

      // Delete a row (confirm dialog), the count follows.
      await page
        .getByRole('group', { name: 'P-055 の操作' })
        .getByRole('button', { name: '削除' })
        .click();
      await expect(page.getByRole('dialog')).toContainText('「P-055」を削除しますか？');
      await page.getByRole('dialog').getByRole('button', { name: '削除' }).click();
      await expect(page.getByTestId('setup-status')).toHaveText('「P-055」を削除しました');
      await expect(count(page)).toHaveText('54 件');
      await expect.poll(() => rowNames(page)).toEqual(['P-051', 'P-052', 'P-053', 'P-054']);
    } finally {
      await deleteObject(page.request, apiName);
    }
  });

  test('a custom object created in Setup gets a tab (開発中 for admins only)', async ({
    page,
    browser,
  }) => {
    const stamp = Date.now().toString(36);
    const labelJa = `E2Eタブ${stamp}`;
    const apiName = `E2E_Tab_${stamp}__c`;
    await logIn(page, ADMIN);

    try {
      await page.goto('/ja/setup/objects/new');
      const input = (name: string) => page.getByRole('textbox', { name, exact: true });
      await input('表示ラベル（日本語）').fill(labelJa);
      await input('表示ラベル（英語）').fill(`E2E Tab ${stamp}`);
      await input('複数形の表示ラベル（英語）').fill(`E2E Tabs ${stamp}`);
      await page.getByRole('radio', { name: '開発中' }).check();
      await page
        .getByRole('checkbox', { name: 'カスタムタブを作成してナビゲーションに追加' })
        .click();
      await expect(page.getByTestId(`nav-tab-${apiName}`)).toHaveCount(0);
      await page.getByRole('button', { name: '保存' }).click();
      await expect(page).toHaveURL(
        new RegExp(`/ja/setup/objects/${apiName}\\?status=created$`),
        NAVIGATION,
      );

      // The tab appears at once, with the 開発中 badge.
      const tab = page.getByTestId(`nav-tab-${apiName}`);
      await expect(tab).toHaveText(`${labelJa}開発中`);
      await tab.click();
      await expect(page).toHaveURL(new RegExp(`/ja/o/${apiName}$`), NAVIGATION);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(labelJa);
      await expect(count(page)).toHaveText('0 件');
      await expect(page.getByTestId('record-empty')).toHaveText('レコードはまだありません');
      // 新規 opens the record form (record-form.spec.ts covers it).
      await page.getByRole('button', { name: '新規' }).click();
      await expect(page.getByRole('dialog')).toContainText(`${labelJa}の新規作成`);
      await page.getByRole('dialog').getByRole('button', { name: 'キャンセル' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);

      // A standard user sees neither the tab nor the page.
      const other = await browser.newContext();
      const standard = await other.newPage();
      await logIn(standard, STANDARD);
      await expect(standard.getByTestId('nav-tab-Account')).toBeVisible();
      await expect(standard.getByTestId(`nav-tab-${apiName}`)).toHaveCount(0);
      const res = await standard.goto(`/ja/o/${apiName}`);
      expect(res?.status()).toBe(404);
      await other.close();
    } finally {
      await deleteObject(page.request, apiName);
    }
  });
});

test.describe('List view buttons follow object permissions', () => {
  test('Standard User: 新規 and 編集, no 削除', async ({ page }) => {
    await logIn(page, STANDARD);
    await page.getByTestId('nav-tab-Account').click();
    await expect(page).toHaveURL(/\/ja\/o\/Account$/, NAVIGATION);
    await expect(page.getByRole('button', { name: '新規' })).toBeVisible();
    const firstRow = page.getByTestId('record-row').first();
    await expect(firstRow.getByRole('button', { name: '編集' })).toBeVisible();
    await expect(page.getByRole('button', { name: '削除' })).toHaveCount(0);
  });

  test('Read Only: no 新規, 編集 or 削除', async ({ page }) => {
    await logIn(page, READ_ONLY);
    await page.getByTestId('nav-tab-Account').click();
    await expect(page).toHaveURL(/\/ja\/o\/Account$/, NAVIGATION);
    await expect(page.getByTestId('record-row').first()).toBeVisible();
    await expect(page.getByRole('button', { name: '新規' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '編集' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '削除' })).toHaveCount(0);
  });
});
