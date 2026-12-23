import { type APIRequestContext, expect, type Page, test } from '@playwright/test';

// Seeded by `npm run db:seed` (local/CI only).
/** The first visit of a page can be slow while `next dev` compiles it. */
const NAVIGATION = { timeout: 20_000 };
const ADMIN = { email: 'admin@example.co.jp', password: 'demo1234' };

async function logIn(page: Page, next: string) {
  await page.goto(`/ja/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel('メールアドレス').fill(ADMIN.email);
  await page.getByLabel('パスワード').fill(ADMIN.password);
  await page.getByRole('button', { name: 'ログイン' }).click();
}

/** An input by its accessible name, matched exactly (getByLabel would also read the hidden "*"). */
const input = (page: Page, name: string) =>
  page
    .getByRole('textbox', { name, exact: true })
    .or(page.getByRole('spinbutton', { name, exact: true }))
    .or(page.getByRole('combobox', { name, exact: true }));

/** Creates a deployed custom object through the API; returns its API name. */
async function createObject(request: APIRequestContext, labelJa: string, labelEn: string) {
  const apiName = `${labelEn.replace(/[^A-Za-z0-9]+/g, '_')}__c`;
  const res = await request.post('/api/metadata/objects', {
    data: {
      apiName,
      labelJa,
      labelEn,
      pluralJa: labelJa,
      pluralEn: `${labelEn}s`,
      deploymentStatus: 'deployed',
    },
  });
  expect(res.status(), `create object ${apiName}`).toBe(201);
  return apiName;
}

async function chooseOption(page: Page, combobox: string, option: string | RegExp) {
  await input(page, combobox).click();
  await page.getByRole('option', { name: option }).click();
}

const typeCard = (page: Page, name: string) =>
  page.getByRole('radiogroup', { name: 'データ型' }).getByRole('radio', { name, exact: true });

/** Step 1 → choose the type → Next. */
async function startField(page: Page, objectApiName: string, typeName: string) {
  await page.goto(`/ja/setup/objects/${objectApiName}/fields/new`);
  await expect(page.getByTestId('wizard-step-1')).toHaveAttribute(
    'aria-current',
    'step',
    NAVIGATION,
  );
  await typeCard(page, typeName).click();
  await page.getByRole('button', { name: '次へ' }).click();
  await expect(page.getByTestId('wizard-step-2')).toHaveAttribute('aria-current', 'step');
}

/** Step 2 labels (the API name follows the English label). */
async function fillLabels(page: Page, ja: string, en: string) {
  await input(page, '項目の表示ラベル（日本語）').fill(ja);
  await input(page, '項目の表示ラベル（英語）').fill(en);
}

/** Steps 2 → 3 → 4, then Save (or Save & New). */
async function finish(page: Page, button: '保存' | '保存 & 新規') {
  await page.getByRole('button', { name: '次へ' }).click();
  await expect(page.getByTestId('wizard-step-3')).toHaveAttribute('aria-current', 'step');
  await page.getByRole('button', { name: '次へ' }).click();
  await expect(page.getByTestId('wizard-step-4')).toHaveAttribute('aria-current', 'step');
  await page.getByRole('button', { name: button, exact: true }).click();
}

test.describe('Setup > 新規カスタム項目ウィザード', () => {
  // Long flows through several pages (each compiled on first visit by `next dev`).
  test.describe.configure({ timeout: 120_000 });

  test('create text, number, picklist, lookup and formula fields; edit one; delete one', async ({
    page,
  }) => {
    const stamp = Date.now().toString(36);
    await logIn(page, '/setup/objects');
    await expect(page).toHaveURL(/\/ja\/setup\/objects$/, NAVIGATION);
    const obj = await createObject(page.request, `E2E項目${stamp}`, `E2E Fields ${stamp}`);

    try {
      // --- Entry from Fields & Relationships ---------------------------------------
      await page.goto(`/ja/setup/objects/${obj}?tab=fields`);
      await page.getByRole('link', { name: '+ 新規カスタム項目' }).click();
      await expect(page).toHaveURL(new RegExp(`/${obj}/fields/new$`), NAVIGATION);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('新規カスタム項目');

      // --- Step 1: radio group, keyboard, disabled reasons -------------------------
      const cards = page.getByRole('radiogroup', { name: 'データ型' }).getByRole('radio');
      await expect(cards).toHaveCount(24);
      const text = typeCard(page, 'テキスト');
      await expect(text).toHaveAttribute('aria-checked', 'true');
      await text.focus();
      await page.keyboard.press('ArrowRight');
      await expect(typeCard(page, 'テキストエリア')).toHaveAttribute('aria-checked', 'true');
      await expect(typeCard(page, 'テキストエリア')).toBeFocused();
      await page.keyboard.press('ArrowLeft');
      await expect(text).toHaveAttribute('aria-checked', 'true');
      // Disabled types say why (aria-describedby) and cannot be chosen.
      const external = typeCard(page, '外部参照関係');
      await expect(external).toHaveAttribute('aria-disabled', 'true');
      await expect(external).toHaveAccessibleDescription(/外部オブジェクトが必要です/);
      const rollUp = typeCard(page, '積み上げ集計');
      await expect(rollUp).toHaveAttribute('aria-disabled', 'true');
      await expect(rollUp).toHaveAccessibleDescription(/主従関係がまだありません/);
      // force: Playwright would otherwise wait for the aria-disabled card to be enabled.
      await rollUp.click({ force: true });
      await expect(rollUp).toHaveAttribute('aria-checked', 'false');
      await expect(text).toHaveAttribute('aria-checked', 'true');

      // --- Text: API name rules, then FLS rules on step 3 --------------------------
      await page.getByRole('button', { name: '次へ' }).click();
      await expect(page.getByRole('heading', { level: 2 })).toHaveText(
        'ステップ 2. 詳細を入力 — テキスト',
      );
      // No English label → no suggestion; Next shows the errors.
      await input(page, '項目の表示ラベル（日本語）').fill('コード');
      await expect(input(page, '項目名')).toHaveValue('');
      await page.getByRole('button', { name: '次へ' }).click();
      await expect(page.getByTestId('error-apiName')).toContainText('英字で始め');
      await expect(page.getByTestId('error-labelEn')).toHaveText('入力してください。');
      await expect(page.getByTestId('wizard-step-2')).toHaveAttribute('aria-current', 'step');
      await input(page, '項目の表示ラベル（英語）').fill('Code');
      await expect(input(page, '項目名')).toHaveValue('Code');
      await input(page, '項目名').fill('1Code');
      await page.getByRole('button', { name: '次へ' }).click();
      await expect(page.getByTestId('error-apiName')).toContainText('英字で始め');
      await input(page, '項目名').fill('Code');
      await input(page, '文字数').fill('300');
      await page.getByRole('button', { name: '次へ' }).click();
      await expect(page.getByTestId('error-length')).toHaveText('範囲外の値です。');
      await input(page, '文字数').fill('50');
      await page.getByRole('button', { name: '次へ' }).click();
      await expect(page.getByTestId('wizard-step-3')).toHaveAttribute('aria-current', 'step');

      const visible = page.getByRole('checkbox', { name: '標準ユーザー に表示' });
      const readOnly = page.getByRole('checkbox', { name: '標準ユーザー は参照のみ' });
      await expect(visible).toBeChecked();
      await expect(readOnly).not.toBeChecked();
      await readOnly.click();
      await expect(readOnly).toBeChecked();
      await visible.click();
      await expect(visible).not.toBeChecked();
      await expect(readOnly).not.toBeChecked();
      await readOnly.click(); // Read-only ticks Visible again
      await expect(visible).toBeChecked();
      await page.getByRole('button', { name: '戻る' }).click();
      await expect(input(page, '文字数')).toHaveValue('50');
      await finish(page, '保存 & 新規');
      await expect(page.getByTestId('setup-status')).toHaveText(
        '項目「コード」を作成しました',
        NAVIGATION,
      );
      await expect(page.getByTestId('wizard-step-1')).toHaveAttribute('aria-current', 'step');

      // --- Number ---------------------------------------------------------------------
      await startField(page, obj, '数値');
      await fillLabels(page, '金額', 'Amount');
      await input(page, '桁数（整数部）').fill('16');
      await input(page, '小数点の位置').fill('2');
      await finish(page, '保存 & 新規');
      await expect(page.getByTestId('setup-status')).toHaveText(
        '項目「金額」を作成しました',
        NAVIGATION,
      );

      // --- Picklist -------------------------------------------------------------------
      await startField(page, obj, '選択リスト');
      await fillLabels(page, 'ランク', 'Rank');
      await page.getByRole('button', { name: '次へ' }).click();
      await expect(page.getByTestId('error-picklistValues')).toHaveText('入力してください。');
      await input(page, '値（1行に1つ）').fill('Gold\nSilver\nBronze');
      await finish(page, '保存 & 新規');
      await expect(page.getByTestId('setup-status')).toHaveText(
        '項目「ランク」を作成しました',
        NAVIGATION,
      );

      // --- Lookup → Account -----------------------------------------------------------
      await startField(page, obj, '参照関係');
      await fillLabels(page, '取引先', 'Account');
      await page.getByRole('button', { name: '次へ' }).click();
      await expect(page.getByTestId('error-relatedObjectId')).toHaveText('入力してください。');
      await chooseOption(page, '関連先', '取引先 (Account)');
      await page
        .getByRole('radio', { name: '参照関係の一部である参照先レコードの削除を許可しない' })
        .check();
      await finish(page, '保存 & 新規');
      await expect(page.getByTestId('setup-status')).toHaveText(
        '項目「取引先」を作成しました',
        NAVIGATION,
      );

      // --- Formula: Insert Field at the cursor, Check Syntax ---------------------------
      await startField(page, obj, '数式');
      await fillLabels(page, '金額の2倍', 'Double Amount');
      await expect(input(page, '項目名')).toHaveValue('Double_Amount');
      const editor = input(page, '数式');
      await editor.fill(' * 2');
      await editor.press('Home'); // cursor at the start
      await chooseOption(page, '項目を挿入', '金額 (Amount__c)');
      await page.getByRole('button', { name: '挿入', exact: true }).click();
      await expect(editor).toHaveValue('Amount__c * 2');
      await editor.press('End');
      await page.getByRole('button', { name: '演算子 + を挿入' }).click();
      await expect(editor).toHaveValue('Amount__c * 2 + ');
      await page.getByRole('button', { name: '構文を確認' }).click();
      await expect(page.getByTestId('syntax-result')).toContainText('文字目');
      await editor.fill('Amount__c * 2');
      await page.getByRole('button', { name: '構文を確認' }).click();
      await expect(page.getByTestId('syntax-result')).toHaveText('構文エラーはありません');
      await page.getByRole('button', { name: '次へ' }).click();
      // Computed fields are always read-only.
      for (const profile of ['システム管理者', '標準ユーザー', '参照のみ']) {
        const ro = page.getByRole('checkbox', { name: `${profile} は参照のみ` });
        await expect(ro).toBeChecked();
        await expect(ro).toBeDisabled();
      }
      await page.getByRole('button', { name: '次へ' }).click();
      await page.getByRole('button', { name: '保存', exact: true }).click();
      await expect(page).toHaveURL(
        new RegExp(`/${obj}/fields/Double_Amount__c\\?status=created$`),
        NAVIGATION,
      );
      await expect(page.getByTestId('setup-status')).toHaveText('項目「金額の2倍」を作成しました');
      await expect(page.getByTestId('field-detail-formula')).toContainText('Amount__c * 2');
      await expect(page.getByTestId('field-fls-standard_user')).toContainText('はい');

      // The fields list has every field, linked to its page.
      await page.goto(`/ja/setup/objects/${obj}?tab=fields`);
      for (const name of ['Code__c', 'Amount__c', 'Rank__c', 'Account__c', 'Double_Amount__c']) {
        await expect(page.getByTestId(`field-row-${name}`)).toBeVisible();
      }

      // --- Edit: opens at step 2, type locked ---------------------------------------
      await page.getByRole('link', { name: 'コード', exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/${obj}/fields/Code__c$`), NAVIGATION);
      await expect(page.getByTestId('field-detail-length')).toContainText('50');
      await expect(page.getByTestId('field-fls-standard_user')).toContainText('はい');
      await page.getByRole('link', { name: '編集' }).click();
      await expect(page).toHaveURL(/\/Code__c\/edit$/, NAVIGATION);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('カスタム項目の編集');
      await expect(page.getByTestId('wizard-step-2')).toHaveAttribute('aria-current', 'step');
      await expect(page.getByRole('button', { name: '戻る' })).toHaveCount(0);
      await expect(page.getByRole('radiogroup', { name: 'データ型' })).toHaveCount(0);
      await expect(input(page, '項目名')).toBeDisabled();
      await input(page, '項目の表示ラベル（日本語）').fill('商品コード');
      await input(page, '文字数').fill('80');
      await page.getByRole('button', { name: '保存', exact: true }).click();
      await expect(page).toHaveURL(/\/Code__c\?status=saved$/, NAVIGATION);
      await expect(page.getByTestId('setup-status')).toHaveText('項目「商品コード」を保存しました');
      await expect(page.getByTestId('field-detail-length')).toContainText('80');

      // --- Delete (custom fields only) ----------------------------------------------
      await page.goto(`/ja/setup/objects/${obj}/fields/Rank__c`);
      await expect(page.getByTestId('field-detail-picklistValues')).toContainText('Gold');
      await page.getByRole('button', { name: '項目を削除' }).click();
      const dialog = page.getByRole('dialog', { name: '項目の削除' });
      await dialog.getByRole('button', { name: '項目を削除' }).click();
      await expect(page).toHaveURL(new RegExp(`/${obj}\\?tab=fields&fieldDeleted=`), NAVIGATION);
      await expect(page.getByTestId('setup-status')).toHaveText('項目「ランク」を削除しました');
      await expect(page.getByTestId('field-row-Rank__c')).toHaveCount(0);

      // Standard and record-name fields have Edit but no Delete.
      await page.goto(`/ja/setup/objects/${obj}/fields/Name`);
      await expect(page.getByRole('link', { name: '編集' })).toBeVisible(NAVIGATION);
      await expect(page.getByRole('button', { name: '項目を削除' })).toHaveCount(0);
    } finally {
      await page.request.delete(`/api/metadata/objects/${obj}`);
    }
  });

  test('master-detail to Account enables roll-up on Account; the relationship is then in use', async ({
    page,
  }) => {
    const stamp = Date.now().toString(36);
    await logIn(page, '/setup/objects');
    await expect(page).toHaveURL(/\/ja\/setup\/objects$/, NAVIGATION);
    const child = await createObject(page.request, `E2E明細${stamp}`, `E2E Detail ${stamp}`);
    const rollUpApiName = `E2E_Count_${stamp}__c`;

    try {
      // --- Master-detail on the custom object → Account ------------------------------
      await startField(page, child, '主従関係');
      await fillLabels(page, '取引先', 'Account');
      await chooseOption(page, '関連先', '取引先 (Account)');
      await expect(page.getByRole('checkbox', { name: /^必須/ })).toBeChecked();
      await expect(page.getByRole('checkbox', { name: /^必須/ })).toBeDisabled();
      await page.getByRole('button', { name: '次へ' }).click();
      await page.getByRole('button', { name: '次へ' }).click();
      // Always required → always on the layout.
      const layout = page.getByRole('checkbox', { name: /に追加$/ });
      await expect(layout).toBeChecked();
      await expect(layout).toBeDisabled();
      await page.getByRole('button', { name: '保存', exact: true }).click();
      await expect(page).toHaveURL(
        new RegExp(`/${child}/fields/Account__c\\?status=created$`),
        NAVIGATION,
      );

      // --- Account: roll-up is now available -----------------------------------------
      await page.goto('/ja/setup/objects/Account/fields/new');
      const rollUp = typeCard(page, '積み上げ集計');
      await expect(rollUp).not.toHaveAttribute('aria-disabled', 'true', NAVIGATION);
      // Account is a standard object: no master-detail on it.
      await expect(typeCard(page, '主従関係')).toHaveAccessibleDescription(
        /カスタムオブジェクトでのみ/,
      );
      await rollUp.click();
      await page.getByRole('button', { name: '次へ' }).click();
      await fillLabels(page, `E2E明細数${stamp}`, `E2E Count ${stamp}`);
      // Options are "Object — Master-detail field".
      await chooseOption(page, '集計対象オブジェクト', `E2E明細${stamp} — 取引先`);
      await expect(input(page, '積み上げ集計の種別')).toContainText('件数 (COUNT)');
      await page.getByRole('button', { name: '次へ' }).click();
      await expect(page.getByRole('checkbox', { name: '標準ユーザー は参照のみ' })).toBeDisabled();
      await page.getByRole('button', { name: '次へ' }).click();
      await page.getByRole('button', { name: '保存', exact: true }).click();
      await expect(page).toHaveURL(
        new RegExp(`/Account/fields/${rollUpApiName}\\?status=created$`),
        NAVIGATION,
      );
      await expect(page.getByTestId('field-detail-rollUpType')).toContainText('COUNT');

      // --- Deleting the master-detail is refused: the roll-up needs it ----------------
      await page.goto(`/ja/setup/objects/${child}/fields/Account__c`);
      await page.getByRole('button', { name: '項目を削除' }).click();
      const dialog = page.getByRole('dialog', { name: '項目の削除' });
      await dialog.getByRole('button', { name: '項目を削除' }).click();
      const error = dialog.getByTestId('delete-field-error');
      await expect(error).toContainText(
        '他の数式または積み上げ集計項目がこの項目を使用しているため、削除できません。',
      );
      await expect(error).toContainText(
        `取引先 の E2E明細数${stamp}（この主従関係を使う積み上げ集計）`,
      );
      await expect(page).toHaveURL(new RegExp(`/${child}/fields/Account__c$`));
    } finally {
      await page.request.delete(`/api/metadata/objects/Account/fields/${rollUpApiName}`);
      await page.request.delete(`/api/metadata/objects/${child}`);
    }
  });
});
