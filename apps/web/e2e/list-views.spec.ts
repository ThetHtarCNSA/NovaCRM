import type { APIRequestContext, Page } from '@playwright/test';
import { ADMIN, expect, test } from './support/fixtures';

/** List views (milestone 6-E): selector, editor, sharing, deleted fields. */

const NAVIGATION = { timeout: 20_000 };
const STANDARD = { email: 'user@example.co.jp', password: 'demo1234' };
const JSON_HEADERS = { 'content-type': 'application/json' };

async function logIn(page: Page, user: { email: string; password: string }) {
  await page.goto('/ja/login');
  await page.getByLabel('メールアドレス').fill(user.email);
  await page.getByLabel('パスワード').fill(user.password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page).toHaveURL(/\/ja\/home$/, NAVIGATION);
}

async function post<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const res = await request.post(`/api${path}`, { headers: JSON_HEADERS, data });
  expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

/** A deployed custom object with a number and a picklist field, and three records. */
async function createDeals(request: APIRequestContext, apiName: string) {
  await post(request, '/metadata/objects', {
    apiName,
    labelJa: 'E2E案件',
    labelEn: 'E2E Deal',
    pluralJa: 'E2E案件',
    pluralEn: 'E2E Deals',
    deploymentStatus: 'deployed',
    hasTab: true,
  });
  const o = `${apiName}__c`;
  await post(request, `/metadata/objects/${o}/fields`, {
    apiName: 'E2E_Size',
    type: 'number',
    labelJa: '規模',
    labelEn: 'Size',
    settings: { length: 10, decimal_places: 0 },
  });
  await post(request, `/metadata/objects/${o}/fields`, {
    apiName: 'E2E_Rank',
    type: 'picklist',
    labelJa: 'ランク',
    labelEn: 'Rank',
    picklistValues: ['A', 'B', 'C'],
  });
  for (const [Name, E2E_Size__c, E2E_Rank__c] of [
    ['小', '10', 'A'],
    ['中', '50', 'B'],
    ['大', '100', 'C'],
  ]) {
    await post(request, `/records/${o}`, { data: { Name, E2E_Size__c, E2E_Rank__c } });
  }
  return o;
}

const selector = (page: Page) => page.getByTestId('list-view-selector');
const rows = (page: Page) => page.getByTestId('record-row').locator('th').allInnerTexts();

async function chooseSetting(page: Page, name: string) {
  await page.getByTestId('list-view-settings').click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

test('create with 1 AND (2 OR 3), columns and order; remembered; rename; delete', async ({
  page,
  cleanup,
}) => {
  const apiName = `E2E_Lv${Date.now().toString(36)}`;
  cleanup.object(`${apiName}__c`);
  await logIn(page, ADMIN);
  const o = await createDeals(page.request, apiName);
  await page.goto(`/ja/o/${o}`);
  await expect(selector(page)).toContainText('すべてのE2E案件', NAVIGATION);

  await chooseSetting(page, '新規');
  const dialog = page.getByTestId('list-view-dialog');
  await dialog.getByLabel('リストビュー名').fill('大きい案件');
  const add = dialog.getByRole('button', { name: '+ 条件を追加' });
  await add.click();
  const first = dialog.getByTestId('condition-1');
  await first.getByLabel('項目').selectOption({ label: '規模' });
  await first.getByLabel('演算子').selectOption('gte');
  await first.getByLabel('値').fill('２０');
  for (const [number, rank] of [
    [2, 'A'],
    [3, 'C'],
  ] as const) {
    await add.click();
    const row = dialog.getByTestId(`condition-${number}`);
    await row.getByLabel('項目').selectOption({ label: 'ランク' });
    await row.getByLabel(rank, { exact: true }).check();
  }
  const logic = dialog.getByLabel('条件ロジック');
  await logic.fill('1 AND 2 OR 3');
  await expect(dialog.getByText('AND と OR を混在させる場合は')).toBeVisible();
  await logic.fill('1 AND (2 OR 3)');
  // Size first: ↑ until it is at the top.
  const up = dialog.getByRole('button', { name: /^規模.*上/ });
  while (await up.isEnabled()) await up.click();
  await expect(dialog.getByTestId('view-columns').locator('li').first()).toContainText('規模');
  await dialog.getByRole('button', { name: '保存' }).click();

  await expect(selector(page)).toContainText('大きい案件', NAVIGATION);
  await expect.poll(() => rows(page)).toEqual(['大']);
  await expect(page.locator('thead th').first()).toContainText('規模');

  // Another visit without a view in the URL opens the last one.
  await expect(async () => {
    await page.goto(`/ja/o/${o}`);
    await expect(selector(page)).toContainText('大きい案件', { timeout: 3_000 });
  }).toPass(NAVIGATION);

  await chooseSetting(page, '名前を変更');
  await page.getByRole('dialog').getByLabel('リストビュー名').fill('重要案件');
  await page.getByRole('dialog').getByRole('button', { name: '保存' }).click();
  await expect(selector(page)).toContainText('重要案件', NAVIGATION);

  await chooseSetting(page, '削除');
  await page.getByRole('dialog').getByRole('button', { name: '削除' }).click();
  await expect(selector(page)).toContainText('すべてのE2E案件', NAVIGATION);
  await expect.poll(async () => (await rows(page)).length).toBe(3);
});

test('a shared view, and a deleted filter field: warning, 要修正, fixed again', async ({
  page,
  browser,
  cleanup,
}) => {
  const apiName = `E2E_Sh${Date.now().toString(36)}`;
  cleanup.object(`${apiName}__c`);
  await logIn(page, ADMIN);
  const o = await createDeals(page.request, apiName);
  await page.goto(`/ja/o/${o}`);
  await chooseSetting(page, '新規');
  const dialog = page.getByTestId('list-view-dialog');
  await dialog.getByLabel('リストビュー名').fill('全員のBランク');
  await dialog.getByLabel('全員と共有').check();
  await dialog.getByRole('button', { name: '+ 条件を追加' }).click();
  await dialog.getByLabel('項目').first().selectOption({ label: 'ランク' });
  await dialog.getByLabel('B', { exact: true }).check();
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect.poll(() => rows(page), NAVIGATION).toEqual(['中']);
  const url = page.url();

  // The Standard User uses it, but cannot share or change it.
  const other = await browser.newPage();
  await logIn(other, STANDARD);
  await other.goto(`/ja/o/${o}`);
  await selector(other).click();
  await other.getByRole('menuitem', { name: '全員のBランク' }).click();
  await expect.poll(() => rows(other), NAVIGATION).toEqual(['中']);
  await other.getByTestId('list-view-settings').click();
  await expect(other.getByRole('menuitem', { name: '編集' })).toBeDisabled();
  await other.getByRole('menuitem', { name: '新規' }).click();
  await expect(other.getByTestId('list-view-dialog')).toBeVisible();
  await expect(other.getByLabel('全員と共有')).toHaveCount(0);
  await other.close();

  // Deleting the field names the view first.
  await page.goto(`/ja/setup/objects/${o}/fields/E2E_Rank__c`);
  await page.getByRole('button', { name: '削除' }).first().click();
  const warning = page.getByTestId('delete-field-list-views');
  await expect(warning).toContainText('全員のBランク', NAVIGATION);
  await expect(warning).toContainText('要修正');
  await page.getByRole('dialog').getByRole('button', { name: '項目を削除' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0, NAVIGATION);

  await page.goto(url);
  await expect(page.getByTestId('list-view-problem')).toContainText('修正が必要', NAVIGATION);
  await expect(page.getByTestId('record-row')).toHaveCount(0);
  await expect(page.getByText('要修正').first()).toBeVisible();
  await chooseSetting(page, '編集');
  await dialog.getByRole('button', { name: '条件 1 を削除' }).click();
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect.poll(async () => (await rows(page)).length, NAVIGATION).toBe(3);
});

const column = (page: Page, value: string) => page.getByTestId(`kanban-column-${value}`);
const cards = (page: Page, value: string) => column(page, value).getByTestId('kanban-card');

/** Drags a card with the mouse, in steps like a person (dnd-kit needs moves). */
async function drag(page: Page, name: string, to: string) {
  const card = page.getByTestId('kanban-card').filter({ hasText: name });
  const from = (await card.boundingBox())!;
  const target = (await column(page, to).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height - 6);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height, { steps: 4 });
  await page.mouse.move(target.x + target.width / 2, target.y + 60, { steps: 12 });
  await page.mouse.up();
}

test('Kanban: totals, drag a card, a refused move goes back, 「移動」 menu, Read Only', async ({
  page,
  browser,
  cleanup,
}) => {
  const apiName = `E2E_Kb${Date.now().toString(36)}`;
  cleanup.object(`${apiName}__c`);
  await logIn(page, ADMIN);
  const o = await createDeals(page.request, apiName);
  await post(page.request, `/metadata/objects/${o}/fields`, {
    apiName: 'E2E_Amount',
    type: 'currency',
    labelJa: '金額',
    labelEn: 'Amount',
  });
  await post(page.request, `/records/${o}`, {
    data: { Name: '特大', E2E_Rank__c: 'A', E2E_Amount__c: '1200' },
  });
  // C becomes inactive: its column stays while a record has it, but takes no cards.
  const patched = await page.request.patch(`/api/metadata/objects/${o}/fields/E2E_Rank__c`, {
    headers: JSON_HEADERS,
    data: { picklistValues: ['A', 'B'] },
  });
  expect(patched.ok(), await patched.text()).toBe(true);

  await page.goto(`/ja/o/${o}`);
  await page.getByRole('link', { name: 'かんばん' }).click();
  await expect(cards(page, 'A')).toHaveCount(2, NAVIGATION);
  await expect(column(page, 'A').getByTestId('kanban-sum')).toHaveText('¥1,200');
  await expect(column(page, 'B').getByTestId('kanban-sum')).toHaveText('¥0');
  await expect(column(page, 'C')).toContainText('(無効)');

  const saved = page.waitForResponse((r) => r.request().method() === 'PATCH');
  await drag(page, '特大', 'B');
  await expect(cards(page, 'B')).toHaveCount(2);
  await expect(column(page, 'B').getByTestId('kanban-sum')).toHaveText('¥1,200');
  await expect(column(page, 'B').getByTestId('kanban-count')).toHaveText('2 件');
  expect((await saved).status()).toBe(200);
  await page.reload();
  await expect(cards(page, 'B').filter({ hasText: '特大' })).toBeVisible(NAVIGATION);

  const refused = page.waitForResponse((r) => r.request().method() === 'PATCH');
  await drag(page, '特大', 'C');
  expect((await refused).status()).toBe(400);
  await expect(page.getByTestId('setup-status')).toContainText('「特大」を移動できませんでした');
  await expect(cards(page, 'B').filter({ hasText: '特大' })).toBeVisible();
  await expect(cards(page, 'C')).toHaveCount(1);
  await expect(column(page, 'B').getByTestId('kanban-sum')).toHaveText('¥1,200');

  await page.getByRole('button', { name: '「特大」を移動' }).click();
  await page.getByRole('menuitem', { name: '(なし)' }).click();
  await expect(cards(page, '')).toHaveCount(1);
  await expect(page.getByTestId('setup-status')).toBeEmpty();

  // The board is remembered; without edit permission nothing can be moved.
  const other = await browser.newPage();
  await logIn(other, { email: 'readonly@example.co.jp', password: 'demo1234' });
  await other.goto(`/ja/o/${o}?view=all&display=kanban`);
  await expect(cards(other, 'A')).toHaveCount(1, NAVIGATION);
  await expect(other.getByRole('button', { name: /を移動$/ })).toHaveCount(0);
  await expect(other.getByRole('button', { name: 'CSV エクスポート' })).toHaveCount(0);
  await other.close();
});

test('inline edit: Enter saves, wrong value stays with its message, Esc cancels; CSV', async ({
  page,
  cleanup,
}) => {
  const apiName = `E2E_In${Date.now().toString(36)}`;
  cleanup.object(`${apiName}__c`);
  await logIn(page, ADMIN);
  const o = await createDeals(page.request, apiName);
  await page.goto(`/ja/o/${o}?view=all&sort=E2E_Size__c&dir=asc`);
  const row = page.getByTestId('record-row').filter({ hasText: '小' });
  await expect(row).toBeVisible(NAVIGATION);
  const editor = page.getByTestId('inline-editor');

  await row.getByText('10', { exact: true }).dblclick();
  await editor.getByRole('textbox').fill('abc');
  await editor.getByRole('textbox').press('Enter');
  await expect(editor.getByRole('alert')).toBeVisible();
  await editor.getByRole('textbox').fill('１，５００');
  await editor.getByRole('textbox').press('Enter');
  await expect(editor).toHaveCount(0);
  await expect(row).toContainText('1,500');

  await row.getByRole('button', { name: '小 の ランク を編集' }).press('F2');
  await editor.getByRole('combobox').selectOption('B');
  await editor.getByRole('combobox').press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(row).toContainText('A');

  // The Enter that confirms a Japanese conversion does not save the cell.
  await row.getByRole('button', { name: /^小 の .*名.* を編集$/ }).click();
  const input = editor.getByRole('textbox');
  await input.press('End');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'がた', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key: 'Enter',
    windowsVirtualKeyCode: 229,
  });
  await expect(editor).toBeVisible();
  await cdp.send('Input.insertText', { text: '型' });
  await expect(input).toHaveValue('小型');
  await input.press('Escape');
  await expect(editor).toHaveCount(0);

  // The change is really saved.
  await page.reload();
  await expect.poll(() => rows(page), NAVIGATION).toEqual(['中', '大', '小']);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'CSV エクスポート' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^E2E案件_\d{8}\.csv$/);
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  expect(text.startsWith('\uFEFF')).toBe(true);
  const lines = text.slice(1).trim().split('\r\n');
  expect(lines[0]).toContain('規模');
  expect(lines.slice(1).map((l) => l.split(',')[0])).toEqual(['中', '大', '小']);
  expect(lines[3]).toContain('1500');
});
