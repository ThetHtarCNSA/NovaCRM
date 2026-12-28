import { randomUUID } from 'node:crypto';
import type { Dashboard, DashboardList, ProfileSummary } from '@novacrm/shared';
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { ADMIN, type Cleanup, expect, test } from './support/fixtures';
import { expectNoTab, openTab } from './support/nav';

/** Dashboards and the home page (milestone 6-G). */

const NAVIGATION = { timeout: 20_000 };
const JSON_HEADERS = { 'content-type': 'application/json' };
const PASSWORD = 'e2e-pass-1234';
const unique = () => randomUUID().slice(0, 8);

async function logIn(page: Page, email: string, password: string) {
  await page.goto('/ja/login');
  await page.getByLabel('メールアドレス').fill(email);
  await page.getByLabel('パスワード').fill(password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page).toHaveURL(/\/ja\/home$/, NAVIGATION);
}

async function adminRequest(
  playwright: {
    request: { newContext(o: { baseURL?: string }): Promise<APIRequestContext> };
  },
  baseURL: string | undefined,
) {
  const admin = await playwright.request.newContext({ baseURL });
  const login = await admin.post('/api/auth/login', { headers: JSON_HEADERS, data: ADMIN });
  expect(login.ok()).toBe(true);
  return admin;
}

/** A user of their own, so the home choice and tabs of the seeded users stay. */
async function createUser(admin: APIRequestContext, profile: string): Promise<string> {
  const profiles = (await (await admin.get('/api/profiles')).json()) as ProfileSummary[];
  const email = `e2e-dash-${unique()}@example.co.jp`;
  const res = await admin.post('/api/users', {
    headers: JSON_HEADERS,
    data: {
      email,
      lastName: 'E2E',
      profileId: profiles.find((p) => p.apiName === profile)!.id,
      password: PASSWORD,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return email;
}

const card = (page: Page, title: string) =>
  page.getByTestId('dashboard-component').filter({
    has: page.getByRole('heading', { name: title, exact: true }),
  });
const box = (page: Page, title: string) =>
  page.getByTestId('grid-editor').getByRole('region', { name: title, exact: true });

async function addComponent(
  page: Page,
  settings: { type: string; report: string; title: string; value?: string },
) {
  await page.getByRole('button', { name: '+ コンポーネントを追加' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('種類').selectOption({ label: settings.type });
  await dialog.getByLabel('レポート', { exact: true }).selectOption({ label: settings.report });
  if (settings.value) {
    await dialog.getByLabel('表示する値').selectOption({ label: settings.value });
  }
  await dialog.getByLabel('タイトル', { exact: true }).fill(settings.title);
  await dialog.getByRole('button', { name: '追加', exact: true }).click();
  await expect(dialog).toBeHidden();
}

async function drag(page: Page, handle: Locator, dx: number, dy: number) {
  // Waits until the handle is in view and nothing (a closing dialog) covers it.
  await handle.hover();
  const at = (await handle.boundingBox())!;
  const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 10 });
  await page.mouse.up();
}

const registerDashboard = (cleanup: Cleanup, page: Page) =>
  cleanup.delete(`/dashboards/${new URL(page.url()).pathname.split('/').pop()}`);

test('home: greeting, default dashboard, data of a chart, refresh, ToDo and recent records', async ({
  page,
  playwright,
  baseURL,
}) => {
  const admin = await adminRequest(playwright, baseURL);
  await logIn(page, await createUser(admin, 'standard_user'), PASSWORD);
  await admin.dispose();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('こんにちは');
  for (const title of ['オープン商談額', '成約額（今年度）', 'オープン商談数', '新規リード']) {
    await expect(card(page, title).getByTestId('kpi-value')).toHaveText(/^¥?[\d,]+$/, NAVIGATION);
  }
  await expect(page.getByText('表示しているユーザーの権限で集計されます')).toBeVisible();
  await expect(page.getByTestId('my-tasks')).toBeVisible();
  await expect(page.getByTestId('recent-records')).toContainText('最近使ったデータはありません');

  // The chart has a description, and its data as a table.
  const pipeline = card(page, 'フェーズ別パイプライン');
  await expect(
    pipeline.getByRole('img', {
      name: /^フェーズ別パイプライン: 横棒グラフ、金額の合計（フェーズ別）、\d+ グループ$/,
    }),
  ).toBeVisible(NAVIGATION);
  await pipeline.getByRole('button', { name: 'データを表示' }).click();
  await expect(pipeline.getByTestId('chart-data').getByRole('row')).not.toHaveCount(0);
  await expect(pipeline.getByRole('rowheader', { name: '提案' })).toBeVisible();
  await pipeline.getByRole('button', { name: 'グラフを表示' }).click();
  await expect(pipeline.getByTestId('report-chart')).toBeVisible();

  // A reload answers from the cache; 「更新」 runs again.
  await expect(page.getByTestId('dashboard-updated')).toHaveText(/^最終更新: \d{2}:\d{2}$/);
  const runs: string[] = [];
  page.on('request', (r) => r.url().includes('/run?') && runs.push(r.url()));
  await page.getByRole('button', { name: '更新', exact: true }).click();
  await expect.poll(() => runs.length).toBe(5);
  expect(runs.every((url) => url.includes('refresh=1'))).toBe(true);
  await expect(page.getByRole('button', { name: '更新', exact: true })).toBeEnabled();

  // An opened record is in 最近使ったデータ.
  await page.goto('/ja/o/Account');
  const link = page.locator('tbody').getByRole('link').first();
  const name = (await link.textContent())!;
  const viewed = page.waitForResponse((r) => r.url().endsWith('/viewed'));
  await link.click();
  await viewed;
  await page.goto('/ja/home');
  await expect(page.getByTestId('recent-records').getByRole('link', { name })).toBeVisible();
});

test('build, arrange by mouse and keyboard, save, choose for home, delete', async ({
  page,
  cleanup,
  playwright,
  baseURL,
}) => {
  test.slow();
  const admin = await adminRequest(playwright, baseURL);
  await logIn(page, await createUser(admin, 'standard_user'), PASSWORD);
  await admin.dispose();
  await openTab(page, 'dashboards');
  await page.getByRole('link', { name: '新規ダッシュボード' }).click();
  await expect(page.getByTestId('dashboard-builder')).toBeVisible(NAVIGATION);
  await expect(page.getByLabel('フォルダー')).toHaveCount(0);

  const name = `E2E ${unique()}`;
  await page.getByLabel('ダッシュボード名', { exact: true }).fill(name);
  await addComponent(page, { type: '数値（KPI）', report: 'オープン商談', title: '件数' });
  await addComponent(page, {
    type: '縦棒グラフ',
    report: 'フェーズ別 商談',
    title: '金額',
    value: '金額',
  });
  await addComponent(page, { type: '表', report: 'オープン商談', title: '一覧' });
  await expect(box(page, '件数')).toHaveAttribute('data-place', '0,0,3,2');
  await expect(box(page, '金額')).toHaveAttribute('data-place', '3,0,6,5');
  await expect(box(page, '一覧')).toHaveAttribute('data-place', '0,5,6,5');

  // Mouse: 一覧 to the right end below 金額; 件数 one row higher.
  const column = (await page.getByTestId('grid-editor').boundingBox())!.width / 12;
  await drag(page, box(page, '一覧').getByTestId('grid-drag'), column * 6, 0);
  await expect(box(page, '一覧')).toHaveAttribute('data-place', '6,5,6,5');
  await drag(page, box(page, '件数').getByTestId('grid-resize'), 0, 68);
  await expect(box(page, '件数')).toHaveAttribute('data-place', '0,0,3,3');
  // Keyboard: 金額 one column to the right and one row lower.
  await box(page, '金額').getByRole('button', { name: '金額 の位置とサイズを変更' }).press('Enter');
  await box(page, '金額').getByRole('button', { name: '金額 を右へ移動' }).press('Enter');
  await box(page, '金額').getByRole('button', { name: '金額 の高さを高くする' }).press('Enter');
  await expect(box(page, '金額')).toHaveAttribute('data-place', '4,0,6,6');
  await expect(box(page, '一覧')).toHaveAttribute('data-place', '6,6,6,5');

  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByTestId('dashboard-status')).toContainText('保存しました', NAVIGATION);
  registerDashboard(cleanup, page);
  await expect(card(page, '件数').getByTestId('kpi-value')).toHaveText(/^\d+$/, NAVIGATION);
  await expect(card(page, '金額').getByTestId('report-chart')).toBeVisible(NAVIGATION);
  await expect(card(page, '一覧').getByRole('row').nth(1)).toBeVisible();
  await expect(page.getByRole('button', { name: 'デフォルトに設定' })).toHaveCount(0);

  // The layout is still there in the editor.
  await page.getByRole('link', { name: '編集' }).click();
  await expect(box(page, '金額')).toHaveAttribute('data-place', '4,0,6,6', NAVIGATION);
  await expect(box(page, '件数')).toHaveAttribute('data-place', '0,0,3,3');

  // Chosen for the home page, and back to the default.
  await page.goto('/ja/home');
  const choice = page.getByLabel('ダッシュボード', { exact: true });
  await choice.selectOption({ label: name });
  await expect(card(page, '一覧')).toBeVisible(NAVIGATION);
  await page.reload();
  await expect(card(page, '一覧')).toBeVisible(NAVIGATION);
  await choice.selectOption({ label: 'デフォルト（営業ダッシュボード）' });
  await expect(card(page, '新規リード')).toBeVisible(NAVIGATION);

  await openTab(page, 'dashboards');
  await page.getByRole('link', { name }).click();
  await page.getByRole('button', { name: '削除', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '削除', exact: true }).click();
  await expect(page.getByTestId('dashboard-status')).toContainText('削除しました', NAVIGATION);
  await expect(page.getByRole('link', { name })).toHaveCount(0);
});

test('the default cannot be deleted; a read-only user cannot change it; English', async ({
  page,
  playwright,
  baseURL,
}) => {
  const admin = await adminRequest(playwright, baseURL);
  const { homeId } = (await (await admin.get('/api/dashboards')).json()) as DashboardList;
  await logIn(page, ADMIN.email, ADMIN.password);
  await page.goto(`/ja/dashboards/${homeId}`);
  await page.getByRole('button', { name: '削除', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '削除', exact: true }).click();
  await expect(page.getByTestId('dashboard-status')).toContainText(
    '先に別のダッシュボードをデフォルトに設定してください',
  );

  // Deleting a report warns about the dashboards that use it.
  const shown = (await (await admin.get(`/api/dashboards/${homeId}`)).json()) as Dashboard;
  await page.goto(`/ja/reports/${shown.components[0]!.report!.id}`);
  await page.getByRole('button', { name: '削除', exact: true }).click();
  const warning = page.getByRole('dialog').getByRole('alert');
  // The count includes private dashboards of others (the tests running next to this one).
  await expect(warning).toContainText(/[1-9]\d* 件のダッシュボードで使用されています/);
  await expect(warning).toContainText('営業ダッシュボード');
  await page.getByRole('dialog').getByRole('button', { name: 'キャンセル' }).click();

  await page.context().clearCookies();
  await logIn(page, await createUser(admin, 'read_only'), PASSWORD);
  await admin.dispose();
  await page.goto(`/en/dashboards/${homeId}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Sales dashboard');
  await expect(card(page, 'Closed won (this fiscal year)')).toBeVisible();
  await expect(card(page, 'Pipeline by stage').getByRole('button')).toHaveText(
    'Show data',
    NAVIGATION,
  );
  await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0);
});

test('レポート and ダッシュボード can be removed from the tabs', async ({
  page,
  playwright,
  baseURL,
}) => {
  const admin = await adminRequest(playwright, baseURL);
  await logIn(page, await createUser(admin, 'standard_user'), PASSWORD);
  await admin.dispose();
  await page.getByTestId('nav-edit').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'レポート を削除' }).click();
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog).toBeHidden(NAVIGATION);
  await expectNoTab(page, 'reports');
  // The page still opens, with a temporary tab.
  await page.goto('/ja/reports');
  await expect(page.getByTestId('nav-tab-reports')).toHaveAttribute('aria-current', 'page');
});
