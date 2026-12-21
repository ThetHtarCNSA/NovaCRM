import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';

// Same settings as the API (repository-root .env, else the API defaults).
// (Playwright runs with apps/web as the working directory.)
const rootEnv = resolve(process.cwd(), '../../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);
const REMEMBER_DAYS = Number(process.env.SESSION_REMEMBER_DAYS ?? 30);

// Seeded by `npm run db:seed` (local/CI only).
const ADMIN = { email: 'admin@example.co.jp', password: 'demo1234', name: '管理者 太郎' };
const SESSION_COOKIE = 'novacrm_sid';

async function logIn(page: Page, opts: { rememberMe?: boolean; locale?: 'ja' | 'en' } = {}) {
  const ja = (opts.locale ?? 'ja') === 'ja';
  await page.getByLabel(ja ? 'メールアドレス' : 'Email').fill(ADMIN.email);
  await page.getByLabel(ja ? 'パスワード' : 'Password').fill(ADMIN.password);
  if (opts.rememberMe) {
    await page.getByLabel(ja ? 'ログイン状態を保持する' : 'Keep me signed in').check();
  }
  await page.getByRole('button', { name: ja ? 'ログイン' : 'Log in' }).click();
}

async function sessionCookie(context: BrowserContext) {
  return (await context.cookies()).find((c) => c.name === SESSION_COOKIE);
}

test.describe('protected pages', () => {
  test('redirect to the login page without a session', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/ja\/login$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja');

    await page.goto('/en/home');
    await expect(page).toHaveURL(/\/en\/login$/);
  });

  test('a forged session cookie is rejected by the server-side check', async ({
    page,
    context,
  }) => {
    await context.addCookies([
      { name: SESSION_COOKIE, value: 'forged-token', url: 'http://localhost:3000' },
    ]);
    await page.goto('/ja/home');
    await expect(page).toHaveURL(/\/ja\/login$/);
  });
});

test('login → home → logout', async ({ page, context }) => {
  await page.goto('/ja/home');
  await expect(page).toHaveURL(/\/ja\/login$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('おかえりなさい');

  await logIn(page);

  await expect(page).toHaveURL(/\/ja\/home$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    `こんにちは、${ADMIN.name} さん`,
  );
  // CJK name → first character of the family name.
  await expect(page.getByTestId('user-initials')).toHaveText('管');

  await page.getByRole('button', { name: 'ログアウト' }).click();
  await expect(page).toHaveURL(/\/ja\/login$/);
  expect(await sessionCookie(context)).toBeUndefined();

  // The session is gone: protected pages redirect again.
  await page.goto('/ja/home');
  await expect(page).toHaveURL(/\/ja\/login$/);
});

test('wrong credentials show an error and stay on the login page', async ({ page }) => {
  await page.goto('/ja/login');
  // Unknown email: no failed-login count, so the demo account never gets locked.
  await page.getByLabel('メールアドレス').fill('nobody@example.co.jp');
  await page.getByLabel('パスワード').fill('wrong-password');
  await page.getByRole('button', { name: 'ログイン' }).click();

  await expect(page.getByTestId('login-error')).toHaveText(
    'メールアドレスまたはパスワードが正しくありません。',
  );
  await expect(page).toHaveURL(/\/ja\/login$/);
});

test('empty form shows a validation error without calling the API', async ({ page }) => {
  await page.goto('/ja/login');
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page.getByTestId('login-error')).toHaveText(
    'メールアドレスとパスワードを正しく入力してください。',
  );
});

test.describe('keep me signed in', () => {
  test('off: browser-session cookie (no expiry)', async ({ page, context }) => {
    await page.goto('/ja/login');
    await logIn(page, { rememberMe: false });
    await expect(page).toHaveURL(/\/ja\/home$/);

    const cookie = await sessionCookie(context);
    expect(cookie).toBeDefined();
    expect(cookie!.expires).toBe(-1);
    expect(cookie!.httpOnly).toBe(true);
    expect(cookie!.sameSite).toBe('Lax');
  });

  test(`on: persistent cookie for SESSION_REMEMBER_DAYS`, async ({ page, context }) => {
    await page.goto('/ja/login');
    const before = Date.now() / 1000;
    await logIn(page, { rememberMe: true });
    await expect(page).toHaveURL(/\/ja\/home$/);
    const after = Date.now() / 1000;

    const cookie = await sessionCookie(context);
    expect(cookie).toBeDefined();
    const lifetime = REMEMBER_DAYS * 24 * 60 * 60;
    expect(cookie!.expires).toBeGreaterThanOrEqual(Math.floor(before + lifetime) - 5);
    expect(cookie!.expires).toBeLessThanOrEqual(Math.ceil(after + lifetime) + 5);
    expect(cookie!.httpOnly).toBe(true);
    expect(cookie!.sameSite).toBe('Lax');
  });
});

test('English: switch on the login page, keep the return path', async ({ page }) => {
  await page.goto('/ja/home?tab=1');
  await expect(page).toHaveURL(/\/ja\/login\?next=%2Fhome%3Ftab%3D1$/);

  await page.getByRole('link', { name: 'EN' }).click();
  await expect(page).toHaveURL(/\/en\/login\?next=%2Fhome%3Ftab%3D1$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');

  await logIn(page, { locale: 'en' });
  await expect(page).toHaveURL(/\/en\/home\?tab=1$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Hello, ${ADMIN.name}`);

  // Header switch keeps the page.
  await page.getByRole('link', { name: '日本語' }).click();
  await expect(page).toHaveURL(/\/ja\/home$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    `こんにちは、${ADMIN.name} さん`,
  );
});

test('signed-in users skip the login page', async ({ page }) => {
  await page.goto('/ja/login');
  await logIn(page);
  await expect(page).toHaveURL(/\/ja\/home$/);

  await page.goto('/ja/login');
  await expect(page).toHaveURL(/\/ja\/home$/);

  await page.goto('/');
  await expect(page).toHaveURL(/\/ja\/home$/);
});
