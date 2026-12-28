import { randomUUID } from 'node:crypto';
import type { APIRequestContext, Page } from '@playwright/test';
import { ADMIN, expect, test } from './support/fixtures';
import { openTab } from './support/nav';

/** Reports (milestone 6-F): builder, chart, joins, folders, CSV, fiscal year. */

const NAVIGATION = { timeout: 20_000 };
const STANDARD = { email: 'user@example.co.jp', password: 'demo1234' };
const JSON_HEADERS = { 'content-type': 'application/json' };
/** The tests of this file start together: the time alone is not unique. */
const uniqueSuffix = () => randomUUID().slice(0, 8);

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

/** A parent object 会社 with three records and its child 案件 (two of 東, one of 西). */
async function createObjects(request: APIRequestContext, suffix: string) {
  const create = async (apiName: string, label: string) => {
    await post(request, '/metadata/objects', {
      apiName,
      labelJa: label,
      labelEn: apiName,
      pluralJa: label,
      pluralEn: apiName,
      deploymentStatus: 'deployed',
      allowReports: true,
    });
    return `${apiName}__c`;
  };
  const parent = await create(`E2E_RpP${suffix}`, `会社${suffix}`);
  const child = await create(`E2E_RpC${suffix}`, `案件${suffix}`);
  const { id } = (await (await request.get(`/api/metadata/objects/${parent}`)).json()) as {
    id: string;
  };
  const fields = [
    {
      apiName: 'E2E_Size',
      type: 'number',
      labelJa: '規模',
      settings: { length: 10, decimal_places: 0 },
    },
    { apiName: 'E2E_Rank', type: 'picklist', labelJa: 'ランク', picklistValues: ['A', 'B'] },
    { apiName: 'E2E_Day', type: 'date', labelJa: '日付' },
    {
      apiName: 'E2E_Parent',
      type: 'lookup',
      labelJa: '親会社',
      settings: {
        related_object_id: id,
        related_list_label_ja: '案件',
        related_list_label_en: 'Deals',
        on_delete: 'clear',
      },
    },
  ];
  for (const f of fields) {
    await post(request, `/metadata/objects/${child}/fields`, { labelEn: f.apiName, ...f });
  }
  const ids: string[] = [];
  for (const Name of ['東', '西', '案件なし']) {
    ids.push((await post<{ id: string }>(request, `/records/${parent}`, { data: { Name } })).id);
  }
  const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
  for (const [Name, size, rank, day, owner] of [
    ['一', '10', 'A', today, ids[0]],
    ['二', '20', 'A', '2020-01-01', ids[0]],
    ['三', '60', 'B', today, ids[1]],
  ]) {
    await post(request, `/records/${child}`, {
      data: { Name, E2E_Size__c: size, E2E_Rank__c: rank, E2E_Day__c: day, E2E_Parent__c: owner },
    });
  }
  return { parent, child };
}

const groups = (page: Page) =>
  page
    .getByTestId('report-group')
    .evaluateAll((rows) => rows.map((r) => [...r.children].map((c) => c.textContent)));

test('summary report with a chart: build, save, edit, CSV', async ({ page, cleanup }) => {
  const suffix = uniqueSuffix();
  cleanup.object(`E2E_RpP${suffix}__c`);
  cleanup.object(`E2E_RpC${suffix}__c`);
  await logIn(page, ADMIN);
  await createObjects(page.request, suffix);

  await page.goto('/ja/home');
  await openTab(page, 'reports');
  await page.getByRole('link', { name: '新規レポート' }).click();
  await page.getByLabel('レポートタイプ').selectOption({ label: `案件${suffix}` });
  await page.getByRole('button', { name: '次へ' }).click();
  await expect(page.getByTestId('report-type')).toHaveText(`案件${suffix}`, NAVIGATION);
  await expect(page.getByTestId('report-row')).toHaveCount(3);

  const builder = page.getByTestId('report-builder');
  await builder.getByLabel('レポート名', { exact: true }).fill('E2E ランク別');
  await builder.getByLabel('形式').selectOption('summary');
  await builder.getByLabel('グループ 1', { exact: true }).selectOption({ label: 'ランク' });
  await builder.getByRole('button', { name: '+ 集計を追加' }).click();
  await builder.getByLabel('グラフの種類').selectOption('bar');
  await builder.getByLabel('グラフの値').selectOption({ label: '規模の合計' });
  await page.getByRole('button', { name: 'プレビューを更新' }).click();
  await expect(page.getByTestId('report-chart')).toBeVisible();
  await expect(page.locator('.recharts-bar-rectangle')).toHaveCount(2);
  expect(await groups(page)).toEqual([
    ['A', '2', '30'],
    ['B', '1', '60'],
  ]);

  await builder.getByRole('button', { name: '保存' }).click();
  await expect(page.getByTestId('report-status')).toContainText('保存しました', NAVIGATION);
  await expect(page.getByTestId('report-grand-total')).toContainText('90');

  // Only this month, by fiscal year.
  await page.getByRole('link', { name: '編集' }).click();
  await builder.getByRole('button', { name: '+ 条件を追加' }).click();
  const condition = builder.getByTestId('condition-1');
  await condition.getByLabel('項目').selectOption({ label: '日付' });
  await condition.getByLabel('日付の指定方法').selectOption({ label: '今月' });
  await builder.getByLabel('グラフの種類').selectOption('donut');
  await builder.getByRole('button', { name: '保存' }).click();
  await expect(page.getByTestId('report-grand-total')).toContainText('70', NAVIGATION);
  await expect(page.locator('.recharts-pie-sector')).toHaveCount(2);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSV エクスポート' }).click();
  expect((await download).suggestedFilename()).toMatch(/^E2E ランク別_\d{8}\.csv$/);
});

test('copy and delete a report; deleting its grouping field', async ({ page, cleanup }) => {
  const suffix = uniqueSuffix();
  cleanup.object(`E2E_RpP${suffix}__c`);
  cleanup.object(`E2E_RpC${suffix}__c`);
  await logIn(page, ADMIN);
  const { child } = await createObjects(page.request, suffix);
  const { id } = await post<{ id: string }>(page.request, '/reports', {
    name: 'E2E コピー元',
    nameEn: null,
    description: null,
    folder: 'private',
    objectApiName: child,
    relationship: null,
    join: 'inner',
    format: 'summary',
    columns: ['Name'],
    conditions: [],
    logic: null,
    groupings: [{ field: 'E2E_Rank__c', dateUnit: null }],
    summaries: [],
    sort: null,
    chart: null,
  });
  const builder = page.getByTestId('report-builder');

  await page.goto(`/ja/reports/${id}`);
  await page.getByRole('link', { name: 'コピー' }).click();
  await expect(builder.getByLabel('レポート名', { exact: true })).toHaveValue(
    'E2E コピー元 のコピー',
    NAVIGATION,
  );
  await builder.getByRole('button', { name: '保存' }).click();
  await expect(page.getByRole('heading', { name: 'E2E コピー元 のコピー' })).toBeVisible(
    NAVIGATION,
  );
  await page.getByRole('button', { name: '削除' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '削除' }).click();
  await expect(page.getByTestId('report-status')).toContainText('削除しました', NAVIGATION);
  const mine = page.getByTestId('report-folder-private');
  await expect(mine.getByRole('link', { name: 'E2E コピー元', exact: true })).toBeVisible();
  await expect(mine.getByRole('link', { name: 'E2E コピー元 のコピー' })).toHaveCount(0);

  // Deleting the grouping field names the report first; then the report asks for a fix.
  await page.goto(`/ja/setup/objects/${child}/fields/E2E_Rank__c`);
  await page.getByRole('button', { name: '項目を削除' }).click();
  await expect(page.getByTestId('delete-field-reports')).toContainText('E2E コピー元', NAVIGATION);
  await page.getByRole('dialog').getByRole('button', { name: '項目を削除' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0, NAVIGATION);
  await page.goto('/ja/reports');
  await mine.getByRole('link', { name: 'E2E コピー元', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible(NAVIGATION);
  await expect(page.getByTestId('report-result')).toHaveCount(0);
});

test('parents with and without children; number of children = 0', async ({ page, cleanup }) => {
  const suffix = uniqueSuffix();
  cleanup.object(`E2E_RpP${suffix}__c`);
  cleanup.object(`E2E_RpC${suffix}__c`);
  await logIn(page, ADMIN);
  await createObjects(page.request, suffix);

  await page.goto('/ja/reports/new');
  const type = page.getByLabel('レポートタイプ');
  await type.selectOption({ label: `会社${suffix}と案件${suffix}` });
  await page.getByRole('button', { name: '次へ' }).click();
  await expect(page.getByTestId('report-row')).toHaveCount(3, NAVIGATION);

  await page.getByRole('link', { name: 'タイプを変更' }).click();
  await type.selectOption({ label: `会社${suffix}と案件${suffix} (有無を問わない)` });
  await page.getByRole('button', { name: '次へ' }).click();
  await expect(page.getByTestId('report-row')).toHaveCount(4, NAVIGATION);

  await page.getByRole('button', { name: '+ 条件を追加' }).click();
  const condition = page.getByTestId('condition-1');
  await condition.getByLabel('項目').selectOption({ label: `案件${suffix}の件数` });
  await condition.getByLabel('値').fill('0');
  await page.getByRole('button', { name: 'プレビューを更新' }).click();
  await expect(page.getByTestId('report-row')).toHaveCount(1);
  await expect(page.getByTestId('report-row')).toContainText('案件なし');
});

test('a standard user runs the samples but cannot change them; English names', async ({ page }) => {
  await logIn(page, STANDARD);
  await page.goto('/ja/reports');
  const shared = page.getByTestId('report-folder-public');
  for (const name of ['フェーズ別 商談', '担当者別 商談', '状況別 リード', '業種別 取引先']) {
    await expect(shared.getByRole('link', { name })).toBeVisible();
  }
  await shared.getByRole('link', { name: 'フェーズ別 商談' }).click();
  await expect(page.getByTestId('report-chart')).toBeVisible(NAVIGATION);
  await expect(page.getByRole('link', { name: 'コピー' })).toBeVisible();
  await expect(page.getByRole('link', { name: '編集' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '削除' })).toHaveCount(0);
  await page.goto(page.url().replace('/ja/', '/en/'));
  await expect(page.getByRole('heading', { name: 'Opportunities by stage' })).toBeVisible();
});

test('fiscal year: the example follows the month', async ({ page, cleanup }) => {
  cleanup.restore('/tenant-settings', { fiscalYearStartMonth: 4 }, 'PUT');
  await logIn(page, ADMIN);
  await page.goto('/ja/setup/fiscal-year');
  const example = page.getByTestId('fiscal-year-example');
  await expect(example).toHaveText(/^例: (\d{4})年度 = \1\/04\/01〜\d{4}\/03\/31$/);
  await page.getByLabel('年度の開始月').selectOption({ label: '1月' });
  await expect(example).toHaveText(/^例: (\d{4})年度 = \1\/01\/01〜\1\/12\/31$/);
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByTestId('setup-status')).toContainText('保存しました');
  await page.reload();
  await expect(page.getByLabel('年度の開始月')).toHaveValue('1');
});
