import { type APIRequestContext, expect, type Page, test } from '@playwright/test';

// Formula values (Milestone 5-C): the Insert Field picker steps into related
// objects (Deal → Company → Person), the cross-object warning, Check Syntax,
// the value on the record page and in the list (column not sortable, tooltip),
// and #Error! for one field only.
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

async function createObject(request: APIRequestContext, labelJa: string, labelEn: string) {
  const apiName = `${labelEn.replace(/[^A-Za-z0-9]+/g, '_')}__c`;
  const object = await post<{ id: string }>(request, '/metadata/objects', {
    apiName,
    labelJa,
    labelEn,
    pluralJa: labelJa,
    pluralEn: `${labelEn}s`,
    deploymentStatus: 'deployed',
  });
  return { apiName, id: object.id };
}

const detailValue = (page: Page, apiName: string) =>
  page.getByTestId('record-details').locator(`[data-field="${apiName}"] dd`);

test.describe('Formula fields', () => {
  test.describe.configure({ timeout: 120_000 });

  test('picker across relationships → value on the record page and list; #Error!', async ({
    page,
  }) => {
    const stamp = Date.now().toString(36);
    await logIn(page, '/setup/objects');
    await expect(page).toHaveURL(/\/ja\/setup\/objects$/, NAVIGATION);

    const person = await createObject(page.request, `E2E人${stamp}`, `E2E Person ${stamp}`);
    const company = await createObject(page.request, `E2E会社${stamp}`, `E2E Company ${stamp}`);
    const deal = await createObject(page.request, `E2E案件${stamp}`, `E2E Deal ${stamp}`);
    try {
      const field = (o: string, body: Record<string, unknown>) =>
        post(page.request, `/metadata/objects/${o}/fields`, body);
      await field(company.apiName, {
        apiName: 'Owner',
        labelJa: '担当者',
        labelEn: 'Owner',
        type: 'lookup',
        settings: { related_object_id: person.id },
      });
      await field(deal.apiName, {
        apiName: 'Company',
        labelJa: '会社',
        labelEn: 'Company',
        type: 'lookup',
        settings: { related_object_id: company.id },
      });
      for (const apiName of ['Amount', 'Qty']) {
        await field(deal.apiName, {
          apiName,
          labelJa: apiName === 'Amount' ? '金額' : '数量',
          labelEn: apiName,
          type: 'number',
          settings: { length: 16, decimal_places: 0 },
        });
      }
      await field(deal.apiName, {
        apiName: 'Unit',
        labelJa: '単価',
        labelEn: 'Unit',
        type: 'formula',
        settings: { formula: 'Amount__c / Qty__c', return_type: 'number', decimal_places: 2 },
      });
      const { id: personId } = await post<{ id: string }>(
        page.request,
        `/records/${person.apiName}`,
        { data: { Name: '山田 太郎' } },
      );
      const { id: companyId } = await post<{ id: string }>(
        page.request,
        `/records/${company.apiName}`,
        { data: { Name: 'さくら商事', Owner__c: personId } },
      );
      const { id: dealId } = await post<{ id: string }>(page.request, `/records/${deal.apiName}`, {
        data: { Name: '案件A', Company__c: companyId, Amount__c: '100', Qty__c: '0' },
      });

      // --- Wizard: step into 会社 → 担当者 and insert its Name ---------------------------
      await page.goto(`/ja/setup/objects/${deal.apiName}/fields/new`);
      await page
        .getByRole('radiogroup', { name: 'データ型' })
        .getByRole('radio', { name: '数式', exact: true })
        .click(NAVIGATION);
      await page.getByRole('button', { name: '次へ' }).click();
      await input(page, '項目の表示ラベル（日本語）').fill('担当者名');
      await input(page, '項目の表示ラベル（英語）').fill('Owner Name');
      await chooseOption(page, '数式の戻り値のデータ型', 'テキスト');

      const editor = input(page, '数式');
      await expect(page.getByTestId('formula-cross-object-warning')).toHaveCount(0);
      await chooseOption(page, '項目を挿入', `E2E会社${stamp} >（Company__r）`);
      await expect(page.getByTestId('formula-picker-path')).toContainText(
        `E2E会社${stamp} (Company__r)`,
      );
      await chooseOption(page, '項目を挿入', `E2E人${stamp} >（Owner__r）`);
      await chooseOption(page, '項目を挿入', /\(Name\)$/);
      await page.getByRole('button', { name: '挿入', exact: true }).click();
      await expect(editor).toHaveValue('Company__r.Owner__r.Name');
      await expect(page.getByTestId('formula-cross-object-warning')).toHaveText(
        'この数式で参照する項目は、この数式項目を表示できるすべてのユーザーに表示されます',
      );
      await page.getByRole('button', { name: '構文を確認' }).click();
      await expect(page.getByTestId('syntax-result')).toHaveText('構文エラーはありません');

      // Back to the top level from the breadcrumb.
      await page
        .getByTestId('formula-picker-path')
        .getByRole('button', { name: `E2E案件${stamp}` })
        .click();
      await expect(page.getByTestId('formula-picker-path')).toHaveCount(0);

      await page.getByRole('button', { name: '次へ' }).click();
      await page.getByRole('button', { name: '次へ' }).click();
      await page.getByRole('button', { name: '保存', exact: true }).click();
      await expect(page).toHaveURL(
        new RegExp(`/${deal.apiName}/fields/Owner_Name__c\\?status=created$`),
        NAVIGATION,
      );

      // --- Record page: cross-object value, #Error! for the division by zero only ------
      await page.goto(`/ja/o/${deal.apiName}/${dealId}`);
      await expect(detailValue(page, 'Owner_Name__c')).toHaveText('山田 太郎', NAVIGATION);
      await expect(detailValue(page, 'Unit__c').getByTestId('formula-error')).toContainText(
        '#Error!',
      );
      await expect(detailValue(page, 'Amount__c')).toHaveText('100');

      // --- List: value, not sortable, tooltip -------------------------------------------
      await page.goto(`/ja/o/${deal.apiName}`);
      const header = page.getByTestId('column-Owner_Name__c');
      await expect(header).toContainText('担当者名', NAVIGATION);
      await expect(header.getByRole('link')).toHaveCount(0);
      await header.getByRole('button').hover();
      await expect(header.getByRole('tooltip')).toHaveText(
        '数式項目は並べ替え・絞り込みできません',
      );
      await expect(page.getByTestId('record-row').first()).toContainText('山田 太郎');
    } finally {
      await page.request.delete(`/api/metadata/objects/${deal.apiName}`);
      await page.request.delete(`/api/metadata/objects/${company.apiName}`);
      await page.request.delete(`/api/metadata/objects/${person.apiName}`);
    }
  });
});
