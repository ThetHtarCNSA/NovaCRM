import { type APIRequestContext, expect, type Locator, type Page, test } from '@playwright/test';

// Seeded by `npm run db:seed` (local/CI only).
/** The first visit of a page can be slow while `next dev` compiles it. */
const NAVIGATION = { timeout: 20_000 };
const ADMIN = { email: 'admin@example.co.jp', password: 'demo1234' };
const STANDARD = { email: 'user@example.co.jp', password: 'demo1234' };

/** State-changing API calls need the JSON content type (CSRF defence). */
const JSON_HEADERS = { 'content-type': 'application/json' };

type StoredRecord = {
  id: string;
  name: string;
  fields: Record<string, { value: unknown; display: string | null }>;
};

async function logIn(page: Page, user: { email: string; password: string }) {
  await page.goto('/ja/login');
  await page.getByLabel('メールアドレス').fill(user.email);
  await page.getByLabel('パスワード').fill(user.password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page).toHaveURL(/\/ja\/home$/, NAVIGATION);
}

async function api<T>(
  request: APIRequestContext,
  method: 'POST' | 'PATCH' | 'DELETE',
  path: string,
  data?: unknown,
): Promise<T> {
  const res = await request.fetch(`/api${path}`, { method, headers: JSON_HEADERS, data });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? (undefined as T) : ((await res.json()) as T);
}

async function createObject(request: APIRequestContext, apiBase: string, label: string) {
  await api(request, 'POST', '/metadata/objects', {
    apiName: apiBase,
    labelJa: label,
    labelEn: label,
    pluralJa: label,
    pluralEn: label,
    deploymentStatus: 'deployed',
  });
  return `${apiBase}__c`;
}

async function addField(request: APIRequestContext, object: string, body: object) {
  await api(request, 'POST', `/metadata/objects/${object}/fields`, { labelEn: 'Field', ...body });
}

async function findRecord(request: APIRequestContext, object: string, name: string) {
  const res = await request.get(`/api/records/${object}?q=${encodeURIComponent(name)}`);
  const list = (await res.json()) as { records: StoredRecord[] };
  const found = list.records.find((r) => r.name === name);
  expect(found, `record ${name}`).toBeTruthy();
  const one = await request.get(`/api/records/${object}/${found!.id}`);
  return (await one.json()) as StoredRecord;
}

const values = (record: StoredRecord) =>
  Object.fromEntries(Object.entries(record.fields).map(([k, v]) => [k, v.value]));

/** Picks a record in a lookup / master-detail input by typing its name. */
async function chooseLookup(field: Locator, name: string) {
  await field.getByRole('combobox').fill(name);
  await field.getByRole('option', { name }).click();
  await expect(field.getByRole('textbox')).toHaveValue(name);
}

test.describe('Record form (admin)', () => {
  test('create a record with every field type, then edit it', async ({ page }) => {
    test.setTimeout(120_000);
    const stamp = Date.now().toString(36);
    const label = `E2Eフォーム${stamp}`;
    const accountName = `E2E取引先${stamp}`;
    await logIn(page, ADMIN);
    const request = page.request;

    const object = await createObject(request, `E2E_Form_${stamp}`, label);
    const account = await api<{ id: string }>(request, 'POST', '/records/Account', {
      data: { Name: accountName },
    });
    try {
      const accountObjectId = (
        (await (await request.get('/api/metadata/objects/Account')).json()) as { id: string }
      ).id;
      const fields: object[] = [
        {
          apiName: 'Txt',
          labelJa: 'テキスト',
          type: 'text',
          required: true,
          defaultValue: 'デフォルト',
          helpText: 'テキストのヘルプです',
          settings: { length: 20 },
        },
        { apiName: 'Area', labelJa: 'テキストエリア', type: 'text_area' },
        {
          apiName: 'Long',
          labelJa: 'ロングテキスト',
          type: 'long_text_area',
          settings: { length: 500, visible_lines: 4 },
        },
        {
          apiName: 'Rich',
          labelJa: 'リッチテキスト',
          type: 'rich_text_area',
          settings: { length: 1000, visible_lines: 4 },
        },
        { apiName: 'Mail', labelJa: 'メール', type: 'email' },
        { apiName: 'Site', labelJa: 'URL', type: 'url' },
        { apiName: 'Tel', labelJa: '電話', type: 'phone' },
        {
          apiName: 'Flag',
          labelJa: 'チェック',
          type: 'checkbox',
          settings: { default_checked: true },
        },
        {
          apiName: 'Num',
          labelJa: '数値',
          type: 'number',
          settings: { length: 8, decimal_places: 2 },
        },
        {
          apiName: 'Price',
          labelJa: '金額',
          type: 'currency',
          settings: { length: 16, decimal_places: 0 },
        },
        {
          apiName: 'Rate',
          labelJa: '率',
          type: 'percent',
          settings: { length: 3, decimal_places: 1 },
        },
        { apiName: 'Day', labelJa: '日付', type: 'date' },
        { apiName: 'At', labelJa: '日時', type: 'datetime' },
        { apiName: 'Clock', labelJa: '時刻', type: 'time' },
        {
          apiName: 'Geo',
          labelJa: '位置',
          type: 'geolocation',
          settings: { decimal_places: 4 },
        },
        {
          apiName: 'Pick',
          labelJa: '選択',
          type: 'picklist',
          settings: { first_value_default: true },
          picklistValues: ['A', 'B', 'C'],
        },
        {
          apiName: 'Multi',
          labelJa: '複数選択',
          type: 'multi_picklist',
          settings: { visible_lines: 3 },
          picklistValues: ['X', 'Y', 'Z'],
        },
        {
          apiName: 'Secret',
          labelJa: '暗号化',
          type: 'encrypted_text',
          settings: { length: 20, mask_type: 'last_four', mask_char: '*' },
        },
        {
          apiName: 'Seq',
          labelJa: '自動番号',
          type: 'auto_number',
          settings: { display_format: 'T-{0000}' },
        },
        {
          apiName: 'Calc',
          labelJa: '数式',
          type: 'formula',
          settings: { return_type: 'number', formula: 'Num__c * 2' },
        },
        {
          apiName: 'Acc',
          labelJa: '参照',
          type: 'lookup',
          settings: { related_object_id: accountObjectId },
        },
        {
          apiName: 'Parent',
          labelJa: '主',
          type: 'master_detail',
          settings: { related_object_id: accountObjectId },
        },
      ];
      for (const f of fields) await addField(request, object, f);

      await page.goto(`/ja/o/${object}`);
      await page.getByRole('button', { name: '新規' }).click();
      const dialog = page.getByTestId('record-form');
      await expect(dialog.getByRole('heading')).toHaveText(`${label}の新規作成`);
      const field = (apiName: string) => dialog.getByTestId(`form-field-${apiName}`);
      const textbox = (apiName: string) => field(apiName).getByRole('textbox');

      // Defaults, required mark, help text, read-only auto number, no formula.
      await expect(textbox('Txt__c')).toHaveValue('デフォルト');
      await expect(field('Txt__c')).toContainText('*');
      await field('Txt__c').getByRole('button', { name: 'ヘルプ' }).hover();
      await expect(field('Txt__c').getByRole('tooltip')).toBeVisible();
      await expect(field('Txt__c').getByRole('tooltip')).toHaveText('テキストのヘルプです');
      await expect(field('Flag__c').getByRole('checkbox')).toBeChecked();
      await expect(field('Pick__c').getByRole('combobox')).toHaveValue('A');
      await expect(textbox('Seq__c')).toHaveValue('保存時に自動採番');
      await expect(textbox('Seq__c')).toBeDisabled();
      await expect(field('Calc__c')).toHaveCount(0);

      // Client-side checks: required fields and the shared value rules.
      await textbox('Mail__c').fill('not-an-email');
      await dialog.getByRole('button', { name: '保存', exact: true }).click();
      await expect(dialog.getByTestId('record-form-error')).toHaveText(
        '入力内容を確認してください。',
      );
      await expect(field('Name')).toContainText('必須項目です。');
      await expect(field('Parent__c')).toContainText('必須項目です。');
      await expect(field('Mail__c')).toContainText('メールアドレスの形式が正しくありません。');
      await expect(textbox('Name')).toBeFocused();

      // Fill every type.
      const name1 = `${label} 1`;
      await textbox('Name').fill(name1);
      await textbox('Txt__c').fill('テキスト値');
      await textbox('Area__c').fill('1行目\n2行目');
      await textbox('Long__c').fill('ロング');
      await field('Rich__c').getByRole('textbox').click();
      await page.keyboard.type('通常 ');
      await field('Rich__c').getByRole('button', { name: '太字' }).click();
      await page.keyboard.type('太字');
      await textbox('Mail__c').fill('taro@example.co.jp');
      await expect(field('Mail__c')).not.toContainText('形式');
      await textbox('Site__c').fill('https://example.jp');
      await textbox('Tel__c').fill('03-1234-5678');
      await field('Flag__c').getByRole('checkbox').uncheck();
      await textbox('Num__c').fill('１２，３４５．５');
      await textbox('Num__c').blur();
      await expect(textbox('Num__c')).toHaveValue('12345.5');
      await textbox('Price__c').fill('12,000');
      await textbox('Rate__c').fill('12.5');
      await field('Day__c').locator('input').fill('2026-12-31');
      await field('At__c').locator('input').fill('2026-12-31T23:30');
      await field('Clock__c').locator('input').fill('09:15');
      await field('Geo__c').getByLabel('緯度').fill('35.6812');
      await field('Geo__c').getByLabel('経度').fill('139.7671');
      await field('Pick__c').getByRole('combobox').selectOption('C');
      await field('Multi__c').getByRole('checkbox', { name: 'X' }).check();
      await field('Multi__c').getByRole('checkbox', { name: 'Z' }).check();
      await textbox('Secret__c').fill('4111111111111111');
      await chooseLookup(field('Acc__c'), accountName);
      await chooseLookup(field('Parent__c'), accountName);

      // 保存して新規: saved, and the form starts again with the defaults.
      await dialog.getByRole('button', { name: '保存して新規' }).click();
      await expect(dialog.getByTestId('record-form-notice')).toContainText(
        `「${name1}」を作成しました`,
      );
      await expect(textbox('Name')).toHaveValue('');
      await expect(textbox('Txt__c')).toHaveValue('デフォルト');
      await expect(field('Multi__c').getByRole('checkbox', { name: 'X' })).not.toBeChecked();

      const saved = await findRecord(request, object, name1);
      expect(values(saved)).toMatchObject({
        Name: name1,
        Txt__c: 'テキスト値',
        Area__c: '1行目\n2行目',
        Long__c: 'ロング',
        Mail__c: 'taro@example.co.jp',
        Site__c: 'https://example.jp',
        Tel__c: '03-1234-5678',
        Flag__c: false,
        Num__c: '12345.5',
        Price__c: '12000',
        Rate__c: '12.5',
        Day__c: '2026-12-31',
        // 23:30 in Tokyo.
        At__c: '2026-12-31T14:30:00.000Z',
        Clock__c: '09:15:00.000',
        Geo__c: { latitude: 35.6812, longitude: 139.7671 },
        Pick__c: 'C',
        Multi__c: ['X', 'Z'],
        Secret__c: '4111111111111111',
        Seq__c: 'T-0001',
        Acc__c: account.id,
        Parent__c: account.id,
      });
      expect(saved.fields.Rich__c?.value).toBe('<p>通常 <strong>太字</strong></p>');

      // A server error is shown under its input: C becomes inactive while the form is open.
      const name2 = `${label} 2`;
      await textbox('Name').fill(name2);
      await chooseLookup(field('Parent__c'), accountName);
      await field('Pick__c').getByRole('combobox').selectOption('C');
      await api(request, 'PATCH', `/metadata/objects/${object}/fields/Pick__c`, {
        picklistValues: ['A', 'B'],
      });
      await dialog.getByRole('button', { name: '保存', exact: true }).click();
      await expect(field('Pick__c')).toContainText(
        'この選択肢は無効になっているため選択できません。',
      );
      await expect(dialog.getByTestId('record-form-error')).toBeVisible();
      await field('Pick__c').getByRole('combobox').selectOption('B');
      await expect(field('Pick__c')).not.toContainText('無効になっている');
      await dialog.getByRole('button', { name: '保存', exact: true }).click();

      // 保存 opens the new record.
      await expect(page).toHaveURL(new RegExp(`/ja/o/${object}/[0-9a-f-]{36}$`), NAVIGATION);
      await expect(page.getByTestId('record-name')).toHaveText(name2);
      await expect(page.getByRole('button', { name: '編集' })).toBeVisible();

      // A new record no longer offers the inactive value.
      await page.goto(`/ja/o/${object}`);
      await page.getByRole('button', { name: '新規' }).click();
      await expect(field('Pick__c').locator('option')).toHaveText(['--なし--', 'A', 'B']);
      await dialog.getByRole('button', { name: 'キャンセル' }).click();
      await expect(dialog).toHaveCount(0);

      // Edit record 1: current values, the inactive value still shown, master locked.
      await page
        .getByTestId('record-row')
        .filter({ hasText: name1 })
        .getByRole('button', { name: '編集' })
        .click();
      await expect(dialog.getByRole('heading')).toHaveText(`${label}の編集`);
      await expect(textbox('Txt__c')).toHaveValue('テキスト値');
      await expect(field('Pick__c').getByRole('combobox')).toHaveValue('C');
      await expect(field('Pick__c').locator('option:checked')).toHaveText('C（無効）');
      await expect(field('Multi__c').getByRole('checkbox', { name: 'Z' })).toBeChecked();
      await expect(field('At__c').locator('input')).toHaveValue('2026-12-31T23:30');
      await expect(field('Day__c').locator('input')).toHaveValue('2026-12-31');
      await expect(textbox('Seq__c')).toHaveValue('T-0001');
      await expect(field('Acc__c').getByRole('textbox')).toHaveValue(accountName);
      await expect(field('Parent__c').getByRole('textbox')).toBeDisabled();
      await expect(field('Rich__c').locator('strong')).toHaveText('太字');

      await textbox('Txt__c').fill('変更後');
      await textbox('Long__c').fill('');
      await field('At__c').locator('input').fill('2027-01-01T00:30');
      await field('Acc__c')
        .getByRole('button', { name: `「${accountName}」の選択を解除` })
        .click();
      const patch = page.waitForRequest((r) => r.method() === 'PATCH');
      await dialog.getByRole('button', { name: '保存', exact: true }).click();
      // Only the changed fields are sent; cleared values are sent as null.
      expect((await patch).postDataJSON()).toEqual({
        data: {
          Txt__c: '変更後',
          Long__c: null,
          At__c: '2027-01-01T00:30:00+09:00',
          Acc__c: null,
        },
      });
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId('setup-status')).toHaveText(`「${name1}」を保存しました`);

      const edited = await findRecord(request, object, name1);
      expect(values(edited)).toMatchObject({
        Txt__c: '変更後',
        Long__c: null,
        Acc__c: null,
        At__c: '2026-12-31T15:30:00.000Z',
        Pick__c: 'C',
        Multi__c: ['X', 'Z'],
        Secret__c: '4111111111111111',
        Num__c: '12345.5',
        Day__c: '2026-12-31',
      });
    } finally {
      await request.delete(`/api/metadata/objects/${object}`, { headers: JSON_HEADERS });
      await request.delete(`/api/records/Account/${account.id}`, { headers: JSON_HEADERS });
    }
  });

  test('unsaved changes are confirmed before closing', async ({ page }) => {
    await logIn(page, ADMIN);
    await page.goto('/ja/o/Account');
    await page.getByRole('button', { name: '新規' }).click();
    const dialog = page.getByTestId('record-form');
    await dialog.getByTestId('form-field-Name').getByRole('textbox').fill('閉じる前の確認');

    page.once('dialog', (d) => void d.dismiss());
    await dialog.getByRole('button', { name: 'キャンセル' }).click();
    await expect(dialog).toBeVisible();

    page.once('dialog', (d) => void d.accept());
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });
});

test.describe('Record form: Japanese IME', () => {
  // Chromium's DevTools protocol drives a composition like an IME (with
  // compositionstart / update / end). A real IME still needs the manual check
  // in docs/manual-tests/record-form-ime.md.
  test('composing Japanese text in a text input and the rich text editor', async ({ page }) => {
    const stamp = Date.now().toString(36);
    await logIn(page, ADMIN);
    const request = page.request;
    const object = await createObject(request, `E2E_Ime_${stamp}`, `E2E日本語入力${stamp}`);
    try {
      await addField(request, object, {
        apiName: 'Rich',
        labelJa: 'リッチ',
        type: 'rich_text_area',
        settings: { length: 1000 },
      });
      await page.goto(`/ja/o/${object}`);
      await page.getByRole('button', { name: '新規' }).click();
      const dialog = page.getByTestId('record-form');
      const cdp = await page.context().newCDPSession(page);
      const compose = async (steps: string[], result: string) => {
        for (const text of steps) {
          await cdp.send('Input.imeSetComposition', {
            text,
            selectionStart: text.length,
            selectionEnd: text.length,
          });
        }
        await cdp.send('Input.insertText', { text: result });
      };

      const name = dialog.getByTestId('form-field-Name').getByRole('textbox');
      await name.click();
      await compose(['と', 'とう', 'とうきょう', '東京'], '東京');
      await compose(['し', 'しゃ', 'しゃ', '社'], '社');
      await expect(name).toHaveValue('東京社');

      const rich = dialog.getByTestId('form-field-Rich__c').getByRole('textbox');
      await rich.click();
      await compose(['に', 'にほ', 'にほんご', '日本語'], '日本語');
      await expect(rich).toHaveText('日本語');

      const post = page.waitForRequest((r) => r.method() === 'POST' && r.url().includes(object));
      await dialog.getByRole('button', { name: '保存', exact: true }).click();
      expect((await post).postDataJSON()).toEqual({
        data: { Name: '東京社', Rich__c: '<p>日本語</p>' },
      });
      await expect(page.getByTestId('record-name')).toHaveText('東京社', NAVIGATION);
    } finally {
      await request.delete(`/api/metadata/objects/${object}`, { headers: JSON_HEADERS });
    }
  });
});

test.describe('Record form (standard user)', () => {
  test('a field that is read-only by field-level security is disabled', async ({
    page,
    browser,
  }) => {
    const stamp = Date.now().toString(36);
    await logIn(page, ADMIN);
    const request = page.request;
    const object = await createObject(request, `E2E_Fls_${stamp}`, `E2E項目権限${stamp}`);
    try {
      const profiles = (await (await request.get('/api/profiles')).json()) as {
        id: string;
        apiName: string;
      }[];
      const standardProfile = profiles.find((p) => p.apiName === 'standard_user')!;
      await addField(request, object, {
        apiName: 'Locked',
        labelJa: 'ロック',
        type: 'text',
        fieldPermissions: [{ profileId: standardProfile.id, visible: true, readOnly: true }],
      });
      await addField(request, object, { apiName: 'Open', labelJa: 'オープン', type: 'text' });
      const record = await api<{ id: string }>(request, 'POST', `/records/${object}`, {
        data: { Name: 'FLS', Locked__c: '変更不可' },
      });

      const context = await browser.newContext();
      const standard = await context.newPage();
      await logIn(standard, STANDARD);
      await standard.goto(`/ja/o/${object}/${record.id}`);
      await standard.getByRole('button', { name: '編集' }).click();
      const dialog = standard.getByTestId('record-form');
      const locked = dialog.getByTestId('form-field-Locked__c').getByRole('textbox');
      await expect(locked).toHaveValue('変更不可');
      await expect(locked).toBeDisabled();
      await expect(dialog.getByTestId('form-field-Open__c').getByRole('textbox')).toBeEnabled();
      await dialog.getByTestId('form-field-Open__c').getByRole('textbox').fill('OK');
      await dialog.getByRole('button', { name: '保存', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(standard.getByTestId('setup-status')).toHaveText('「FLS」を保存しました');
      await context.close();
    } finally {
      await request.delete(`/api/metadata/objects/${object}`, { headers: JSON_HEADERS });
    }
  });
});
