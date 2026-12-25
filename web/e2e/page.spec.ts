import { expect, test, type Page } from '@playwright/test';
const go = async (p: Page) => { const errs: string[] = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text())); await p.goto('./'); await expect(p.locator('.stop')).toHaveCount(5, { timeout: 60_000 }); return errs; };
const planned = async (p: Page) => { await p.waitForTimeout(400); await expect(p.getByText('Planning…')).toHaveCount(0, { timeout: 30_000 }); };
const from = async (p: Page, place: string) => { await p.locator('.where button').click(); await p.locator('#q').fill(place); await p.locator('.hits button').first().click(); await planned(p); };
const names = (p: Page) => p.locator('.stop h3').allTextContents();

test('shows a route without errors and without the solver @wide', async ({ page }, i) => {
  const outside: string[] = []; page.on('request', r => { const u = new URL(r.url()); if (![new URL(page.url() === 'about:blank' ? r.url() : page.url()).hostname].includes(u.hostname) && u.protocol.startsWith('http')) outside.push(r.url()); });
  const errs = await go(page); await page.waitForTimeout(1500); await page.screenshot({ path: `test-results/route-${i.project.name}.png` });
  await page.getByRole('tab', { name: 'Progress' }).click(); await page.screenshot({ path: `test-results/progress-${i.project.name}.png` });
  await page.getByRole('tab', { name: 'Settings' }).click(); await page.screenshot({ path: `test-results/settings-${i.project.name}.png` });
  expect(errs).toEqual([]); expect(outside).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.getElementById('view')!.scrollWidth <= document.getElementById('view')!.clientWidth)).toBe(true);
});
test('done replans from there, undo brings it back', async ({ page }) => {
  await go(page); await page.locator('.stop button', { hasText: 'Done' }).first().click(); await planned(page);
  await expect(page.locator('.where b')).not.toHaveText('anywhere'); const st = () => page.evaluate(() => Object.keys(JSON.parse(Object.values(localStorage)[0] as string).done ?? {}).length);
  expect(await st()).toBe(1); await page.locator('#toast button').click(); await planned(page); expect(await st()).toBe(0);
});
test('a new position changes the area, and survives a reload', async ({ page }) => {
  await go(page); await from(page, 'Key Lento'); const a = await names(page); await page.reload(); await expect(page.locator('.stop')).toHaveCount(5, { timeout: 60_000 }); await planned(page);
  await expect(page.locator('.where b')).toContainText('Key Lento'); expect(a.length).toBe(5);
});
test('tapping the map sets the position', async ({ page }) => {
  await go(page); await page.locator('.where button').click(); await page.getByRole('button', { name: 'Tap the map' }).click(); await page.locator('#map').click({ position: { x: 190, y: 150 } }); await expect(page.locator('.where b')).toHaveText('the spot on the map'); await planned(page); await expect(page.locator('.stop')).toHaveCount(5);
});
test('skip removes a stop', async ({ page }) => { await go(page); await page.locator('.stop button', { hasText: 'Skip' }).first().click(); await planned(page); await expect(page.getByRole('button', { name: /Bring back \d+ skipped/ })).toBeVisible(); });
test('session and on my way', async ({ page }) => {
  await go(page); await from(page, 'Key Lento'); await page.locator('#mode').selectOption('session'); await planned(page); await expect(page.locator('.sum')).toContainText('about'); const m = (await page.locator('.sum').textContent())!.match(/about (\d+) min/); expect(+m![1]).toBeLessThanOrEqual(45);
  await page.locator('#mode').selectOption('onway'); await page.getByRole('button', { name: 'Choose where to' }).click(); await page.locator('#q').fill('Vice'); await page.locator('.hits button').first().click(); await planned(page); await expect(page.locator('.sum')).toContainText('add');
});
test('robberies are in by default, Bret is not, and can be added', async ({ page }) => {
  await go(page); await page.getByRole('tab', { name: 'Progress' }).click(); await expect(page.locator('#sw-stickups')).toBeChecked(); await expect(page.locator('#sw-bank_jobs')).toBeChecked(); await expect(page.locator('#sw-target_decks')).not.toBeChecked();
  await page.getByRole('tab', { name: 'Full plan' }).click(); const n = async () => +(await page.locator('.sum').textContent())!.match(/^(\d+)/)![1]; const before = await n(); await page.locator('#sw-add-target_decks').click(); await expect.poll(n, { timeout: 30_000 }).toBe(before + 15);
});
test('full plan: parts, stops, map and text file @wide', async ({ page }, i) => {
  const errs = await go(page); await page.getByRole('tab', { name: 'Full plan' }).click(); await expect(page.locator('.part').nth(5)).toBeVisible(); await page.waitForTimeout(6000); await page.screenshot({ path: `test-results/plan-${i.project.name}.png` });
  const sum = (await page.locator('.part small').allTextContents()).reduce((q, x) => q + +x.match(/^(\d+)/)![1], 0); expect(sum).toBe(+(await page.locator('.sum').textContent())!.match(/^(\d+)/)![1]);
  await page.locator('.part').nth(1).click(); await expect(page.locator('.later b').first()).toHaveText('1'); await expect(page.locator('.later').first()).toBeVisible(); await page.waitForTimeout(1500); await page.screenshot({ path: `test-results/part-${i.project.name}.png` });
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save the list as text' }).click()]); expect(d.suggestedFilename()).toBe('leonida-full-plan.txt'); await d.saveAs(`test-results/plan-${i.project.name}.txt`); expect(errs).toEqual([]);
});
test('works offline after the first load', async ({ page, context }) => {
  await go(page); await page.evaluate(() => navigator.serviceWorker.ready); await page.waitForTimeout(1500); await page.reload(); await expect(page.locator('.stop')).toHaveCount(5, { timeout: 60_000 }); await context.setOffline(true); await page.reload(); await expect(page.locator('.stop')).toHaveCount(5, { timeout: 60_000 });
});
test('one kind only, then an access correction', async ({ page }) => {
  await go(page); await page.locator('#mode').selectOption('full:hoops'); await planned(page); await expect(page.locator('.sum')).toContainText('90 things');
  const n = (await names(page))[0]; await page.locator('.stop button', { hasText: 'Details' }).first().click(); await page.locator('#access').selectOption('dive'); await planned(page); await expect(page.locator('.sum')).toContainText('90 things'); expect(n).toBeTruthy();
  expect(await page.evaluate(() => Object.values(JSON.parse(Object.values(localStorage)[0] as string).access))).toEqual(['dive']);
});
// Needs `leonida serve --origin http://localhost:4173` running; set SOLVER_TOKEN to run it.
test('offers the deep route from the local solver', async ({ page }) => {
  test.skip(!process.env.SOLVER_TOKEN); await go(page); await page.getByRole('tab', { name: 'Settings' }).click();
  await page.locator('#url').fill('http://127.0.0.1:8377'); await page.locator('#tok').fill(process.env.SOLVER_TOKEN!); await page.getByRole('button', { name: 'Save and test' }).click(); await expect(page.locator('#toast')).toContainText('The solver answers');
  await page.getByRole('tab', { name: 'Route' }).click(); await expect(page.getByText(/Deep solver: nothing faster found|deep solver found a route/)).toBeVisible({ timeout: 70_000 });
});
