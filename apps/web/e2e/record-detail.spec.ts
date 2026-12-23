import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';

// Seeded by `npm run db:seed` (local/CI only).
/** The first visit of a page can be slow while `next dev` compiles it. */
const NAVIGATION = { timeout: 20_000 };
const ADMIN = { email: 'admin@example.co.jp', password: 'demo1234' };
const STANDARD = { email: 'user@example.co.jp', password: 'demo1234' };
const READ_ONLY = { email: 'readonly@example.co.jp', password: 'demo1234' };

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

/** A second user in its own browser context (own session cookie). */
async function pageAs(browser: Browser, user: { email: string; password: string }) {
  const context = await browser.newContext({ timezoneId: 'Asia/Tokyo' });
  const page = await context.newPage();
  await logIn(page, user);
  return page;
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

async function getRecord(request: APIRequestContext, object: string, id: string) {
  const res = await request.get(`/api/records/${object}/${id}`);
  expect(res.ok()).toBe(true);
  return (await res.json()) as StoredRecord;
}

test.describe('Record page (admin)', () => {
  test('open a record: highlights, details, links, rich text; edit it; delete it', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const stamp = Date.now().toString(36);
    const label = `E2E詳細${stamp}`;
    const object = `E2E_Detail_${stamp}__c`;
    const accountName = `E2E詳細取引先${stamp}`;
    const recordName = `E2E詳細レコード${stamp}`;
    await logIn(page, ADMIN);
    const request = page.request;

    await api(request, 'POST', '/metadata/objects', {
      apiName: `E2E_Detail_${stamp}`,
      labelJa: label,
      labelEn: label,
      pluralJa: label,
      pluralEn: label,
      deploymentStatus: 'deployed',
    });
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
          helpText: 'テキストのヘルプです',
          settings: { length: 50 },
        },
        { apiName: 'Site', labelJa: 'ウェブサイト', type: 'url' },
        { apiName: 'Mail', labelJa: 'メール', type: 'email' },
        {
          apiName: 'Acc',
          labelJa: '取引先参照',
          type: 'lookup',
          settings: { related_object_id: accountObjectId },
        },
        {
          apiName: 'Long',
          labelJa: 'メモ',
          type: 'long_text_area',
          settings: { length: 500, visible_lines: 4 },
        },
        {
          apiName: 'Rich',
          labelJa: 'リッチテキスト',
          type: 'rich_text_area',
          settings: { length: 1000, visible_lines: 4 },
        },
        {
          apiName: 'Secret',
          labelJa: '暗号化',
          type: 'encrypted_text',
          settings: { length: 20, mask_type: 'last_four', mask_char: '*' },
        },
      ];
      for (const f of fields) {
        await api(request, 'POST', `/metadata/objects/${object}/fields`, {
          labelEn: 'Field',
          ...f,
        });
      }
      const record = await api<StoredRecord>(request, 'POST', `/records/${object}`, {
        data: {
          Name: recordName,
          Txt__c: '最初の値',
          Site__c: 'https://example.com/path',
          Mail__c: 'taro@example.co.jp',
          Acc__c: account.id,
          Long__c: '1行目\n2行目',
          Rich__c:
            '<p><b>太字</b> <a href="https://example.com/rich">リンク</a></p><p>本文<img src=x onerror="alert(1)"></p>',
          Secret__c: '1234567890',
        },
      });

      await page.goto(`/ja/o/${object}/${record.id}`);
      await expect(page.getByTestId('record-name')).toHaveText(recordName, NAVIGATION);
      await expect(page.getByText(label, { exact: true }).first()).toBeVisible();

      // Highlights: the first 4 non-name fields of the layout.
      const highlights = page.getByTestId('highlights');
      await expect(highlights.locator('dt')).toHaveText([
        'テキスト',
        'ウェブサイト',
        'メール',
        '取引先参照',
      ]);
      await expect(highlights.locator('dd').first()).toHaveText('最初の値');

      // Details: (カスタム) on custom fields only, help tooltip.
      const details = page.getByTestId('record-details');
      const row = (apiName: string) => details.locator(`[data-field="${apiName}"]`);
      await expect(row('Name').getByTestId('custom-tag')).toHaveCount(0);
      await expect(row('Txt__c').locator('dt')).toContainText('テキスト(カスタム)');
      const tip = row('Txt__c').getByRole('tooltip');
      await expect(tip).toBeHidden();
      await row('Txt__c').getByRole('button', { name: 'ヘルプ' }).hover();
      await expect(tip).toBeVisible();
      await expect(tip).toHaveText('テキストのヘルプです');

      // Links: URL in a new tab, email as mailto:, lookup to the related record.
      const site = row('Site__c').getByRole('link');
      await expect(site).toHaveAttribute('href', 'https://example.com/path');
      await expect(site).toHaveAttribute('target', '_blank');
      await expect(site).toHaveAttribute('rel', 'noopener noreferrer');
      await expect(row('Mail__c').getByRole('link')).toHaveAttribute(
        'href',
        'mailto:taro@example.co.jp',
      );
      const lookup = row('Acc__c').getByRole('link', { name: accountName });
      await expect(lookup).toHaveAttribute('href', `/ja/o/Account/${account.id}`);

      // Multi-line text keeps its line breaks.
      expect(await row('Long__c').locator('dd').innerText()).toBe('1行目\n2行目');

      // Rich text: formatting kept, links open in a new tab, no event handlers.
      const rich = row('Rich__c').locator('dd');
      await expect(rich.locator('b')).toHaveText('太字');
      const richLink = rich.getByRole('link', { name: 'リンク' });
      await expect(richLink).toHaveAttribute('href', 'https://example.com/rich');
      await expect(richLink).toHaveAttribute('target', '_blank');
      await expect(richLink).toHaveAttribute('rel', 'noopener noreferrer');
      await expect(rich.locator('img, [onerror]')).toHaveCount(0);

      // Encrypted: admins (View Encrypted Data) see the value, others the mask.
      await expect(row('Secret__c').locator('dd')).toHaveText('1234567890');
      const standard = await pageAs(browser, STANDARD);
      await standard.goto(`/ja/o/${object}/${record.id}`);
      await expect(
        standard.getByTestId('record-details').locator('[data-field="Secret__c"] dd'),
      ).toHaveText('******7890', NAVIGATION);
      await standard.context().close();

      // 編集: the form saves and the page shows the new value.
      await page.getByRole('button', { name: '編集' }).click();
      const form = page.getByTestId('record-form');
      await form.getByTestId('form-field-Txt__c').getByRole('textbox').fill('変更後の値');
      await form.getByRole('button', { name: '保存', exact: true }).click();
      await expect(form).toBeHidden();
      await expect(page.getByText(`「${recordName}」を保存しました`)).toBeVisible();
      await expect(row('Txt__c').locator('dd')).toHaveText('変更後の値');
      await expect(highlights.locator('dd').first()).toHaveText('変更後の値');

      // 削除: confirm, back to the list with a message, the record is gone.
      await page.getByRole('button', { name: '削除' }).click();
      const confirm = page.getByRole('dialog', { name: 'レコードの削除' });
      await expect(confirm).toContainText(`「${recordName}」を削除しますか？`);
      await confirm.getByRole('button', { name: '削除' }).click();
      await expect(page).toHaveURL(new RegExp(`/ja/o/${object}$`), NAVIGATION);
      await expect(page.getByText(`「${recordName}」を削除しました`)).toBeVisible();
      await expect(page.getByRole('link', { name: recordName })).toHaveCount(0);
      expect((await request.get(`/api/records/${object}/${record.id}`)).status()).toBe(404);
    } finally {
      await request.delete(`/api/metadata/objects/${object}`, { headers: JSON_HEADERS });
      await request.delete(`/api/records/Account/${account.id}`, { headers: JSON_HEADERS });
    }
  });

  test('Opportunity stage path: select, mark as current, complete, close won / lost', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const name = `E2E商談${Date.now().toString(36)}`;
    await logIn(page, ADMIN);
    const request = page.request;
    const opp = await api<StoredRecord>(request, 'POST', '/records/Opportunity', {
      data: { Name: name, StageName: 'Prospecting', CloseDate: '2027-03-31' },
    });
    const stage = async () =>
      (await getRecord(request, 'Opportunity', opp.id)).fields.StageName?.value;
    try {
      await page.goto(`/ja/o/Opportunity/${opp.id}`);
      const path = page.getByTestId('stage-path');
      const steps = path.locator('li');
      await expect(steps).toHaveText(['見込み', '評価', '提案', '交渉', '成約/失注'], NAVIGATION);
      const statuses = () =>
        steps.evaluateAll((items) => items.map((li) => li.getAttribute('data-status')));
      const complete = page.getByRole('button', { name: 'フェーズを完了' });
      const markCurrent = page.getByRole('button', { name: '現在のフェーズに設定' });

      // Nothing selected: 「フェーズを完了」 moves to the next stage.
      await expect(steps.nth(0)).toHaveAttribute('data-status', 'current');
      await complete.click();
      await expect(page.getByText('フェーズを「評価」に変更しました')).toBeVisible();
      await expect(steps.nth(1)).toHaveAttribute('data-status', 'current');
      await expect(steps.nth(0)).toHaveAttribute('data-status', 'complete');
      await expect(steps.nth(0)).toContainText('✓');
      expect(await stage()).toBe('Qualification');

      // (2) Clicking a step only selects it: no save until 「現在のフェーズに設定」.
      await steps.nth(3).getByRole('button').click();
      await expect(steps.nth(3)).toHaveAttribute('data-selected', 'true');
      await expect(steps.nth(3).getByRole('button')).toHaveAttribute('aria-pressed', 'true');
      await expect(markCurrent).toBeVisible();
      await expect(complete).toHaveCount(0);
      expect(await stage()).toBe('Qualification');
      // Clicking it again clears the selection.
      await steps.nth(3).getByRole('button').click();
      await expect(steps.nth(3)).not.toHaveAttribute('data-selected', 'true');
      await expect(complete).toBeVisible();
      await steps.nth(3).getByRole('button').click();
      await markCurrent.click();
      await expect(page.getByText('フェーズを「交渉」に変更しました')).toBeVisible();
      await expect(steps.nth(3)).toHaveAttribute('data-status', 'current');
      expect(await statuses()).toEqual(['complete', 'complete', 'complete', 'current', 'upcoming']);
      expect(await stage()).toBe('Negotiation');

      // After the last open stage, 「フェーズを完了」 asks 成約 / 失注.
      await complete.click();
      const dialog = page.getByRole('dialog', { name: '完了フェーズの選択' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel('成約')).toBeChecked();
      await dialog.getByRole('button', { name: '保存' }).click();
      await expect(dialog).toBeHidden();

      // (3) Won: the final step is green 「成約」, no earlier step shows ✓.
      await expect(steps.nth(4)).toHaveAttribute('data-status', 'won');
      await expect(steps.nth(4)).toHaveText('成約');
      await expect(steps.nth(4).getByRole('button')).toHaveCSS(
        'background-color',
        'rgb(46, 132, 74)',
      );
      expect(await statuses()).toEqual(['upcoming', 'upcoming', 'upcoming', 'upcoming', 'won']);
      await expect(path).not.toContainText('✓');
      await expect(complete).toHaveCount(0);
      expect(await stage()).toBe('ClosedWon');

      // Selecting the closed step and marking it current asks again: 失注 = red.
      await steps.nth(4).getByRole('button').click();
      await markCurrent.click();
      await dialog.getByLabel('失注').check();
      await dialog.getByRole('button', { name: '保存' }).click();
      await expect(steps.nth(4)).toHaveAttribute('data-status', 'lost');
      await expect(steps.nth(4)).toHaveText('失注');
      await expect(steps.nth(4).getByRole('button')).toHaveCSS(
        'background-color',
        'rgb(186, 5, 23)',
      );
      expect(await statuses()).toEqual(['upcoming', 'upcoming', 'upcoming', 'upcoming', 'lost']);
      await expect(path).not.toContainText('✓');
      expect(await stage()).toBe('ClosedLost');

      // Reopen at 評価.
      await steps.nth(1).getByRole('button').click();
      await markCurrent.click();
      await expect(steps.nth(4)).toHaveText('成約/失注');
      expect(await statuses()).toEqual(['complete', 'current', 'upcoming', 'upcoming', 'upcoming']);
      expect(await stage()).toBe('Qualification');
    } finally {
      await request.delete(`/api/records/Opportunity/${opp.id}`, { headers: JSON_HEADERS });
    }
  });
});

test.describe('Record page (other profiles)', () => {
  test('Standard User: 編集 and the stage path, no 削除; Read Only: neither', async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000);
    const name = `E2E権限商談${Date.now().toString(36)}`;
    await logIn(page, ADMIN);
    const opp = await api<StoredRecord>(page.request, 'POST', '/records/Opportunity', {
      data: { Name: name, StageName: 'Proposal', CloseDate: '2027-03-31' },
    });
    try {
      const standard = await pageAs(browser, STANDARD);
      await standard.goto(`/ja/o/Opportunity/${opp.id}`);
      await expect(standard.getByTestId('record-name')).toHaveText(name, NAVIGATION);
      await expect(standard.getByRole('button', { name: '編集' })).toBeVisible();
      await expect(standard.getByRole('button', { name: '削除' })).toHaveCount(0);
      await expect(standard.getByRole('button', { name: 'フェーズを完了' })).toBeVisible();
      await standard.context().close();

      const readOnly = await pageAs(browser, READ_ONLY);
      await readOnly.goto(`/ja/o/Opportunity/${opp.id}`);
      await expect(readOnly.getByTestId('record-name')).toHaveText(name, NAVIGATION);
      await expect(readOnly.getByRole('button', { name: '編集' })).toHaveCount(0);
      await expect(readOnly.getByRole('button', { name: '削除' })).toHaveCount(0);
      const steps = readOnly.getByTestId('stage-path').locator('li');
      await expect(steps.nth(2)).toHaveAttribute('data-status', 'current');
      await expect(steps.getByRole('button')).toHaveCount(0);
      await expect(readOnly.getByRole('button', { name: 'フェーズを完了' })).toHaveCount(0);
      await readOnly.context().close();
    } finally {
      await page.request.delete(`/api/records/Opportunity/${opp.id}`, { headers: JSON_HEADERS });
    }
  });
});

test.describe('Delete with related records (M5-A)', () => {
  test('the confirmation lists the details deleted too; a restricting lookup disables 削除', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const suffix = Date.now().toString(36);
    await logIn(page, ADMIN);
    type Created = { id: string; apiName: string };
    const newObject = (key: string, ja: string, en: string) =>
      api<Created>(page.request, 'POST', '/metadata/objects', {
        apiName: `E2E${key}_${suffix}`,
        labelJa: ja,
        labelEn: en,
        pluralJa: ja,
        pluralEn: `${en}s`,
        deploymentStatus: 'deployed',
      });
    const proj = await newObject('Proj', 'E2Eプロジェクト', 'E2E Project');
    const task = await newObject('Task', 'E2Eタスク', 'E2E Task');
    const invoice = await newObject('Inv', 'E2E請求書', 'E2E Invoice');
    try {
      await api(page.request, 'POST', `/metadata/objects/${task.apiName}/fields`, {
        type: 'master_detail',
        apiName: 'Proj',
        labelJa: 'プロジェクト',
        labelEn: 'Project',
        settings: { related_object_id: proj.id },
      });
      await api(page.request, 'POST', `/metadata/objects/${invoice.apiName}/fields`, {
        type: 'lookup',
        apiName: 'Proj',
        labelJa: 'プロジェクト',
        labelEn: 'Project',
        settings: { related_object_id: proj.id, on_delete: 'restrict' },
      });
      const newRecord = (object: string, data: Record<string, unknown>) =>
        api<StoredRecord>(page.request, 'POST', `/records/${object}`, { data });
      const withTasks = await newRecord(proj.apiName, { Name: `P1-${suffix}` });
      for (const name of ['T1', 'T2']) {
        await newRecord(task.apiName, { Name: name, Proj__c: withTasks.id });
      }
      const invoiced = await newRecord(proj.apiName, { Name: `P2-${suffix}` });
      await newRecord(invoice.apiName, { Name: 'I1', Proj__c: invoiced.id });

      // Master-detail: the details are listed, then deleted with the record.
      await page.goto(`/ja/o/${proj.apiName}/${withTasks.id}`);
      await expect(page.getByTestId('record-name')).toHaveText(withTasks.name, NAVIGATION);
      await page.getByRole('button', { name: '削除' }).click();
      let dialog = page.getByRole('dialog', { name: 'レコードの削除' });
      await expect(dialog.getByTestId('delete-preview')).toContainText(
        '次の関連レコードも削除されます: E2Eタスク 2件',
      );
      await dialog.getByRole('button', { name: '削除' }).click();
      await expect(
        page.getByText(
          `「${withTasks.name}」を削除しました（関連する E2Eタスク 2件 も削除されました）`,
        ),
      ).toBeVisible(NAVIGATION);

      // Restricting lookup: the reason is shown and 削除 is disabled.
      await page.goto(`/ja/o/${proj.apiName}/${invoiced.id}`);
      await expect(page.getByTestId('record-name')).toHaveText(invoiced.name, NAVIGATION);
      await page.getByRole('button', { name: '削除' }).click();
      dialog = page.getByRole('dialog', { name: 'レコードの削除' });
      await expect(dialog.getByRole('alert')).toContainText('削除できません: E2E請求書 1件');
      await expect(dialog.getByRole('button', { name: '削除' })).toBeDisabled();
    } finally {
      for (const o of [invoice, task, proj]) {
        await page.request.delete(`/api/metadata/objects/${o.apiName}`, { headers: JSON_HEADERS });
      }
    }
  });
});
