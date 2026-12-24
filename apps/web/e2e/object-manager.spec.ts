import type { Page } from '@playwright/test';
import { expect, test } from './support/fixtures';

// Seeded by `npm run db:seed` (local/CI only).
/** The first visit of a page can be slow while `next dev` compiles it. */
const NAVIGATION = { timeout: 20_000 };
const ADMIN = { email: 'admin@example.co.jp', password: 'demo1234' };
const STANDARD = { email: 'user@example.co.jp', password: 'demo1234' };

async function logIn(page: Page, user: { email: string; password: string }, next?: string) {
  await page.goto(next ? `/ja/login?next=${encodeURIComponent(next)}` : '/ja/login');
  await page.getByLabel('メールアドレス').fill(user.email);
  await page.getByLabel('パスワード').fill(user.password);
  await page.getByRole('button', { name: 'ログイン' }).click();
}

/**
 * An input by its accessible name, matched exactly ("表示ラベル（日本語）" ≠
 * "複数形の表示ラベル（日本語）"). getByLabel would also read the hidden "*".
 */
const input = (page: Page, name: string) =>
  page
    .getByRole('textbox', { name, exact: true })
    .or(page.getByRole('spinbutton', { name, exact: true }))
    .or(page.getByRole('combobox', { name, exact: true }));

/** The names of the page layout rows, top to bottom. */
/** Every object has them, after its own fields. */
const AUDIT_FIELDS = ['CreatedById', 'CreatedDate', 'LastModifiedById', 'LastModifiedDate'];
const SYSTEM_FIELDS = ['OwnerId', ...AUDIT_FIELDS];

async function layoutOrder(page: Page): Promise<string[]> {
  const ids = await page
    .getByTestId('layout-rows')
    .locator('li')
    .evaluateAll((items) => items.map((li) => li.getAttribute('data-testid') ?? ''));
  return ids.map((id) => id.replace('layout-row-', ''));
}

test.describe('Setup > オブジェクトマネージャー (admin)', () => {
  test('create an object, edit it, reorder its page layout, delete it', async ({
    page,
    cleanup,
  }) => {
    const stamp = Date.now().toString(36);
    const labelJa = `E2E案件${stamp}`;
    const labelEn = `E2E Deal ${stamp}`;
    const apiName = `E2E_Deal_${stamp}__c`;
    // The test deletes it in the UI at the end; this covers a failure before that.
    cleanup.object(apiName);

    await logIn(page, ADMIN, '/setup/objects');
    await expect(page).toHaveURL(/\/ja\/setup\/objects$/, NAVIGATION);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('オブジェクトマネージャー');
    // Standard objects are listed with their field count.
    const account = page.getByTestId('object-row-Account');
    await expect(account).toContainText('取引先');
    await expect(account).toContainText('標準');
    await expect(account.locator('td').last()).toHaveText(/^\d+$/);

    // --- New Custom Object --------------------------------------------------------------
    await page.getByRole('link', { name: '+ 新規カスタムオブジェクト' }).click();
    await expect(page).toHaveURL(/\/ja\/setup\/objects\/new$/, NAVIGATION);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('新規カスタムオブジェクト');

    // Every Salesforce section is there.
    for (const section of [
      'カスタムオブジェクトの情報',
      'レコード名の表示ラベルと形式',
      'オプション機能',
      'オブジェクトの分類',
      'リリース状況',
      '検索状況',
      'オブジェクト作成オプション',
    ]) {
      await expect(page.getByRole('heading', { level: 2, name: section })).toBeVisible();
    }

    await input(page, '表示ラベル（日本語）').fill(labelJa);
    await input(page, '表示ラベル（英語）').fill(labelEn);
    // The Japanese plural follows the label; the object name follows the English label.
    await expect(input(page, '複数形の表示ラベル（日本語）')).toHaveValue(labelJa);
    await expect(input(page, 'オブジェクト名')).toHaveValue(`E2E_Deal_${stamp}`);
    await input(page, '複数形の表示ラベル（英語）').fill(`${labelEn}s`);

    // Custom help URL must be https://.
    await page.getByRole('radio', { name: 'カスタム URL のページを開く' }).check();
    await input(page, 'ヘルプの URL').fill('http://example.com/help');

    // Auto number record name with a live preview.
    await input(page, 'データ型').click();
    await page.getByRole('option', { name: '自動採番' }).click();
    await input(page, '表示形式').fill('E2E-{YYYY}-{0000}');
    await input(page, '開始番号').fill('5');
    await expect(page.getByTestId('auto-number-preview')).toHaveText(
      /^プレビュー：E2E-\d{4}-0005$/,
    );
    await input(page, '表示形式').fill('E2E-');
    await expect(page.getByTestId('auto-number-preview')).toHaveText('プレビュー：—');
    await input(page, '表示形式').fill('E2E-{YYYY}-{0000}');

    await page.getByRole('checkbox', { name: 'レポートを許可' }).click();
    await page.getByRole('radio', { name: 'リリース済み' }).check();

    await page.getByRole('button', { name: '保存' }).click();
    await expect(page.getByTestId('error-helpUrl')).toHaveText(
      'https:// で始まる URL を入力してください。',
    );
    await expect(page).toHaveURL(/\/new$/);
    await input(page, 'ヘルプの URL').fill('https://example.com/help');
    await page.getByRole('button', { name: '保存' }).click();

    await expect(page).toHaveURL(
      new RegExp(`/ja/setup/objects/${apiName}\\?status=created$`),
      NAVIGATION,
    );
    await expect(page.getByTestId('setup-status')).toHaveText(
      `オブジェクト「${labelJa}」を作成しました`,
    );
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(labelJa);
    await expect(page.getByTestId('detail-apiName')).toContainText(apiName);
    await expect(page.getByTestId('detail-recordNameType')).toContainText(
      '自動採番 (E2E-{YYYY}-{0000})',
    );
    await expect(page.getByTestId('detail-autoNumberNext')).toContainText('5');
    await expect(page.getByTestId('detail-allowReports')).toContainText('はい');
    await expect(page.getByTestId('detail-deploymentStatus')).toContainText('リリース済み');
    await expect(page.getByTestId('detail-helpType')).toContainText('https://example.com/help');

    // --- Duplicate API name -----------------------------------------------------------
    await page.goto('/ja/setup/objects/new');
    await input(page, '表示ラベル（日本語）').fill(`${labelJa}重複`);
    await input(page, '表示ラベル（英語）').fill(labelEn);
    await input(page, '複数形の表示ラベル（英語）').fill(`${labelEn}s`);
    await page.getByRole('button', { name: '保存' }).click();
    await expect(page.getByTestId('error-apiName')).toHaveText(
      'この API 参照名のオブジェクトは既に存在します。',
    );
    await expect(page).toHaveURL(/\/new$/);

    // --- Edit (same page, API name locked) -------------------------------------------
    await page.goto(`/ja/setup/objects/${apiName}`);
    await page.getByRole('link', { name: '編集' }).click();
    await expect(page).toHaveURL(new RegExp(`/${apiName}/edit$`), NAVIGATION);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('カスタムオブジェクトの編集');
    await expect(input(page, 'オブジェクト名')).toBeDisabled();
    await expect(input(page, 'オブジェクト名')).toHaveValue(`E2E_Deal_${stamp}`);
    // Editing shows the next number, not the starting number.
    await expect(input(page, '次の番号')).toHaveValue('5');
    await input(page, '表示ラベル（日本語）').fill(`${labelJa}改`);
    await input(page, '説明').fill('E2E で作成したオブジェクト');
    await page.getByRole('button', { name: '保存' }).click();
    await expect(page).toHaveURL(new RegExp(`/${apiName}\\?status=saved$`), NAVIGATION);
    await expect(page.getByTestId('setup-status')).toHaveText(
      `オブジェクト「${labelJa}改」を保存しました`,
    );
    await expect(page.getByTestId('detail-description')).toContainText(
      'E2E で作成したオブジェクト',
    );
    // Saving other settings did not restart the numbering.
    await expect(page.getByTestId('detail-autoNumberNext')).toContainText('5');

    // --- Page layout ------------------------------------------------------------------
    for (const [name, ja] of [
      ['Alpha', 'アルファ'],
      ['Beta', 'ベータ'],
    ]) {
      const res = await page.request.post(`/api/metadata/objects/${apiName}/fields`, {
        data: { type: 'text', apiName: name, labelJa: ja, labelEn: name },
      });
      expect(res.status(), `create field ${name}`).toBe(201);
    }
    await page.goto(`/ja/setup/objects/${apiName}?tab=layout`);
    await expect(page.getByRole('tab', { name: 'ページレイアウト' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await layoutOrder(page)).toEqual(['Name', 'Alpha__c', 'Beta__c', ...SYSTEM_FIELDS]);
    // The record name always stays on the layout.
    await expect(page.getByRole('checkbox', { name: '名前 を表示' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '名前 を上へ移動' })).toBeDisabled();
    const save = page.getByRole('button', { name: '保存', exact: true });
    await expect(save).toBeDisabled();

    await page.getByRole('button', { name: 'ベータ を上へ移動' }).click();
    await page.getByRole('checkbox', { name: 'アルファ を表示' }).click();
    expect(await layoutOrder(page)).toEqual(['Name', 'Beta__c', 'Alpha__c', ...SYSTEM_FIELDS]);
    await expect(page.getByText('保存されていない変更があります')).toBeVisible();

    // Unsaved changes: switching tabs or leaving asks first (cancel = stay).
    page.once('dialog', (dialog) => {
      expect(dialog.message()).toBe('保存されていない変更は破棄されます。よろしいですか？');
      void dialog.dismiss();
    });
    await page.getByRole('tab', { name: '詳細' }).click();
    await expect(page.getByRole('tab', { name: 'ページレイアウト' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    page.once('dialog', (dialog) => void dialog.dismiss());
    await page.getByRole('link', { name: '← オブジェクトマネージャー' }).click();
    await expect(page).toHaveURL(new RegExp(`/${apiName}\\?tab=layout$`));
    expect(await layoutOrder(page)).toEqual(['Name', 'Beta__c', 'Alpha__c', ...SYSTEM_FIELDS]);

    await save.click();
    await expect(page.getByTestId('setup-status')).toHaveText('ページレイアウトを保存しました');
    await expect(save).toBeDisabled();

    await page.reload();
    // Shown fields first, then the hidden ones.
    expect(await layoutOrder(page)).toEqual([
      'Name',
      'Beta__c',
      'OwnerId',
      'Alpha__c',
      ...AUDIT_FIELDS,
    ]);
    await expect(page.getByRole('checkbox', { name: 'ベータ を表示' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'アルファ を表示' })).not.toBeChecked();

    // Discarding (OK) switches the tab and throws the change away.
    await page.getByRole('button', { name: 'ベータ を上へ移動' }).click();
    expect(await layoutOrder(page)).toEqual([
      'Beta__c',
      'Name',
      'OwnerId',
      'Alpha__c',
      ...AUDIT_FIELDS,
    ]);
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByRole('tab', { name: '項目とリレーション' }).click();
    await expect(page.getByTestId('field-row-Beta__c')).toContainText('テキスト');
    await page.getByRole('tab', { name: 'ページレイアウト' }).click();
    expect(await layoutOrder(page)).toEqual([
      'Name',
      'Beta__c',
      'OwnerId',
      'Alpha__c',
      ...AUDIT_FIELDS,
    ]);

    // --- Delete (type the label to confirm) -------------------------------------------
    await page.getByRole('tab', { name: '詳細' }).click();
    await page.getByRole('button', { name: '削除' }).click();
    const dialog = page.getByRole('dialog', { name: 'オブジェクトの削除' });
    const confirmDelete = dialog.getByRole('button', { name: '削除' });
    await expect(confirmDelete).toBeDisabled();
    await dialog.getByRole('textbox').fill('違う名前');
    await expect(confirmDelete).toBeDisabled();
    await dialog.getByRole('textbox').fill(`${labelJa}改`);
    await confirmDelete.click();

    await expect(page).toHaveURL(/\/ja\/setup\/objects\?deleted=/, NAVIGATION);
    await expect(page.getByTestId('setup-status')).toHaveText(
      `オブジェクト「${labelJa}改」を削除しました`,
    );
    await expect(page.getByTestId(`object-row-${apiName}`)).toHaveCount(0);
    const gone = await page.request.get(`/api/metadata/objects/${apiName}`);
    expect(gone.status()).toBe(404);
  });

  test('a standard object (取引先): only labels, description and help can be edited', async ({
    page,
    cleanup,
  }) => {
    const note = `E2E ${Date.now().toString(36)}`;
    await logIn(page, ADMIN, '/setup/objects/Account');
    await expect(page).toHaveURL(/\/ja\/setup\/objects\/Account$/, NAVIGATION);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('取引先');
    // Standard objects cannot be deleted.
    await expect(page.getByRole('button', { name: '削除' })).toHaveCount(0);

    await page.getByRole('link', { name: '編集' }).click();
    await expect(page).toHaveURL(/\/Account\/edit$/, NAVIGATION);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('標準オブジェクトの編集');

    for (const label of ['表示ラベル（日本語）', '表示ラベル（英語）', '説明']) {
      await expect(input(page, label)).toBeEnabled();
    }
    for (const label of ['オブジェクト名', 'レコード名（日本語）', 'データ型']) {
      await expect(input(page, label)).toBeDisabled();
    }
    for (const name of ['レポートを許可', '共有を許可', '検索を許可']) {
      await expect(page.getByRole('checkbox', { name })).toBeDisabled();
    }
    await expect(page.getByRole('radio', { name: 'リリース済み' })).toBeDisabled();

    const original = await input(page, '説明').inputValue();
    // Restore the seed value after the test (also when it fails).
    cleanup.restore('/metadata/objects/Account', { description: original || null });
    await input(page, '説明').fill(note);
    await page.getByRole('button', { name: '保存' }).click();
    await expect(page).toHaveURL(/\/Account\?status=saved$/, NAVIGATION);
    await expect(page.getByTestId('detail-description')).toContainText(note);
  });
});

test.describe('Setup > Object Manager (English UI)', () => {
  test('list, new object form and preview in English', async ({ page }) => {
    await logIn(page, ADMIN, '/setup/objects');
    await expect(page).toHaveURL(/\/ja\/setup\/objects$/, NAVIGATION);
    await page.goto('/en/setup/objects');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Object Manager');
    await expect(page.getByTestId('object-row-Account')).toContainText('Account');
    await page.getByRole('link', { name: '+ New Custom Object' }).click();
    await expect(page).toHaveURL(/\/en\/setup\/objects\/new$/, NAVIGATION);
    await input(page, 'Data Type').click();
    await page.getByRole('option', { name: 'Auto Number' }).click();
    await expect(page.getByTestId('auto-number-preview')).toHaveText('Preview: A-0001');
    await expect(page.getByText('e.g. A-{0000}, INV-{YYYY}-{000}')).toBeVisible();
  });
});

test.describe('Setup > オブジェクトマネージャー (standard user)', () => {
  test('cannot open Object Manager pages or its API', async ({ page }) => {
    await logIn(page, STANDARD);
    await expect(page).toHaveURL(/\/ja\/home$/, NAVIGATION);

    for (const path of [
      '/ja/setup/objects',
      '/ja/setup/objects/new',
      '/ja/setup/objects/Account',
      '/ja/setup/objects/Account/edit',
    ]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/ja\/home$/);
    }

    for (const path of ['/api/metadata/objects', '/api/metadata/objects/Account']) {
      const res = await page.request.get(path);
      expect(res.status(), path).toBe(403);
    }
  });
});
