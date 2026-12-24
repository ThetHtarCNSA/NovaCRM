import { expect, type Locator, type Page } from '@playwright/test';

/**
 * The main tab bar shows only the tabs that fit; the rest are in the
 * 「さらに表示」 menu. Tests run in parallel and create objects (= tabs), so
 * a test must never assume that an object's tab is in the visible bar.
 */

/** The tab bar, once it has measured its tabs (data-ready). */
export async function navReady(page: Page): Promise<Locator> {
  const nav = page.getByTestId('app-nav');
  await expect(nav).toHaveAttribute('data-ready', 'true');
  return nav;
}

/**
 * The visible link of an object's tab: in the bar, or in the 「さらに表示」
 * menu (opened here). `apiName` = object API name, or `home`.
 */
export async function findTab(page: Page, apiName: string): Promise<Locator> {
  await navReady(page);
  const inBar = page.getByTestId(`nav-tab-${apiName}`);
  if (await inBar.isVisible()) return inBar;
  await page.getByTestId('nav-more').click();
  const item = page.getByTestId(`nav-more-item-${apiName}`);
  await expect(item).toBeVisible();
  return item;
}

/** Opens an object's list from the main tabs (bar or 「さらに表示」 menu). */
export async function openTab(page: Page, apiName: string): Promise<void> {
  await (await findTab(page, apiName)).click();
}

/** The user has no tab for the object: neither in the bar nor in the menu. */
export async function expectNoTab(page: Page, apiName: string): Promise<void> {
  await navReady(page);
  await expect(page.getByTestId(`nav-tab-${apiName}`)).toHaveCount(0);
  const more = page.getByTestId('nav-more');
  if (await more.isVisible()) {
    await more.click();
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(page.getByTestId(`nav-more-item-${apiName}`)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
  }
}
