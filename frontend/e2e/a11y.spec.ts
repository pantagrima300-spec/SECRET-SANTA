import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** WCAG 2.0/2.1 A + AA rules via axe-core. Automated checks find only part of the problems. */
async function audit(page: Page, label: string) {
  const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const summary = res.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} node(s), e.g. ${v.nodes[0]?.target.join(' ')}`);
  expect(summary, `${label}\n${summary.join('\n')}`).toEqual([]);
}
const demoRoom = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', { name: /try a demo room/i }).click();
  await page.waitForURL(/\/room\//);
  await expect(page.locator('li span.font-bold').getByText('Aarav', { exact: true })).toBeVisible();
};

for (const theme of ['midnight', 'candy'] as const) {
  test(`room page, modal and reveal pass axe (${theme} theme)`, async ({ page, browser }) => {
    await page.addInitScript((t) => localStorage.setItem('sss:theme', t), theme);
    await demoRoom(page);
    await page.waitForTimeout(800); // let entrance animations settle so contrast is measured on final colours
    await audit(page, `room draft ${theme}`);

    await page.getByRole('button', { name: 'Bulk add' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.waitForTimeout(500);
    await audit(page, `bulk modal ${theme}`);
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.getByRole('button', { name: /run constraint draw/i }).click();
    await expect(page.getByText(/draw complete/i)).toBeVisible();
    await page.getByRole('button', { name: /lock assignments/i }).click();
    await expect(page.getByText(/private reveal links are ready/i)).toBeVisible();
    await page.waitForTimeout(800);
    await audit(page, `room locked ${theme}`);

    await page.getByRole('button', { name: /copy reveal links/i }).click();
    const url = (await page.evaluate(() => navigator.clipboard.readText())).split('\n')[0]!.split(': ').pop()!;
    const ctx = await browser.newContext({ baseURL: 'http://localhost:3300' });
    await ctx.addInitScript((t) => localStorage.setItem('sss:theme', t), theme);
    const p2 = await ctx.newPage();
    await p2.goto(url);
    await p2.waitForTimeout(800);
    await audit(p2, `reveal closed ${theme}`);
    await p2.getByRole('button', { name: 'Open your gift' }).click({ force: true });
    await expect(p2.getByTestId('recipient-name')).toBeVisible();
    await p2.waitForTimeout(1500);
    await audit(p2, `reveal opened ${theme}`);
    await ctx.close();
  });
}
