import { randomUUID } from 'node:crypto';
import type { DefaultNavigation, ProfileSummary } from '@novacrm/shared';
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { ADMIN, expect, test } from './support/fixtures';
import { expectNoTab, findTab, navReady } from './support/nav';

// Personal navigation (✏️) and the tenant default (設定 > ナビゲーション). Each
// test logs in as its own new user, so the seeded users keep their tabs.
// The tenant default and the switch are shared: these tests run in order.
test.describe.configure({ mode: 'default' });

const NAVIGATION = { timeout: 20_000 };
const JSON_HEADERS = { 'content-type': 'application/json' };
const PASSWORD = 'e2e-pass-1234';

let admin: APIRequestContext;
const unique = () => randomUUID().slice(0, 8);

test.beforeAll(async ({ playwright }, testInfo) => {
  admin = await playwright.request.newContext({ baseURL: testInfo.project.use.baseURL });
  const login = await admin.post('/api/auth/login', { headers: JSON_HEADERS, data: ADMIN });
  expect(login.ok()).toBe(true);
});
test.afterAll(() => admin.dispose());

async function createUser(): Promise<string> {
  const profiles = (await (await admin.get('/api/profiles')).json()) as ProfileSummary[];
  const email = `e2e-nav-${unique()}@example.co.jp`;
  const res = await admin.post('/api/users', {
    headers: JSON_HEADERS,
    data: {
      email,
      lastName: 'E2E',
      profileId: profiles.find((p) => p.apiName === 'standard_user')!.id,
      password: PASSWORD,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return email;
}

async function createObject(): Promise<{ apiName: string; label: string }> {
  const id = unique();
  const label = `E2E編集${id}`;
  const res = await admin.post('/api/metadata/objects', {
    headers: JSON_HEADERS,
    data: {
      apiName: `E2E_NavEdit_${id}`,
      labelJa: label,
      labelEn: `E2E Edit ${id}`,
      pluralJa: label,
      pluralEn: `E2E Edit ${id}`,
      deploymentStatus: 'deployed',
      hasTab: true,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return { apiName: `E2E_NavEdit_${id}__c`, label };
}

async function logIn(page: Page, email: string, password = PASSWORD) {
  await page.goto('/ja/login');
  await page.getByLabel('メールアドレス').fill(email);
  await page.getByLabel('パスワード').fill(password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page).toHaveURL(/\/ja\/home$/, NAVIGATION);
  await navReady(page);
}

async function openEditor(page: Page): Promise<Locator> {
  await page.getByTestId('nav-edit').click();
  const dialog = page.getByRole('dialog', { name: 'ナビゲーション項目を編集' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function saveEditor(dialog: Locator) {
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog).toBeHidden(NAVIGATION);
}

/** API names of the first `count` items of the editor. */
const firstItems = async (root: Locator | Page, count: number) =>
  (
    await root
      .getByTestId('nav-items')
      .locator('> li')
      .evaluateAll((els) =>
        els.map((e) => e.getAttribute('data-testid')!.slice('nav-item-'.length)),
      )
  ).slice(0, count);

const barKeys = (page: Page, count: number) => async () =>
  (
    await page
      .getByTestId('app-nav')
      .locator('a[data-testid^="nav-tab-"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice('nav-tab-'.length)))
  ).slice(0, count);

test('drag, ↑↓, rename, remove, temporary tab, add, reset', async ({ page }) => {
  await logIn(page, await createUser());
  let dialog = await openEditor(page);
  expect(await firstItems(dialog, 4)).toEqual(['Account', 'Contact', 'Lead', 'Opportunity']);

  // Drag 商談 to the top with the mouse.
  const handle = (await dialog
    .getByRole('button', { name: '商談 をドラッグして並べ替え' })
    .boundingBox())!;
  const top = (await dialog.getByTestId('nav-item-Account').boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, top.y + top.height / 3, { steps: 12 });
  await page.mouse.up();
  await expect
    .poll(() => firstItems(dialog, 4))
    .toEqual(['Opportunity', 'Account', 'Contact', 'Lead']);

  // Keyboard drag; Esc cancels the drag, not the dialog.
  await dialog.getByRole('button', { name: 'リード をドラッグして並べ替え' }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByText('リード は 4 番目の位置にあります。')).toBeAttached();
  // dnd-kit still measures the list right after the pick-up; no user is that fast.
  await page.waitForTimeout(400);
  await page.keyboard.press('ArrowUp');
  await expect(page.getByText('リード は 3 番目の位置にあります。')).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(page.getByText('リード の移動をキャンセルしました。')).toBeAttached();
  await expect(dialog).toBeVisible();

  // ↑, rename (Japanese only), remove.
  await dialog.getByRole('button', { name: 'リード を上へ移動' }).click();
  await dialog.getByRole('button', { name: '取引先 の名前を変更' }).click();
  await dialog.getByLabel('表示名（日本語）').fill('お客様');
  await dialog.getByRole('button', { name: '取引先責任者 を削除' }).click();
  await saveEditor(dialog);

  const expected = ['home', 'Opportunity', 'Account', 'Lead'];
  await expect.poll(barKeys(page, 4)).toEqual(expected);
  await expect(page.getByTestId('nav-tab-Account')).toHaveText('お客様');
  await expectNoTab(page, 'Contact');
  await page.reload();
  await navReady(page);
  await expect.poll(barKeys(page, 4)).toEqual(expected);

  // The removed object still opens, with a temporary tab.
  await page.goto('/ja/o/Contact');
  await navReady(page);
  await expect(page.getByTestId('nav-tab-Contact')).toHaveAttribute('aria-current', 'page');
  await page.goto('/ja/home');
  await expectNoTab(page, 'Contact');

  // English keeps the object label (no English name was given).
  await page.goto('/en/home');
  await navReady(page);
  await expect(page.getByTestId('nav-tab-Account')).toHaveText('Accounts');
  await page.goto('/ja/home');
  await navReady(page);

  // Cancel changes nothing.
  dialog = await openEditor(page);
  await dialog.getByRole('button', { name: 'デフォルトに戻す' }).click();
  await dialog.getByRole('button', { name: 'キャンセル' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(barKeys(page, 4)).toEqual(expected);

  // Add 取引先責任者 back: it goes to the end.
  dialog = await openEditor(page);
  await dialog.getByRole('button', { name: '項目を追加' }).click();
  await dialog.getByRole('button', { name: '取引先責任者 を追加' }).click();
  await saveEditor(dialog);
  await page.reload();
  await expect(await findTab(page, 'Contact')).toBeVisible();
  await page.goto('/ja/home');
  await navReady(page);

  // Reset: default order and names.
  dialog = await openEditor(page);
  await dialog.getByRole('button', { name: 'デフォルトに戻す' }).click();
  await saveEditor(dialog);
  await expect.poll(barKeys(page, 4)).toEqual(['home', 'Account', 'Contact', 'Lead']);
  await expect(page.getByTestId('nav-tab-Account')).toHaveText('取引先');
});

test('phone: ✏️ and ↑↓ work next to 「さらに表示」', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await logIn(page, await createUser());
  const edit = (await page.getByTestId('nav-edit').boundingBox())!;
  const more = (await page.getByTestId('nav-more').boundingBox())!;
  expect(more.x + more.width).toBeLessThanOrEqual(edit.x);
  expect(edit.x + edit.width).toBeLessThanOrEqual(390);

  const dialog = await openEditor(page);
  await dialog.getByRole('button', { name: '取引先 を下へ移動' }).click();
  // Nothing is wider than the phone.
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await expect(dialog.getByRole('button', { name: '取引先 を削除' })).toBeInViewport({ ratio: 1 });
  await saveEditor(dialog);
  await page.getByTestId('nav-more').click();
  await expect(page.getByRole('menuitem').first()).toHaveText('取引先責任者');
});

test('admin default: for users who have not personalized; switch OFF / ON', async ({
  page,
  browser,
  cleanup,
}) => {
  const object = await createObject();
  cleanup.object(object.apiName);
  const original = (await (await admin.get('/api/navigation/default')).json()) as DefaultNavigation;
  cleanup.restore(
    '/navigation/default',
    {
      allowPersonalization: true,
      tabs: original.tabs.map(({ apiName, hidden }) => ({ apiName, hidden })),
    },
    'PUT',
  );

  // This user has personalized: リード first.
  const personalized = await (await browser.newContext()).newPage();
  await logIn(personalized, await createUser());
  const dialog = await openEditor(personalized);
  await dialog.getByRole('button', { name: 'リード を上へ移動' }).click();
  await dialog.getByRole('button', { name: 'リード を上へ移動' }).click();
  await saveEditor(dialog);
  await expect.poll(barKeys(personalized, 3)).toEqual(['home', 'Lead', 'Account']);

  // The admin moves 取引先 down and removes the new object from the default.
  await logIn(page, ADMIN.email, ADMIN.password);
  await page.goto('/ja/setup');
  await page
    .getByRole('navigation', { name: '設定メニュー' })
    .getByRole('link', { name: 'ナビゲーション' })
    .click();
  await expect(page).toHaveURL(/\/ja\/setup\/navigation$/, NAVIGATION);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('ナビゲーション');
  const allow = page.getByRole('switch', {
    name: 'ユーザーによるナビゲーション項目の編集を許可',
  });
  await expect(allow).toBeChecked();
  await page.getByRole('button', { name: '取引先 を下へ移動' }).click();
  await page.getByRole('button', { name: `${object.label} を削除` }).click();
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByTestId('setup-status')).toHaveText('ナビゲーションを保存しました');

  // A user who has not personalized sees the new default.
  const plain = await (await browser.newContext()).newPage();
  await logIn(plain, await createUser());
  await expect.poll(barKeys(plain, 3)).toEqual(['home', 'Contact', 'Account']);
  await expectNoTab(plain, object.apiName);
  await personalized.reload();
  await navReady(personalized);
  await expect.poll(barKeys(personalized, 3)).toEqual(['home', 'Lead', 'Account']);

  // OFF: no ✏️, the default for everyone.
  await allow.click();
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByTestId('setup-status')).toHaveText('ナビゲーションを保存しました');
  await expect(page.getByTestId('nav-edit')).toHaveCount(0);
  await personalized.reload();
  await navReady(personalized);
  await expect(personalized.getByTestId('nav-edit')).toHaveCount(0);
  await expect.poll(barKeys(personalized, 3)).toEqual(['home', 'Contact', 'Account']);

  // ON again: the personal settings are back.
  await allow.click();
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByTestId('nav-edit')).toBeVisible(NAVIGATION);
  await personalized.reload();
  await navReady(personalized);
  await expect(personalized.getByTestId('nav-edit')).toBeVisible();
  await expect.poll(barKeys(personalized, 3)).toEqual(['home', 'Lead', 'Account']);
  await personalized.context().close();
  await plain.context().close();
});
