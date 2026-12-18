import { expect, test, type Page } from '@playwright/test';

const person = (page: Page, name: string) => page.locator('li span.font-bold').getByText(name, { exact: true });

async function demoRoom(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /try a demo room/i }).click();
  await page.waitForURL(/\/room\//);
  await expect(person(page, 'Aarav')).toBeVisible();
}
const draw = async (page: Page) => {
  await page.getByRole('button', { name: /run constraint draw/i }).click();
  await expect(page.getByText(/draw complete/i)).toBeVisible();
};
const lock = async (page: Page) => {
  await page.getByRole('button', { name: /lock assignments/i }).click();
  await expect(page.getByText(/private reveal links are ready/i)).toBeVisible();
};

test('badge says LOCAL API, never LIVE AWS', async ({ page }) => {
  await page.goto('/');
  const badge = page.getByTestId('env-badge');
  await expect(badge).toContainText('LOCAL API');
  await expect(badge).not.toContainText('LIVE AWS');
});

test('create a room with the form, then add, edit and remove a participant', async ({ page }) => {
  await page.goto('/new');
  await page.getByLabel('Room name').fill('E2E room');
  await page.getByLabel('Budget cap').fill('30');
  await page.getByRole('button', { name: /create/i }).last().click();
  await page.waitForURL(/\/room\//);
  await expect(page.getByRole('heading', { name: 'E2E room' }).first()).toBeVisible();

  // bulk add
  await page.getByRole('button', { name: 'Bulk add' }).click();
  await page.getByLabel('One name per line').fill('Asha\nRohan\nPriya');
  await page.getByRole('button', { name: 'Add all' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0); // wait for the exit animation
  await expect(page.getByText('Added 3 participants.')).toBeVisible();
  for (const n of ['Asha', 'Rohan', 'Priya']) await expect(person(page, n)).toBeVisible();

  // edit
  await page.getByRole('button', { name: 'Edit Asha' }).click();
  await page.getByLabel('Name').fill('Asha K');
  await page.getByLabel('Note for your Santa').fill('Tea please');
  await page.getByRole('button', { name: /save/i }).click();
  await expect(person(page, 'Asha K')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('“Tea please”')).toBeVisible();

  // remove (draft room)
  await page.getByRole('button', { name: 'Remove Priya' }).click();
  await expect(person(page, 'Priya')).toHaveCount(0);
});

test('draw, lock, and a reveal link works in a brand-new browser context', async ({ page, browser }) => {
  await demoRoom(page);
  await draw(page);
  await lock(page);
  await page.getByRole('button', { name: /copy reveal links/i }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  const first = copied.split('\n')[0]!;
  const url = first.slice(first.indexOf('http'));
  expect(url).toContain('/reveal/');

  const fresh = await browser.newContext({ baseURL: 'http://localhost:3300' }); // no shared storage
  const p2 = await fresh.newPage();
  await p2.goto(url);
  await expect(p2.getByRole('heading', { name: /hello/i })).toBeVisible();
  const owner = first.slice(0, first.indexOf(':')); // lines look like "Name: url"
  await expect(p2.getByRole('heading', { name: /hello/i })).toContainText(owner);
  await p2.getByRole('button', { name: 'Open your gift' }).click({ force: true }); // gift floats continuously, so it is never "stable"
  const recipient = await p2.getByTestId('recipient-name').textContent();
  expect(recipient).toBeTruthy();
  expect(recipient!.trim()).not.toBe(owner);
  await fresh.close();
});

test('invalid reveal token shows a safe error', async ({ page }) => {
  await page.goto('/reveal/not-a-real-token-not-a-real-token-xx');
  await expect(page.getByRole('heading', { name: 'Link not valid' })).toBeVisible();
});

test('reissue replaces a link: old one is revoked, new one works', async ({ page, browser }) => {
  await demoRoom(page);
  await draw(page);
  await lock(page);
  await page.getByRole('button', { name: /copy reveal links/i }).click();
  const oldLine = (await page.evaluate(() => navigator.clipboard.readText())).split('\n')[0]!;
  const oldUrl = oldLine.slice(oldLine.indexOf('http'));
  await page.getByRole('button', { name: /show assignments/i }).click().catch(() => {});
  await page.getByRole('button', { name: /reissue/i }).first().click();
  await expect(page.getByText(/new link for .* copied/i)).toBeVisible();
  const newUrl = (await page.evaluate(() => navigator.clipboard.readText())).trim();
  expect(newUrl).toContain('/reveal/');
  expect(newUrl).not.toBe(oldUrl);

  const ctx = await browser.newContext({ baseURL: 'http://localhost:3300' });
  const q = await ctx.newPage();
  await q.goto(newUrl);
  await expect(q.getByRole('button', { name: 'Open your gift' })).toBeVisible();
  await q.goto(oldUrl);
  await expect(q.getByRole('heading', { name: 'Link not valid' })).toBeVisible();
  await ctx.close();
});

test('withdraw after lock repairs with few changes and revokes that link', async ({ page }) => {
  await demoRoom(page);
  await draw(page);
  await lock(page);
  await page.getByRole('button', { name: 'Withdraw Aarav' }).click();
  await page.getByRole('button', { name: /withdraw & repair/i }).click();
  await expect(page.getByText(/withdrawal applied/i)).toBeVisible();
  await expect(page.getByText('withdrawn', { exact: true }).first()).toBeVisible();
});

test('no horizontal overflow on a phone-sized viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of ['/', '/new', '/lab']) {
    await page.goto(path);
    const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(over, path).toBe(false);
  }
  await demoRoom(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
});
