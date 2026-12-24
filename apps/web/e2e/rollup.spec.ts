import type { APIRequestContext, Page } from '@playwright/test';
import { type Cleanup, expect, test } from './support/fixtures';

// Roll-up summary (Milestone 5-B): create one with the wizard on a master that
// already has details, see 再計算中 → 計算済み, the value on the record page,
// the value following a new detail, and the 再計算 action.
// Seeded by `npm run db:seed` (local/CI only).
const NAVIGATION = { timeout: 20_000 };
const ADMIN = { email: 'admin@example.co.jp', password: 'demo1234' };

async function logIn(page: Page, next: string) {
  await page.goto(`/ja/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel('メールアドレス').fill(ADMIN.email);
  await page.getByLabel('パスワード').fill(ADMIN.password);
  await page.getByRole('button', { name: 'ログイン' }).click();
}

const input = (page: Page, name: string) =>
  page
    .getByRole('textbox', { name, exact: true })
    .or(page.getByRole('combobox', { name, exact: true }));

async function chooseOption(page: Page, combobox: string, option: string | RegExp) {
  await input(page, combobox).click();
  await page.getByRole('option', { name: option }).click();
}

async function post<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const res = await request.post(`/api${path}`, { data });
  expect(res.status(), `POST ${path}: ${await res.text()}`).toBe(201);
  return (await res.json()) as T;
}

/** Creates a deployed custom object (deleted after the test, newest first). */
async function createObject(
  request: APIRequestContext,
  cleanup: Cleanup,
  labelJa: string,
  labelEn: string,
) {
  const apiName = `${labelEn.replace(/[^A-Za-z0-9]+/g, '_')}__c`;
  cleanup.object(apiName);
  await post(request, '/metadata/objects', {
    apiName,
    labelJa,
    labelEn,
    pluralJa: labelJa,
    pluralEn: `${labelEn}s`,
    deploymentStatus: 'deployed',
  });
  return apiName;
}

/** The value of a field in the 詳細 section of the record page. */
const detailValue = (page: Page, apiName: string) =>
  page.getByTestId('record-details').locator(`[data-field="${apiName}"] dd`);

test.describe('Roll-up summary', () => {
  test.describe.configure({ timeout: 120_000 });

  test('wizard → 再計算中 → value on the master; follows new details; 再計算', async ({
    page,
    cleanup,
  }) => {
    const stamp = Date.now().toString(36);
    await logIn(page, '/setup/objects');
    await expect(page).toHaveURL(/\/ja\/setup\/objects$/, NAVIGATION);

    const master = await createObject(
      page.request,
      cleanup,
      `E2E顧客${stamp}`,
      `E2E Customer ${stamp}`,
    );
    const detail = await createObject(
      page.request,
      cleanup,
      `E2E注文${stamp}`,
      `E2E Order ${stamp}`,
    );
    // Created by the wizard below; deleted first (the detail object is in use while it exists).
    cleanup.field(master, 'Order_Total__c');
    await post(page.request, `/metadata/objects/${detail}/fields`, {
      apiName: 'Customer',
      labelJa: '顧客',
      labelEn: 'Customer',
      type: 'master_detail',
      settings: { related_object_id: await objectId(page.request, master) },
    });
    await post(page.request, `/metadata/objects/${detail}/fields`, {
      apiName: 'Amount',
      labelJa: '金額',
      labelEn: 'Amount',
      type: 'currency',
    });
    const { id: masterId } = await post<{ id: string }>(page.request, `/records/${master}`, {
      data: { Name: 'さくら商事' },
    });
    for (const amount of [1200, 1800]) {
      await post(page.request, `/records/${detail}`, {
        data: { Name: `注文${amount}`, Customer__c: masterId, Amount__c: amount },
      });
    }

    // --- Wizard: the only master-detail child field is chosen automatically ----------
    await page.goto(`/ja/setup/objects/${master}/fields/new`);
    await page
      .getByRole('radiogroup', { name: 'データ型' })
      .getByRole('radio', { name: '積み上げ集計', exact: true })
      .click(NAVIGATION);
    await page.getByRole('button', { name: '次へ' }).click();
    await input(page, '項目の表示ラベル（日本語）').fill('注文合計');
    await input(page, '項目の表示ラベル（英語）').fill('Order Total');
    await expect(input(page, '集計対象オブジェクト')).toContainText(`E2E注文${stamp} — 顧客`);
    await chooseOption(page, '積み上げ集計の種別', '合計 (SUM)');
    await chooseOption(page, '集計する項目', /^金額/);
    await page.getByRole('button', { name: '次へ' }).click();
    await page.getByRole('button', { name: '次へ' }).click();
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp(`/${master}/fields/Order_Total__c\\?status=created$`),
      NAVIGATION,
    );
    await expect(page.getByTestId('field-detail-summarizedObject')).toContainText(
      `E2E注文${stamp} — 顧客`,
    );

    // 再計算中 (pending / running) until the background job is done, then 計算済み.
    const status = page.getByTestId('rollup-recalc-status');
    await expect(status).toHaveText(/再計算中|計算済み/);
    await expect(status).toHaveText('計算済み', { timeout: 20_000 });

    // --- The master shows the sum; a new detail changes it at once --------------------
    await page.goto(`/ja/o/${master}/${masterId}`);
    await expect(detailValue(page, 'Order_Total__c')).toHaveText('¥3,000', NAVIGATION);
    await post(page.request, `/records/${detail}`, {
      data: { Name: '注文500', Customer__c: masterId, Amount__c: 500 },
    });
    await page.reload();
    await expect(detailValue(page, 'Order_Total__c')).toHaveText('¥3,500');

    // --- 再計算 (admin action) ------------------------------------------------------------
    await page.goto(`/ja/setup/objects/${master}/fields/Order_Total__c`);
    await expect(status).toHaveText('計算済み', NAVIGATION);
    await page.getByRole('button', { name: '再計算' }).click();
    await expect(status).toHaveText('計算済み', { timeout: 20_000 });
    await expect(page.getByTestId('rollup-recalc')).toContainText('に完了');
  });
});

async function objectId(request: APIRequestContext, apiName: string): Promise<string> {
  const res = await request.get(`/api/metadata/objects/${apiName}`);
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { id: string }).id;
}
