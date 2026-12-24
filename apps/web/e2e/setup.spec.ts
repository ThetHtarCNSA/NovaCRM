import type { Browser, Page } from '@playwright/test';
import type { ProfileObjectPermissions, ProfileSummary } from '@novacrm/shared';
import { expect, test } from './support/fixtures';

// Seeded by `npm run db:seed` (local/CI only).
/** The first visit of a page can be slow while `next dev` compiles it. */
const NAVIGATION = { timeout: 20_000 };
const ADMIN = { email: 'admin@example.co.jp', password: 'demo1234' };
const STANDARD = { email: 'user@example.co.jp', password: 'demo1234' };

/** The ⚙ button of the header (admins only) and its menu. */
const SETUP_MENU_BUTTON = { name: '設定メニューを開く' };

async function logIn(page: Page, user: { email: string; password: string }, path = '/ja/login') {
  await page.goto(path);
  await page.getByLabel('メールアドレス').fill(user.email);
  await page.getByLabel('パスワード').fill(user.password);
  await page.getByRole('button', { name: 'ログイン' }).click();
}

/** Tries to log in as `user` in a fresh browser context; returns that page. */
async function logInElsewhere(browser: Browser, user: { email: string; password: string }) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, user);
  return page;
}

test.describe('Setup > ユーザー (admin)', () => {
  test('create a user, deactivate (login refused), activate again (login works)', async ({
    page,
    browser,
  }) => {
    const stamp = Date.now().toString(36);
    const newUser = { email: `e2e-${stamp}@example.co.jp`, password: 'e2e-pass-1234' };
    const name = `検証${stamp} 花子`;

    await logIn(page, ADMIN);
    await expect(page).toHaveURL(/\/ja\/home$/);
    // Setup is in the ⚙ menu of the header, not a tab.
    await expect(
      page.getByRole('navigation', { name: 'メインメニュー' }).getByRole('link', { name: '設定' }),
    ).toHaveCount(0);
    await page.getByRole('button', SETUP_MENU_BUTTON).click();
    await page.getByRole('menuitem', { name: '設定' }).click();
    // Setup opens on Object Manager (prototype order); go to Users from the Setup menu.
    await expect(page).toHaveURL(/\/ja\/setup\/objects$/, NAVIGATION);
    await page
      .getByRole('navigation', { name: '設定メニュー' })
      .getByRole('link', { name: 'ユーザー' })
      .click();
    await expect(page).toHaveURL(/\/ja\/setup\/users$/, NAVIGATION);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('ユーザー');

    // New user modal: validation error from the API first.
    await page.getByRole('button', { name: '+ 新規ユーザー' }).click();
    const dialog = page.getByRole('dialog', { name: '新規ユーザー' });
    await dialog.getByRole('button', { name: '保存' }).click();
    await expect(dialog.getByTestId('user-form-error')).toHaveText('入力内容に誤りがあります。');
    await expect(dialog.getByText('必須項目です。').first()).toBeVisible();

    await dialog.getByLabel('姓').fill(`検証${stamp}`);
    await dialog.getByLabel('名').fill('花子');
    await dialog.getByLabel('メールアドレス').fill(newUser.email);
    await dialog.getByLabel('ロール').click();
    await page.getByRole('option', { name: '営業担当' }).click();
    await expect(dialog.getByLabel('プロファイル')).toHaveText('標準ユーザー');
    await dialog.getByLabel('初期パスワード').fill(newUser.password);
    await dialog.getByRole('button', { name: '保存' }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('setup-status')).toHaveText(`ユーザー「${name}」を作成しました`);
    const row = page.getByTestId(`user-row-${newUser.email}`);
    await expect(row).toContainText('営業担当');
    await expect(row).toContainText('標準ユーザー');
    await expect(row).toContainText('未ログイン');

    // Deactivate → the user cannot log in.
    const toggle = page.getByRole('switch', { name: `${name} を有効にする` });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(page.getByTestId('setup-status')).toHaveText(
      `ユーザー「${name}」を無効にしました`,
    );
    await expect(toggle).not.toBeChecked();

    const refused = await logInElsewhere(browser, newUser);
    await expect(refused.getByTestId('login-error')).toHaveText(
      'メールアドレスまたはパスワードが正しくありません。',
    );
    await refused.context().close();

    // The change is stored: still off after a reload.
    await page.reload();
    await expect(page.getByRole('switch', { name: `${name} を有効にする` })).not.toBeChecked();

    // Activate → login works; a standard user has no ⚙ Setup menu.
    await page.getByRole('switch', { name: `${name} を有効にする` }).click();
    await expect(page.getByTestId('setup-status')).toHaveText(
      `ユーザー「${name}」を有効にしました`,
    );

    const allowed = await logInElsewhere(browser, newUser);
    await expect(allowed).toHaveURL(/\/ja\/home$/);
    await expect(allowed.getByTestId('user-initials')).toBeVisible();
    await expect(allowed.getByRole('button', SETUP_MENU_BUTTON)).toHaveCount(0);
    await expect(allowed.getByRole('link', { name: '設定' })).toHaveCount(0);
    await allowed.context().close();
  });

  test('the signed-in admin cannot deactivate themselves', async ({ page }) => {
    await logIn(page, ADMIN, '/ja/login?next=%2Fsetup%2Fusers');
    await expect(page).toHaveURL(/\/ja\/setup\/users$/, NAVIGATION);
    await expect(page.getByRole('switch', { name: '管理者 太郎 を有効にする' })).toBeDisabled();
  });
});

test.describe('Setup > ロールと権限 (admin)', () => {
  test('auto-fix rules, save, reload, restore', async ({ page, cleanup }) => {
    await logIn(page, ADMIN, '/ja/login?next=%2Fsetup%2Fpermissions');
    await expect(page).toHaveURL(/\/ja\/setup\/permissions$/, NAVIGATION);
    // Put Standard User's Lead permissions back after the test (also when it fails).
    const profiles = (await (await page.request.get('/api/profiles')).json()) as ProfileSummary[];
    const standardProfile = profiles.find((p) => p.apiName === 'standard_user')!;
    const path = `/profiles/${standardProfile.id}/object-permissions`;
    const before = (await (
      await page.request.get(`/api${path}`)
    ).json()) as ProfileObjectPermissions;
    const lead = before.permissions.find((r) => r.apiName === 'Lead')!;
    const { objectId, read, create, edit } = lead;
    cleanup.restore(
      path,
      { permissions: [{ objectId, read, create, edit, delete: lead.delete }] },
      'PUT',
    );
    await expect(page.getByLabel('プロファイル')).toHaveText('標準ユーザー');

    const cell = (permission: string) =>
      page.getByRole('checkbox', { name: `リード：${permission}` });
    const save = page.getByRole('button', { name: '保存' });

    // Defaults for Standard User: read / create / edit.
    await expect(cell('参照')).toBeChecked();
    await expect(cell('作成')).toBeChecked();
    await expect(cell('編集')).toBeChecked();
    await expect(cell('削除')).not.toBeChecked();
    await expect(save).toBeDisabled();

    // Read off → create / edit / delete off.
    await cell('参照').click();
    for (const p of ['参照', '作成', '編集', '削除']) await expect(cell(p)).not.toBeChecked();
    await expect(page.getByText('保存されていない変更があります')).toBeVisible();
    await save.click();
    await expect(page.getByTestId('setup-status')).toHaveText('権限を保存しました');

    await page.reload();
    await expect(cell('参照')).not.toBeChecked();
    await expect(cell('作成')).not.toBeChecked();

    // Delete on → edit and read on.
    await cell('削除').click();
    await expect(cell('参照')).toBeChecked();
    await expect(cell('編集')).toBeChecked();
    await expect(cell('作成')).not.toBeChecked();

    // Edit off → delete off.
    await cell('編集').click();
    await expect(cell('削除')).not.toBeChecked();
    await expect(cell('参照')).toBeChecked();

    // Restore the default (read / create / edit) and save.
    await cell('作成').click();
    await cell('編集').click();
    await save.click();
    await expect(page.getByTestId('setup-status')).toHaveText('権限を保存しました');
    await page.reload();
    await expect(cell('参照')).toBeChecked();
    await expect(cell('作成')).toBeChecked();
    await expect(cell('編集')).toBeChecked();
    await expect(cell('削除')).not.toBeChecked();
  });

  test('the admin profile is shown read-only', async ({ page }) => {
    await logIn(page, ADMIN, '/ja/login?next=%2Fsetup%2Fpermissions');
    await expect(page).toHaveURL(/\/ja\/setup\/permissions$/, NAVIGATION);
    await page.getByLabel('プロファイル').click();
    await page.getByRole('option', { name: 'システム管理者' }).click();
    await expect(page.getByLabel('プロファイル')).toHaveText('システム管理者');
    await expect(
      page.getByText('管理者プロファイルは常にすべてのオブジェクトにアクセスできるため'),
    ).toBeVisible();
    await expect(page.getByRole('checkbox', { name: '商談：削除' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: '商談：削除' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '保存' })).toHaveCount(0);
  });

  test('English UI', async ({ page }) => {
    await logIn(page, ADMIN, '/ja/login?next=%2Fsetup%2Fpermissions');
    await expect(page).toHaveURL(/\/ja\/setup\/permissions$/, NAVIGATION);
    await page.getByRole('link', { name: 'EN' }).click();
    await expect(page).toHaveURL(/\/en\/setup\/permissions$/, NAVIGATION);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Roles & permissions');
    await expect(page.getByRole('checkbox', { name: 'Opportunities: Read' })).toBeVisible();
  });
});

test.describe('non-admin users', () => {
  test('see no ⚙ Setup menu, are sent home from Setup URLs and get 403 from the API', async ({
    page,
  }) => {
    await logIn(page, STANDARD);
    await expect(page).toHaveURL(/\/ja\/home$/);
    const nav = page.getByRole('navigation', { name: 'メインメニュー' });
    await expect(nav.getByRole('link', { name: 'ホーム' })).toBeVisible();
    await expect(page.getByTestId('user-initials')).toBeVisible();
    await expect(page.getByRole('button', SETUP_MENU_BUTTON)).toHaveCount(0);
    await expect(page.getByRole('link', { name: '設定' })).toHaveCount(0);

    for (const path of ['/ja/setup', '/ja/setup/users', '/ja/setup/permissions']) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/ja\/home$/);
    }

    for (const path of ['/api/users', '/api/profiles', '/api/roles']) {
      const res = await page.request.get(path);
      expect(res.status(), path).toBe(403);
    }
  });
});
