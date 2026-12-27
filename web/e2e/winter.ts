/**
 * Winter on a local new server: Ada and Bo stand in deep snow and fog. The page says why they walk slower, and is never pulled back; on
 * the meadow behind, which has no weather, they are fast again. Bo goes off into the fog, and nothing of Bo is left on Ada's page. Ada gets cold, and warm at a fire.
 * The server needs `internal/world/testdata/winter.twpack` of `atrinik/server` and these options:
 *
 *   -start=overworld,0,200,1640 -date=3-12-28,13:00 -weather=mountains,0,80,90,90
 *
 *   ATRINIK_INVITE_FILE=path npm run e2e:winter -- [chromium|firefox|webkit] [directory for screenshots]
 */
import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Page } from 'playwright-core';
import type { Play } from '../src/atrinik/play.ts';
import { atMost, BROWSERS, local, pageWith, screenshots, secret } from './local.ts';

const [name = 'chromium', directory = 'e2e/screenshots'] = process.argv.slice(2);
assert.ok(name in BROWSERS, `one of ${Object.keys(BROWSERS).join(', ')}`);
const { ATRINIK_INVITE_FILE: inviteFile } = process.env;
assert.ok(inviteFile, 'ATRINIK_INVITE_FILE names a file with an invite code');
const letters = Array.from({ length: 8 }, () => String.fromCharCode(97 + randomInt(26))).join('');
const password = randomBytes(12).toString('hex');
const server = process.env['ATRINIK_SERVER'] ?? 'ws://127.0.0.1:13327/v1/play';
local(server);
const out = screenshots(directory);
atMost(240_000);
const ok = (what: string) => console.log(`ok - ${what}`);
const browser = await BROWSERS[name as keyof typeof BROWSERS]();
const errors: string[] = [];
const pages = new Map<string, Page>();
const shot = (who: string, what: string) => pages.get(who)!.screenshot({ path: `${out}/${name}-winter-${what}-${who}.png` });

const state = (page: Page) => page.evaluate(() => {
  const { world, effects, lines } = window.atrinik.app.play.value as unknown as Play;
  const { spot, speed, corrections } = world.walk;
  const now = performance.now();
  return {
    at: [spot.x >> 10, spot.y >> 10] as const, speed, corrections, strain: world.strain, sight: world.sight(now),
    others: world.others(now).map(({ label }) => label), signs: Object.fromEntries((effects?.now.value ?? []).map((one) => [one.key, { amount: one.amount, text: one.text }])),
    shown: [...document.querySelectorAll('.effects .slot')].map((one) => one.textContent), lines: lines.value.map(({ text }) => text),
    veil: !(document.querySelector('.mist') as HTMLElement).hidden,
  };
});
type State = Awaited<ReturnType<typeof state>>;
async function until(page: Page, what: string, holds: (now: State) => boolean, seconds = 10): Promise<State> {
  for (const end = Date.now() + seconds * 1000; ;) {
    const now = await state(page);
    if (holds(now)) return now;
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(now)}`);
    await page.waitForTimeout(100);
  }
}
async function enter(who: string, viewport: { width: number; height: number }): Promise<Page> {
  const page = await (await browser.newContext({ viewport })).newPage();
  pages.set(who, page);
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(pageWith({ backend: 'webgl2', server }));
  await page.getByRole('button', { name: 'New test server' }).click();
  await page.getByRole('button', { name: 'New account' }).click();
  for (const [field, value] of Object.entries({ account: `${who} ${letters}`, password, again: password, invite: readFileSync(inviteFile!, 'utf8').trim() })) await secret(page, field, value);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Human', exact: true }).click();
  // This small world knows only one kind of them.
  await page.getByRole('button', { name: 'Female', exact: true }).click({ timeout: 2000 }).catch(() => {});
  await page.getByLabel('Character name').fill(`${who} ${letters}`);
  await page.getByRole('button', { name: 'Create character' }).click();
  await page.getByRole('listitem').getByRole('button').first().click();
  await page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined && window.atrinik.app.stage.value === 'game' && window.atrinik.app.play.value!.loading.value === '');
  return page;
}
async function reach(page: Page, x: number, y: number): Promise<State> {
  for (let tries = 0; tries < 130; tries += 1) {
    const now = await state(page);
    if (now.at[0] === x && now.at[1] === y) return now;
    if (tries % 40 === 0) await page.evaluate(([x, y]) => { (window.atrinik.app.play.value as unknown as Play).moving.click({ tile: [x, y, 0] }); }, [x, y] as const);
    await page.waitForTimeout(150);
  }
  throw new Error(`the way to ${x}, ${y} is too long: ${JSON.stringify(await state(page))}`);
}

try {
  const ada = await enter('Ada', { width: 1280, height: 720 });
  const first = await until(ada, 'deep snow', ({ signs, shown, veil, sight }) => 'snow' in signs && shown.length > 0 && veil && sight?.tiles === 11, 90);
  assert.deepEqual([first.strain, first.sight?.tiles], [{ isOutside: true, isHarsh: true, snow: 25, sight: 11 }, 11]);
  assert.equal(first.signs['snow']!.amount, '−25%');
  assert.ok(first.lines.some((line) => /snow is deep/.test(line)) && first.lines.some((line) => /closes in/.test(line)), JSON.stringify(first.lines));
  ok('the page says why one is slow, and how far one sees');

  const name = `Bo ${letters}`;
  const bo = await enter('Bo', { width: 390, height: 780 });
  await until(ada, 'Bo beside Ada', ({ others }) => others.includes(name));
  await shot('Ada', 'near');
  await reach(bo, 216, 1637);
  const alone = await until(ada, 'Bo gone', ({ others }) => others.length === 0);
  assert.deepEqual(alone.others, []);
  assert.equal(await ada.getByText(name).count(), 0, 'no name is left either');
  await until(bo, 'nor Ada for Bo', ({ others }) => others.length === 0);
  await shot('Ada', 'alone');
  await shot('Bo', 'fog');
  await reach(bo, 203, 1639);
  await until(ada, 'Bo again', ({ others }) => others.includes(name));
  ok('nothing is left of somebody who goes off into the fog, and they come back');

  const slow = await reach(ada, 216, 1637);
  // The new speed counts from a step on that is still to come, so it takes some more of them.
  await reach(ada, 228, 1637);
  await until(ada, 'the snow has gone', ({ signs }) => !('snow' in signs));
  await ada.waitForTimeout(500);
  await reach(ada, 233, 1640);
  const fast = await until(ada, 'no snow and no fog there', ({ signs, strain, speed }) => !('snow' in signs) && strain.sight === 18 && speed > slow.speed);
  assert.ok(Math.abs(slow.speed / fast.speed - 0.75) < 0.01, `${slow.speed} of ${fast.speed}`);
  await reach(ada, 210, 1640);
  const done = await until(ada, 'slow again', ({ speed }) => Math.abs(speed - slow.speed) < 0.001);
  assert.deepEqual([done.corrections, (await state(bo)).corrections], [0, 0], 'nobody was ever pulled back');
  ok('walking ahead goes by the slower speed');

  await until(ada, 'the cold', ({ signs }) => Number(signs['cold']?.amount) >= 3, 40);
  assert.match((await state(ada)).signs['cold']!.text, /getting colder.*fire/);
  await shot('Ada', 'cold');
  await reach(ada, 205, 1641);
  await until(ada, 'warmer at the fire', ({ signs }) => !('cold' in signs) || /warmer/.test(signs['cold']!.text), 20);
  ok('it is cold in the snow, and warm at the fire');
  assert.deepEqual(errors, []);
} catch (error) {
  for (const [who, page] of pages) {
    // Not at the login, which shows the invite code.
    if (await page.evaluate(() => window.atrinik.app.stage.value === 'game').catch(() => false)) await shot(who, 'failed').catch(() => {});
    console.error(who, JSON.stringify(await state(page).catch(String)));
  }
  throw error;
} finally {
  await browser.close();
}
