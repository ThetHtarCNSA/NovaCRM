import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test';
import { ADMIN, type Cleanup, expect, test } from './support/fixtures';

// Record page (Milestone 5-E): related lists, roll-ups and formulas that follow
// changes, the delete dialog, 項目履歴 and メモ & 添付ファイル.
// Seeded by `npm run db:seed` (E2E database only).
/** The first visit of a page can be slow while `next dev` compiles it. */
const NAVIGATION = { timeout: 20_000 };
const READ_ONLY = { email: 'readonly@example.co.jp', password: 'demo1234' };
const JSON_HEADERS = { 'content-type': 'application/json' };
const MB = 1024 * 1024;

type Created = { id: string; apiName: string };
type StoredRecord = { id: string; name: string };

test.describe.configure({ timeout: 150_000 });

async function logIn(page: Page, user: { email: string; password: string }) {
  await page.goto('/ja/login');
  await page.getByLabel('メールアドレス').fill(user.email);
  await page.getByLabel('パスワード').fill(user.password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page).toHaveURL(/\/ja\/home$/, NAVIGATION);
}

async function pageAs(browser: Browser, user: { email: string; password: string }) {
  const context = await browser.newContext({ timezoneId: 'Asia/Tokyo' });
  const page = await context.newPage();
  await logIn(page, user);
  return page;
}

async function api<T>(
  request: APIRequestContext,
  method: 'POST' | 'PATCH' | 'PUT',
  path: string,
  data: unknown,
): Promise<T> {
  const res = await request.fetch(`/api${path}`, { method, headers: JSON_HEADERS, data });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

/** Creates metadata and records through the API and registers them for cleanup. */
function setup(request: APIRequestContext, cleanup: Cleanup, suffix: string) {
  return {
    object: (key: string, ja: string, en: string, extra: Record<string, unknown> = {}) => {
      cleanup.object(`E2E_${key}_${suffix}__c`);
      return api<Created>(request, 'POST', '/metadata/objects', {
        apiName: `E2E_${key}_${suffix}`,
        labelJa: ja,
        labelEn: en,
        pluralJa: ja,
        pluralEn: `${en}s`,
        deploymentStatus: 'deployed',
        ...extra,
      });
    },
    field: (object: string, body: { apiName: string } & Record<string, unknown>) => {
      cleanup.field(object, `${body.apiName}__c`);
      return api<Created>(request, 'POST', `/metadata/objects/${object}/fields`, body);
    },
    record: async (object: string, data: Record<string, unknown>) => {
      const record = await api<StoredRecord>(request, 'POST', `/records/${object}`, { data });
      cleanup.record(object, record.id);
      return record;
    },
  };
}

async function objectId(request: APIRequestContext, apiName: string): Promise<string> {
  const res = await request.get(`/api/metadata/objects/${apiName}`);
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

const detail = (page: Page, field: string) =>
  page.getByTestId('record-details').locator(`[data-field="${field}"] dd`);
const highlights = (page: Page) => page.getByTestId('highlights');
const relatedList = (page: Page, object: string, field: string) =>
  page.getByTestId(`related-${object}-${field}`);
const row = (list: Locator, name: string) =>
  list.getByTestId('related-row').filter({ hasText: name });
const formField = (page: Page, field: string) =>
  page.getByTestId('record-form').getByTestId(`form-field-${field}`).locator('input');
/** The 編集 / 削除 buttons of the page header (not those of the related lists). */
const headerButton = (page: Page, name: string) =>
  page.getByRole('main').getByRole('button', { name, exact: true }).first();

async function openRecord(page: Page, object: string, record: StoredRecord, locale = 'ja') {
  await page.goto(`/${locale}/o/${object}/${record.id}`);
  await expect(page.getByTestId('record-name')).toHaveText(record.name, NAVIGATION);
}

/** Set on `window`; gone after a full page load. */
const markPage = (page: Page) => page.evaluate(() => void Object.assign(window, { e2eMark: 1 }));
const hasMark = (page: Page) => page.evaluate(() => 'e2eMark' in window);

test('取引先: related lists, 「+ 新規」, roll-ups without a reload, すべて表示, delete, English', async ({
  page,
  cleanup,
}) => {
  const suffix = Date.now().toString(36);
  await logIn(page, ADMIN);
  const make = setup(page.request, cleanup, suffix);
  const accountObject = await objectId(page.request, 'Account');
  const project = await make.object('Project', 'プロジェクト', 'Project');
  await make.field(project.apiName, {
    apiName: 'Account',
    labelJa: '取引先',
    labelEn: 'Account',
    type: 'master_detail',
    settings: { related_object_id: accountObject },
  });
  await make.field(project.apiName, {
    apiName: 'Budget',
    labelJa: '予算',
    labelEn: 'Budget',
    type: 'currency',
  });
  await make.field(project.apiName, {
    apiName: 'Company_Name',
    labelJa: '会社名',
    labelEn: 'Company Name',
    type: 'formula',
    settings: { formula: 'Account__r.Name', return_type: 'text' },
  });
  const count = `E2E_Count_${suffix}`;
  const total = `E2E_Total_${suffix}`;
  await make.field('Account', {
    apiName: count,
    labelJa: 'プロジェクト数',
    labelEn: 'Project Count',
    type: 'roll_up_summary',
    settings: { summarized_object_id: project.id, function: 'COUNT' },
  });
  await make.field('Account', {
    apiName: total,
    labelJa: '予算合計',
    labelEn: 'Total Budget',
    type: 'roll_up_summary',
    settings: {
      summarized_object_id: project.id,
      function: 'SUM',
      field_to_aggregate: 'Budget__c',
    },
  });
  const account = await make.record('Account', { Name: `Sakura Shoji ${suffix}` });

  // A1. The related lists of a standard object, standard and custom children.
  await openRecord(page, 'Account', account);
  const projects = relatedList(page, project.apiName, 'Account__c');
  await expect(
    relatedList(page, 'Contact', 'Account').getByRole('heading', { name: '取引先責任者 (0)' }),
  ).toBeVisible();
  await expect(
    relatedList(page, 'Opportunity', 'Account').getByRole('heading', { name: '商談 (0)' }),
  ).toBeVisible();
  await expect(projects.getByRole('heading', { name: 'プロジェクト (0)' })).toBeVisible();
  await expect(projects).toContainText('関連レコードはありません');
  await markPage(page);

  // A2. 「+ 新規」: 取引先 is filled in, also after 保存して新規.
  await projects.getByRole('button', { name: '+ 新規' }).click();
  await expect(formField(page, 'Account__c')).toHaveValue(account.name);
  await formField(page, 'Name').fill('基幹システム');
  await formField(page, 'Budget__c').fill('2000000');
  await page.getByRole('button', { name: '保存して新規' }).click();
  await expect(page.getByTestId('record-form-notice')).toContainText('基幹システム');
  await expect(formField(page, 'Account__c')).toHaveValue(account.name);
  await expect(formField(page, 'Name')).toHaveValue('');
  await formField(page, 'Name').fill('Webサイト');
  await formField(page, 'Budget__c').fill('500000');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByTestId('record-form')).toHaveCount(0);

  // A3 + B6. Count, roll-ups and the cross-object formula, still on the parent's page.
  await expect(projects.getByRole('heading', { name: 'プロジェクト (2)' })).toBeVisible();
  await expect(detail(page, `${count}__c`)).toHaveText('2');
  await expect(detail(page, `${total}__c`)).toHaveText('¥2,500,000');
  await expect(row(projects, '基幹システム').locator('[data-field="Company_Name__c"]')).toHaveText(
    account.name,
  );

  // A4. Editing the budget in the related list changes 予算合計 at once.
  await row(projects, 'Webサイト').getByRole('button', { name: '編集', exact: true }).click();
  await expect(formField(page, 'Budget__c')).toHaveValue('500000');
  await formField(page, 'Budget__c').fill('800000');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(detail(page, `${total}__c`)).toHaveText('¥2,800,000');
  expect(await hasMark(page)).toBe(true);

  // … and so does editing it on its own page, then going Back.
  await projects.getByRole('link', { name: 'Webサイト' }).click();
  await expect(page.getByTestId('record-name')).toHaveText('Webサイト', NAVIGATION);
  await expect(detail(page, 'Company_Name__c')).toHaveText(account.name);
  await headerButton(page, '編集').click();
  await expect(formField(page, 'Budget__c')).toHaveValue('800000');
  await formField(page, 'Budget__c').fill('1000000');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(detail(page, 'Budget__c')).toHaveText('¥1,000,000');
  await page.goBack();
  await expect(page.getByTestId('record-name')).toHaveText(account.name, NAVIGATION);
  await expect(detail(page, `${total}__c`)).toHaveText('¥3,000,000');
  expect(await hasMark(page)).toBe(true);

  // A5. Deleting a project lowers the roll-ups.
  await row(projects, 'Webサイト').getByRole('button', { name: '削除' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '削除' }).click();
  await expect(projects.getByRole('heading', { name: 'プロジェクト (1)' })).toBeVisible();
  await expect(detail(page, `${count}__c`)).toHaveText('1');
  await expect(detail(page, `${total}__c`)).toHaveText('¥2,000,000');
  expect(await hasMark(page)).toBe(true);

  // Five rows at most; すべて表示 has all of them, only this account's, with search.
  const other = await make.record('Account', { Name: `他社 ${suffix}` });
  await make.record(project.apiName, { Name: '他社の案件', Account__c: other.id });
  const extra: StoredRecord[] = [];
  for (let i = 1; i <= 5; i++) {
    extra.push(
      await make.record(project.apiName, {
        Name: `案件${i}`,
        Account__c: account.id,
        Budget__c: 100,
      }),
    );
  }
  await page.reload();
  await expect(projects.getByRole('heading', { name: 'プロジェクト (6)' })).toBeVisible(NAVIGATION);
  await expect(projects.getByTestId('related-row')).toHaveCount(5);
  await projects.getByRole('link', { name: 'すべて表示' }).click();
  await expect(page).toHaveURL(
    new RegExp(`/ja/o/Account/${account.id}/related/${project.apiName}/Account__c$`),
    NAVIGATION,
  );
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('プロジェクト', NAVIGATION);
  await expect(page.getByTestId('record-count')).toHaveText('6 件');
  await expect(page.getByTestId('record-row')).toHaveCount(6);
  await expect(page.getByText('他社の案件')).toHaveCount(0);
  await page.getByRole('button', { name: '新規', exact: true }).click();
  await expect(formField(page, 'Account__c')).toHaveValue(account.name);
  await page.getByRole('button', { name: 'キャンセル' }).click();
  await page.getByRole('searchbox').fill('案件3');
  await page.getByRole('button', { name: '検索', exact: true }).click();
  await expect(page.getByTestId('record-row')).toHaveCount(1, NAVIGATION);
  await expect(page).toHaveURL(/\/related\/.+\?q=/);
  await page.getByRole('link', { name: `「${account.name}」に戻る` }).click();
  await expect(page.getByTestId('record-name')).toHaveText(account.name, NAVIGATION);

  // Down to two projects for the delete of the account.
  for (const record of extra.slice(0, 4)) {
    const res = await page.request.delete(`/api/records/${project.apiName}/${record.id}`, {
      headers: JSON_HEADERS,
    });
    expect(res.ok()).toBe(true);
  }

  // F11. English: related lists, history and the delete dialog.
  await openRecord(page, 'Account', account, 'en');
  await expect(projects.getByRole('heading', { name: 'Projects (2)' })).toBeVisible();
  await expect(projects.getByRole('button', { name: '+ New' })).toBeVisible();
  await expect(projects.getByRole('link', { name: 'View All' })).toBeVisible();
  await expect(
    relatedList(page, 'Contact', 'Account').getByRole('heading', { name: 'Contacts (0)' }),
  ).toBeVisible();
  const history = page.getByTestId('record-history');
  await expect(history.getByRole('heading', { name: 'Field History' })).toBeVisible();
  await expect(history.getByRole('columnheader')).toHaveText(['Date', 'Field', 'User', 'Change']);
  await expect(history.getByTestId('history-row').last()).toContainText('Created.');
  await expect(page.getByRole('heading', { name: 'Attachments (0)', exact: true })).toBeVisible();
  await headerButton(page, 'Delete').click();
  const english = page.getByRole('dialog', { name: 'Delete record' });
  await expect(english.getByTestId('delete-preview')).toHaveText(
    'These related records will also be deleted: 2 Projects',
  );
  await english.getByRole('button', { name: 'Cancel' }).click();

  // C7. Deleting the account deletes its projects.
  await openRecord(page, 'Account', account);
  await headerButton(page, '削除').click();
  const dialog = page.getByRole('dialog', { name: 'レコードの削除' });
  await expect(dialog.getByTestId('delete-preview')).toHaveText(
    '関連するプロジェクト 2件も削除されます',
  );
  await dialog.getByRole('button', { name: '削除' }).click();
  await expect(page).toHaveURL(/\/ja\/o\/Account$/, NAVIGATION);
  await expect(page.getByTestId('setup-status')).toContainText(account.name);
  const left = await page.request.get(`/api/records/${project.apiName}`);
  const names = ((await left.json()) as { records: StoredRecord[] }).records.map((r) => r.name);
  expect(names).toEqual(['他社の案件']);
});

test('a contact whose 取引先 lookup restricts the delete disables 削除 on the account', async ({
  page,
  cleanup,
}) => {
  const suffix = Date.now().toString(36);
  await logIn(page, ADMIN);
  const make = setup(page.request, cleanup, suffix);
  // The standard Contact.Account lookup is always "clear" (standard field settings
  // cannot be changed), so the restricting lookup is a custom field on Contact.
  const lookup = `E2E_Account_${suffix}`;
  await make.field('Contact', {
    apiName: lookup,
    labelJa: '取引先',
    labelEn: 'Account',
    type: 'lookup',
    settings: { related_object_id: await objectId(page.request, 'Account'), on_delete: 'restrict' },
  });
  const account = await make.record('Account', { Name: `E2E制限 ${suffix}` });
  const contact = await make.record('Contact', {
    Name: `山田 ${suffix}`,
    [`${lookup}__c`]: account.id,
  });

  await openRecord(page, 'Account', account);
  await headerButton(page, '削除').click();
  let dialog = page.getByRole('dialog', { name: 'レコードの削除' });
  await expect(dialog.getByRole('alert')).toContainText('削除できません: 取引先責任者 1件');
  await expect(dialog.getByRole('button', { name: '削除' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'キャンセル' }).click();

  // Without the contact the delete is possible.
  await row(relatedList(page, 'Contact', `${lookup}__c`), contact.name)
    .getByRole('button', { name: '削除' })
    .click();
  dialog = page.getByRole('dialog', { name: 'レコードの削除' });
  await dialog.getByRole('button', { name: '削除' }).click();
  await expect(relatedList(page, 'Contact', `${lookup}__c`)).toContainText(
    '関連レコードはありません',
  );
  await headerButton(page, '削除').click();
  await expect(dialog.getByRole('button', { name: '削除' })).toBeEnabled();
});

test('商談: 項目履歴 shows 旧 → 新; a long text only that it changed', async ({
  page,
  cleanup,
}) => {
  const suffix = Date.now().toString(36);
  await logIn(page, ADMIN);
  const make = setup(page.request, cleanup, suffix);
  // Field tracking is off for a new tenant; restored after the test.
  const amount = '/metadata/objects/Opportunity/fields/Amount';
  cleanup.restore(amount, { trackHistory: false });
  await api(page.request, 'PATCH', amount, { trackHistory: true });
  const memo = `E2E_Memo_${suffix}`;
  await make.field('Opportunity', {
    apiName: memo,
    labelJa: '詳細メモ',
    labelEn: 'Long Memo',
    type: 'long_text_area',
    trackHistory: true,
    settings: { length: 1000 },
  });
  const opportunity = await make.record('Opportunity', {
    Name: `E2E商談 ${suffix}`,
    StageName: 'Proposal',
    CloseDate: '2027-03-31',
    Amount: 12000000,
    [`${memo}__c`]: '最初の内容',
  });

  await openRecord(page, 'Opportunity', opportunity);
  const rows = page.getByTestId('record-history').getByTestId('history-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('作成されました');

  await headerButton(page, '編集').click();
  await expect(formField(page, 'Amount')).toHaveValue('12000000');
  await formField(page, 'Amount').fill('15000000');
  await page.getByTestId(`form-field-${memo}__c`).locator('textarea').fill('秘密の新しい内容');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: '金額' })).toContainText('¥12,000,000');
  await expect(rows.filter({ hasText: '金額' }).locator('td').last()).toHaveText(
    /¥12,000,000 → .*¥15,000,000$/,
  );
  await expect(rows.filter({ hasText: '詳細メモ' }).locator('td').last()).toHaveText(
    '変更されました',
  );
  await expect(page.getByTestId('record-history')).not.toContainText('秘密の新しい内容');

  // More rows than one page.
  for (let i = 1; i <= 10; i++) {
    await api(page.request, 'PATCH', `/records/Opportunity/${opportunity.id}`, {
      data: { Amount: 1000 + i },
    });
  }
  await page.reload();
  await expect(rows).toHaveCount(10, NAVIGATION);
  await page.getByTestId('record-history').getByRole('button', { name: 'さらに表示' }).click();
  await expect(rows).toHaveCount(13);
});

test('メモ & 添付ファイル: add, drag & drop, limit, download, delete; Read Only only reads', async ({
  page,
  browser,
  cleanup,
}) => {
  const suffix = Date.now().toString(36);
  await logIn(page, ADMIN);
  const make = setup(page.request, cleanup, suffix);
  // Without activities both are in one section (with them: activities.spec.ts).
  const { apiName } = await make.object('Notes', '添付テスト', 'Notes test', {
    notesAndAttachments: true,
  });
  const record = await make.record(apiName, { Name: `E2E添付 ${suffix}` });
  await openRecord(page, apiName, record);
  const section = page.getByTestId('notes-attachments');
  await expect(section.getByRole('heading', { level: 2 })).toHaveText('メモ & 添付ファイル (0)');

  await section.getByLabel('メモのタイトル').fill('訪問記録');
  await section.getByLabel('メモの内容（任意）').fill('一行目\n二行目');
  await section.getByRole('button', { name: 'メモを追加' }).click();
  await expect(section.getByTestId('note-row')).toContainText('訪問記録');
  await expect(section.getByTestId('note-row')).toContainText('二行目');
  await expect(section.getByLabel('メモのタイトル')).toHaveValue('');

  // Drag & drop.
  const fileName = '見積書 2027.txt';
  const dropped = await page.evaluateHandle((name) => {
    const data = new DataTransfer();
    data.items.add(new File(['見積の内容'], name, { type: 'text/plain' }));
    return data;
  }, fileName);
  const zone = section.getByTestId('file-dropzone');
  await zone.dispatchEvent('dragover', { dataTransfer: dropped });
  await zone.dispatchEvent('drop', { dataTransfer: dropped });
  const file = section.getByTestId('file-row').filter({ hasText: fileName });
  await expect(file).toBeVisible();
  await expect(section.getByRole('heading', { level: 2 })).toHaveText('メモ & 添付ファイル (2)');

  const downloading = page.waitForEvent('download');
  await file.getByRole('link', { name: `「${fileName}」をダウンロード` }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(fileName);
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  expect(Buffer.concat(chunks).toString('utf8')).toBe('見積の内容');

  // E10. Larger than 10 MB: refused before anything is sent; exactly 10 MB is fine.
  const uploads: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/attachments')) uploads.push(r.url());
  });
  const choose = (name: string, size: number) =>
    section.getByTestId('file-input').setInputFiles({
      name,
      mimeType: 'application/octet-stream',
      buffer: Buffer.alloc(size, 1),
    });
  await choose('big.bin', 10 * MB + 1);
  await expect(section.getByRole('alert')).toHaveText(
    '「big.bin」は 10 MB を超えているため、アップロードできません。',
  );
  expect(uploads).toHaveLength(0);
  await choose('limit.bin', 10 * MB);
  await expect(section.getByTestId('file-row').filter({ hasText: 'limit.bin' })).toContainText(
    '10 MB',
    NAVIGATION,
  );
  expect(uploads).toHaveLength(1);

  // The lists come from the server too; Read Only sees and downloads, nothing else.
  const readOnly = await pageAs(browser, READ_ONLY);
  await openRecord(readOnly, apiName, record);
  const readOnlySection = readOnly.getByTestId('notes-attachments');
  await expect(readOnlySection.getByRole('heading', { level: 2 })).toHaveText(
    'メモ & 添付ファイル (3)',
  );
  await expect(readOnlySection.getByRole('link', { name: 'ダウンロード' })).toHaveCount(2);
  await expect(readOnlySection.getByRole('button')).toHaveCount(0);
  await expect(readOnlySection.getByTestId('file-dropzone')).toHaveCount(0);
  await expect(readOnly.getByRole('button', { name: '+ 新規' })).toHaveCount(0);
  await readOnly.context().close();

  for (const name of ['訪問記録', fileName, 'limit.bin']) {
    await section.getByRole('button', { name: `「${name}」を削除` }).click();
    await page.getByRole('dialog').getByRole('button', { name: '削除' }).click();
    await expect(section.getByTestId('notes-status')).toHaveText(`「${name}」を削除しました`);
  }
  await expect(section.getByRole('heading', { level: 2 })).toHaveText('メモ & 添付ファイル (0)');
  await page.reload();
  await expect(section).toContainText('添付ファイルはまだありません', NAVIGATION);
});

test('master-detail is locked on edit; #Error! in details, highlights and lists; parent off the layout; settings off', async ({
  page,
  cleanup,
}) => {
  const suffix = Date.now().toString(36);
  await logIn(page, ADMIN);
  const make = setup(page.request, cleanup, suffix);
  const parent = await make.object('Parent', 'E2E親', 'E2E Parent');
  const child = await make.object('Child', 'E2E子', 'E2E Child');
  await make.field(child.apiName, {
    apiName: 'Parent',
    labelJa: '親',
    labelEn: 'Parent',
    type: 'master_detail',
    settings: { related_object_id: parent.id },
  });
  await make.field(child.apiName, {
    apiName: 'Qty',
    labelJa: '数量',
    labelEn: 'Qty',
    type: 'number',
    settings: { length: 10, decimal_places: 0 },
  });
  await make.field(child.apiName, {
    apiName: 'Rate',
    labelJa: '割合',
    labelEn: 'Rate',
    type: 'formula',
    settings: { formula: '100 / Qty__c', return_type: 'number', decimal_places: 1 },
  });
  // A lookup that is not on the page layout.
  const note = await make.object('Ref', 'E2E参照', 'E2E Ref');
  await make.field(note.apiName, {
    apiName: 'Parent',
    labelJa: '親',
    labelEn: 'Parent',
    type: 'lookup',
    settings: { related_object_id: parent.id, on_delete: 'clear' },
  });
  await api(page.request, 'PATCH', `/metadata/objects/${note.apiName}/fields/Parent__c`, {
    inLayout: false,
  });
  const master = await make.record(parent.apiName, { Name: '親1' });
  const item = await make.record(child.apiName, { Name: '子1', Parent__c: master.id, Qty__c: 0 });

  // #Error! in the related list, the object's list, details and highlights.
  await openRecord(page, parent.apiName, master);
  const children = relatedList(page, child.apiName, 'Parent__c');
  await expect(row(children, '子1').getByTestId('formula-error')).toContainText('#Error!');
  await page.goto(`/ja/o/${child.apiName}`);
  await expect(page.getByTestId('record-row').getByTestId('formula-error')).toContainText(
    '#Error!',
    NAVIGATION,
  );
  await openRecord(page, child.apiName, item);
  await expect(detail(page, 'Rate__c').getByTestId('formula-error')).toBeVisible();
  await expect(highlights(page).getByTestId('formula-error')).toBeVisible();
  // Track Field History and Notes & Attachments are off for this object.
  await expect(page.getByTestId('record-history')).toHaveCount(0);
  await expect(page.getByTestId('notes-attachments')).toHaveCount(0);

  // The master cannot be changed, and the form says why.
  await headerButton(page, '編集').click();
  await expect(formField(page, 'Parent__c')).toBeDisabled();
  await expect(formField(page, 'Parent__c')).toHaveValue('親1');
  await expect(page.getByTestId('form-field-Parent__c')).toContainText(
    '主従関係の親レコードは変更できません',
  );
  await page.getByRole('button', { name: 'キャンセル' }).click();

  // A relationship field the form cannot show still links the new record.
  await openRecord(page, parent.apiName, master);
  const refs = relatedList(page, note.apiName, 'Parent__c');
  await refs.getByRole('button', { name: '+ 新規' }).click();
  await expect(page.getByTestId('form-field-Parent__c')).toHaveCount(0);
  await formField(page, 'Name').fill('参照1');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(refs.getByRole('heading', { name: 'E2E参照 (1)' })).toBeVisible();
  await expect(row(refs, '参照1')).toBeVisible();
});
