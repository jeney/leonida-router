import { expect, test, type Page } from '@playwright/test';
const ready = (p: Page) => expect(p.locator('#sum')).toContainText('things, about', { timeout: 60_000 });
const saved = (p: Page) => p.evaluate(() => JSON.parse(localStorage.getItem('leonida-router') ?? '{}'));
const count = async (p: Page) => { await ready(p); return +(await p.locator('#sum').textContent())!.match(/^(\d+)/)![1]; };
const go = async (p: Page, tab = 'Next stops') => { const errs: string[] = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text())); await p.goto('./'); await ready(p); if (tab) await p.getByRole('tab', { name: tab }).click(); return errs; };
const planned = async (p: Page) => { await p.waitForTimeout(400); await expect(p.locator('#sum')).not.toHaveText('Planning…', { timeout: 30_000 }); };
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
  await expect(page.locator('.where b')).not.toHaveText('anywhere'); const st = async () => Object.keys((await saved(page)).done ?? {}).length;
  const bar = (await page.locator('#toast').boundingBox())!, undo = (await page.locator('#toast button').boundingBox())!, stop = (await page.locator('.stop').first().boundingBox())!, w = page.viewportSize()!.width;
  expect(bar.y + bar.height).toBeLessThanOrEqual(stop.y); expect(undo.x + undo.width).toBeLessThanOrEqual(w); expect(undo.height).toBeGreaterThanOrEqual(40);
  expect(await st()).toBe(1); await page.locator('#toast button').click(); await planned(page); expect(await st()).toBe(0);
});
test('a new position changes the area, and survives a reload', async ({ page }) => {
  await go(page); await from(page, 'Key Lento'); const a = await names(page); const sum = await page.locator('#sum').textContent(); await page.reload(); await ready(page); await page.getByRole('tab', { name: 'Next stops' }).click(); await planned(page);
  await expect(page.locator('.where b')).toContainText('Key Lento'); expect(a.length).toBe(5); expect(await names(page)).toEqual(a); expect(await page.locator('#sum').textContent()).toBe(sum);
});
test('tapping the map sets the position', async ({ page }) => {
  await go(page); await page.locator('.where button').click(); await page.getByRole('button', { name: 'Tap the map' }).click(); await page.locator('#map').click({ position: { x: 210, y: 370 } }); const no = page.getByRole('button', { name: 'No boat' }); await no.or(page.locator('.where b', { hasText: 'the spot on the map' })).first().waitFor(); if (await no.isVisible()) await no.click(); await expect(page.locator('.where b')).toHaveText('the spot on the map'); await planned(page); await expect(page.locator('.stop')).toHaveCount(5);
});
test('skip removes a stop', async ({ page }) => { await go(page); await page.locator('.stop button', { hasText: 'Skip' }).first().click(); await planned(page); await expect(page.getByRole('button', { name: /Bring back \d+ skipped/ })).toBeVisible(); });
test('session and on my way', async ({ page }) => {
  await go(page); await from(page, 'Key Lento'); await page.locator('#mode').selectOption('session'); await planned(page); await expect(page.locator('#sum')).toContainText('about'); const m = (await page.locator('#sum').textContent())!.match(/about (\d+) min/); expect(+m![1]).toBeLessThanOrEqual(45);
  await page.locator('#mode').selectOption('onway'); await page.getByRole('button', { name: 'Choose where to' }).click(); await page.locator('#q').fill('Vice'); await page.locator('.hits button').first().click(); await planned(page); await expect(page.locator('#sum')).toContainText('add');
});
test('robberies are in by default, Bret is not, and can be added', async ({ page }) => {
  await go(page, 'Progress'); await expect(page.locator('#sw-stickups')).toBeChecked(); await expect(page.locator('#sw-bank_jobs')).toBeChecked(); await expect(page.locator('#sw-target_decks')).not.toBeChecked();
  await page.getByRole('tab', { name: 'Full plan' }).click(); const before = await count(page); await page.locator('#sw-add-target_decks').click(); await planned(page); expect(await count(page)).toBe(before + 15);
});
test('opens on the full plan, the same settings give the same route after a reload', async ({ page }) => {
  await go(page, ''); await expect(page.getByRole('tab', { name: 'Full plan' })).toHaveAttribute('aria-selected', 'true'); await expect(page.locator('#view')).toBeHidden();
  const keep = () => page.evaluate(() => JSON.parse(localStorage.getItem('leonida-router-plans')!)[0].order as string[]), a = await keep(), deep = await page.evaluate(() => fetch('data/plans/everything.json').then(r => r.json()).then(j => j.order)); expect(a).toEqual(deep);
  await page.reload(); await ready(page); expect(await keep()).toEqual(a); await page.locator('#grip').click(); await expect(page.locator('#view')).toBeVisible();
});
test('several kinds together, and car only', async ({ page }) => {
  await go(page); await page.locator('#chips button', { hasText: 'Cocaine flamingos' }).click(); await planned(page); expect(await count(page)).toBe(100); await page.locator('#chips button', { hasText: 'Card sets' }).click(); await planned(page); expect(await count(page)).toBeGreaterThan(400);
  await page.reload(); await ready(page); await page.getByRole('tab', { name: 'Full plan' }).click(); await expect(page.locator('#chips button', { hasText: 'Card sets' })).toHaveAttribute('aria-pressed', 'true'); expect(await count(page)).toBeGreaterThan(400);
  await page.locator('#chips button', { hasText: 'Everything' }).click(); await planned(page); await page.locator('#sw-car_only').click(); await planned(page); await expect(page.getByText('Some targets cannot be met')).toBeVisible();
});
test('details say why, for things in and outside the route', async ({ page }) => {
  await go(page); await page.locator('.stop button', { hasText: 'Details' }).first().click(); await expect(page.locator('#why')).toHaveText(/Needed for|Saves|Could be replaced/); await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('tab', { name: 'Full plan' }).click(); await expect(page.getByText('Trips off the road that are in the route')).toBeVisible({ timeout: 30_000 });
});
test('only what I can do now', async ({ page }) => {
  await go(page, 'Progress'); const a = await count(page); await page.locator('#sw-now_only').click(); await planned(page); expect(await count(page)).toBeLessThan(a); await expect(page.getByRole('heading', { name: 'Available later' })).toBeVisible(); await page.locator('#sw-now-payday').click(); await planned(page); await expect(page.locator('#sw-payday')).toBeChecked();
});
test('no boat here, and the time to get a boat', async ({ page }) => {
  await go(page, ''); const dock = page.locator('.dock.used').first(), name = (await dock.getAttribute('aria-label'))!.replace('Boat: ', ''); await dock.dispatchEvent('click'); await page.getByRole('button', { name: 'No boat here' }).click(); await planned(page);
  expect((await saved(page)).noboat).toEqual([name]); await page.getByRole('tab', { name: 'Settings' }).click(); await expect(page.getByText(`No boat: ${name}`)).toBeVisible(); await page.locator('#boat_s').fill('200'); await page.locator('#boat_s').blur(); await planned(page); expect((await saved(page)).boat_s).toBe(200);
});
test('on an island it asks for a boat', async ({ page }) => {
  await go(page, 'Full plan'); // open the parts until one has a stop that is reached by boat and lies on an island
  const boat = await page.evaluate(async () => { const p = await (await fetch('data/points.json')).json(), o = JSON.parse(localStorage.getItem('leonida-router-plans')!)[0].order as string[]; return o.map(i => p.tasks.find((t: { id: string }) => t.id === i)).filter(t => p.sites[t.s][5] === 'boat').map(t => t.n as string); });
  const ask = page.getByText('Do you have a boat there?'); let found = false;
  for (let i = 0, n = await page.locator('.part').count(); i < n && !found; i++) {
    await page.locator('.part').nth(i).click(); const all = page.getByRole('button', { name: /^Show all/ }); if (await all.count()) await all.click();
    for (const name of boat) { const row = page.locator('[id^=part-] + div .later', { hasText: name }); if ((await row.count()) !== 1) continue; await row.click(); await page.getByRole('button', { name: "I'm here" }).click(); found = await ask.isVisible(); break; }
    if (!found && !(await page.locator('.part[aria-expanded=true]').count())) { await planned(page); continue; } if (!found) await page.locator('.part').nth(i).click();
  }
  expect(found).toBe(true);
  const total = async () => { const m = (await page.locator('#sum').textContent())!.match(/(\d+) h (\d+)/)!; return +m[1] * 60 + +m[2]; };
  await page.getByRole('button', { name: 'Yes, I have a boat' }).click(); await planned(page); expect((await saved(page)).pos.boat).toBe(true); expect(await total()).toBeLessThan(1700);
});
test('a missing card can be placed by hand', async ({ page }) => {
  await go(page, 'Progress'); await page.locator('.cat button', { hasText: 'Card sets' }).click(); const b = page.getByRole('button', { name: /^Place a missing/ }), n = await b.count(); test.skip(!n, 'every card has a known spot');
  await b.first().click(); await page.locator('#mine').fill('My card'); await page.getByRole('button', { name: 'Tap the map' }).click(); await page.locator('#map').click({ position: { x: 210, y: 370 } }); await planned(page);
  expect((await saved(page)).mine[0].n).toBe('My card'); await page.reload(); await ready(page); expect((await saved(page)).mine.length).toBe(1);
});
test('progress saved by the earlier version of the page is kept', async ({ page }) => {
  await go(page, ''); const id = (await page.evaluate(() => JSON.parse(localStorage.getItem('leonida-router-plans')!)[0].order[3])) as string;
  await page.evaluate(i => { localStorage.clear(); localStorage.setItem('leonida-router', JSON.stringify({ v: 1, done: { [i]: 5 }, optional_trips: true, nearby_s: 90, order: [i], skip: [], sets: null, pos: { x: 437, y: 700.4, label: 'Key Lento' } })); }, id); await page.reload(); await ready(page);
  await page.getByRole('tab', { name: 'Next stops' }).click(); await expect(page.locator('.where b')).toContainText('Key Lento'); await page.locator('.stop button', { hasText: 'Skip' }).first().click(); expect(Object.keys((await saved(page)).done)).toEqual([id]);
});
test('full plan: parts, stops, map and text file @wide', async ({ page }, i) => {
  const errs = await go(page, 'Full plan'); await expect(page.locator('.part').nth(5)).toBeVisible(); await page.waitForTimeout(6000); await page.screenshot({ path: `test-results/plan-${i.project.name}.png` });
  const sum = (await page.locator('.part small').allTextContents()).reduce((q, x) => q + +x.match(/^(\d+)/)![1], 0); expect(sum).toBe(+(await page.locator('#sum').textContent())!.match(/^(\d+)/)![1]);
  await page.locator('.part').nth(1).click(); await expect(page.locator('.later b').first()).toHaveText('1'); await expect(page.locator('.later').first()).toBeVisible(); await page.waitForTimeout(1500); await page.screenshot({ path: `test-results/part-${i.project.name}.png` });
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save the list as text' }).click()]); expect(d.suggestedFilename()).toBe('leonida-full-plan.txt'); await d.saveAs(`test-results/plan-${i.project.name}.txt`); expect(errs).toEqual([]);
});
test('works offline after the first load', async ({ page, context }) => {
  await go(page); await page.evaluate(() => navigator.serviceWorker.ready); await page.waitForTimeout(1500); await page.reload(); await ready(page); await context.setOffline(true); await page.reload(); await ready(page);
});
test('one kind only, then an access correction', async ({ page }) => {
  await go(page); await page.getByRole('button', { name: 'More kinds' }).click(); await page.locator('#chips button', { hasText: 'Basketball hoops' }).click(); await planned(page); await expect(page.locator('#sum')).toContainText('90 things');
  const n = (await names(page))[0]; await page.locator('.stop button', { hasText: 'Details' }).first().click(); await page.locator('#access').selectOption('dive'); await planned(page); await expect(page.locator('#sum')).toContainText('90 things'); expect(n).toBeTruthy();
  expect(await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('leonida-router')!).access))).toEqual(['dive']);
});
// Needs `leonida serve --origin http://localhost:4173` running; set SOLVER_TOKEN to run it.
test('offers the deep route from the local solver', async ({ page }) => {
  test.skip(!process.env.SOLVER_TOKEN); await go(page); await page.getByRole('tab', { name: 'Settings' }).click();
  await page.locator('#url').fill('http://127.0.0.1:8377'); await page.locator('#tok').fill(process.env.SOLVER_TOKEN!); await page.getByRole('button', { name: 'Save and test' }).click(); await expect(page.locator('#toast')).toContainText('The solver answers');
  await page.getByRole('tab', { name: 'Next stops' }).click(); await expect(page.getByText(/Deep solver: nothing faster found|deep solver found a route/)).toBeVisible({ timeout: 70_000 });
});
