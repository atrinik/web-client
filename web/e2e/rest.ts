/**
 * Two people on a local new server sit down to rest: with the key and the button, and stand up by them, by walking and
 * by a hit. Each sees the sign above the other one, also after coming back. The server has to know resting.
 *
 *   ATRINIK_INVITE_FILE=path ATRINIK_RESTART=command npm run e2e:rest -- [chromium|firefox|webkit] [directory for screenshots]
 *
 * The command starts the server again with the same state, after putting all characters beside rats in the sewers.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import type { Page, WebSocketRoute } from 'playwright-core';
import type { Play } from '../src/atrinik/play.ts';
import { atMost, BROWSERS, local, pageWith, screenshots, secret } from './local.ts';

const [name = 'chromium', directory = 'e2e/screenshots'] = process.argv.slice(2);
assert.ok(name in BROWSERS, `one of ${Object.keys(BROWSERS).join(', ')}`);
const { ATRINIK_INVITE_FILE: inviteFile, ATRINIK_RESTART: restart } = process.env;
assert.ok(inviteFile && restart, 'ATRINIK_INVITE_FILE names a file with an invite code, and ATRINIK_RESTART a command');
const letters = Array.from({ length: 8 }, () => String.fromCharCode(97 + randomInt(26))).join('');
const password = randomBytes(12).toString('hex');
const server = process.env['ATRINIK_SERVER'] ?? 'ws://127.0.0.1:13327/v1/play';
local(server);
const out = screenshots(directory);
atMost(300_000);
const ok = (what: string) => console.log(`ok - ${what}`);

const browser = await BROWSERS[name as keyof typeof BROWSERS]();
const errors: string[] = [];
const PEOPLE = ['Ada', 'Bo'] as const;
type Who = (typeof PEOPLE)[number];
const links = new Map<Who, WebSocketRoute>();
const pages = new Map<Who, Page>();
/** The files of people who sit that each page has loaded. */
const sitting = new Map<Who, Set<string>>(PEOPLE.map((who) => [who, new Set()]));
const shot = (who: Who, what: string) => pages.get(who)!.screenshot({ path: `${out}/${name}-rest-${what}-${who}.png` });

const inWorld = (page: Page) => page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined && window.atrinik.app.stage.value === 'game' && !window.atrinik.app.lost.value && window.atrinik.app.play.value!.loading.value === '');
/** Whether the character sits, what its page draws above the heads, and what it says. */
const state = (page: Page) => page.evaluate(() => {
  const { combat, condition, lines, resting, world } = window.atrinik.app.play.value as unknown as Play;
  const { spot: { x, y } } = world.walk;
  return {
    sits: resting!.sits.value, at: [x, y] as const, health: condition!.health.now, fighting: combat!.fighting.value,
    // How high the name of Ada is, which comes down only with the pictures.
    head: [...window.atrinik.game!.scene!.labels()].find(({ text }) => text?.startsWith('Ada '))?.spot.height ?? NaN,
    // A sign has to be somewhere to be seen.
    signs: [...document.querySelectorAll('.signs .rests')].map((one) => (one.getBoundingClientRect().width === 0 ? 'nowhere' : one.classList.contains('settled') ? 'settled' : 'sitting down')),
    foes: [...world.beings()].filter((one) => one.canBeAttacked).map(({ at }) => Math.hypot(at.x - x, at.y - y) / 1024),
    said: lines.value.map(({ text }) => text),
  };
});
type State = Awaited<ReturnType<typeof state>>;
async function until(page: Page, what: string, holds: (now: State) => boolean, seconds = 10): Promise<State> {
  for (const end = Date.now() + seconds * 1000; ;) {
    const now = await state(page);
    if (holds(now)) return now;
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify({ ...now, said: now.said.slice(-4) })}`);
    await page.waitForTimeout(50);
  }
}
async function enter(page: Page): Promise<void> {
  await page.getByRole('listitem').getByRole('button').first().click();
  await inWorld(page);
}
const cut = async (who: Who) => {
  const page = pages.get(who)!;
  await links.get(who)!.close();
  await page.waitForFunction(() => window.atrinik.app.lost.value !== undefined);
  await inWorld(page);
};

try {
  await Promise.all(PEOPLE.map(async (who) => {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    pages.set(who, page);
    page.setDefaultTimeout(20_000);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('response', (response) => { if (response.ok() && /\/figures\/.*\.sit\b.*\.json$/.test(response.url())) sitting.get(who)!.add(response.url().split('/').at(-1)!); });
    // Without WebTransport, whose connections this could not cut.
    await page.addInitScript(() => { delete (window as { WebTransport?: unknown }).WebTransport; });
    await page.routeWebSocket(/\/v1\/play/, (route) => {
      local(route.url());
      route.connectToServer();
      links.set(who, route);
    });
    await page.goto(pageWith({ backend: 'webgl2', server }));
    await page.getByRole('button', { name: 'New test server' }).click();
    await page.getByRole('button', { name: 'New account' }).click();
    for (const [field, value] of Object.entries({ account: `${who} ${letters}`, password, again: password, invite: readFileSync(inviteFile, 'utf8').trim() })) await secret(page, field, value);
    await page.getByRole('button', { name: 'Create account' }).click();
    // Only humans and half-elves have pictures of sitting.
    await page.getByRole('button', { name: 'Human', exact: true }).click();
    await page.getByRole('button', { name: who === 'Ada' ? 'Female' : 'Male', exact: true }).click();
    await page.getByLabel('Character name').fill(`${who} ${letters}`);
    await page.getByRole('button', { name: 'Create character' }).click();
    await enter(page);
  }));
  const [ada, bo] = PEOPLE.map((who) => pages.get(who)!) as [Page, Page];
  // A few steps apart, or one would hide the other.
  await bo.keyboard.down('ArrowLeft');
  await bo.waitForTimeout(500);
  await bo.keyboard.up('ArrowLeft');

  assert.deepEqual(PEOPLE.map((who) => sitting.get(who)!.size), [0, 0], 'nothing is loaded before somebody sits');
  const high = await Promise.all([ada, bo].map(async (page) => (await state(page)).head));
  await ada.keyboard.press('z');
  await until(ada, 'Ada sits down', ({ sits, signs }) => sits && signs.join() === 'sitting down', 3);
  await until(bo, 'Bo sees it', ({ signs }) => signs.length === 1, 3);
  await shot('Bo', 'sitting-down');
  await Promise.all([ada, bo].map((page) => until(page, 'she sits', ({ signs }) => signs.join() === 'settled', 5)));
  await Promise.all([ada, bo].map((page, at) => until(page, 'she is drawn sitting', ({ head }) => high[at]! - head === 10)));
  assert.deepEqual(PEOPLE.map((who) => [...sitting.get(who)!].join()), ['woman.sit.json', 'woman.sit.json'], 'and then only what she needs');
  await Promise.all(PEOPLE.map((who) => shot(who, 'sits')));
  const stand = ada.getByRole('button', { name: 'Stand up', exact: true });
  await stand.waitFor();
  await ada.keyboard.press('z');
  await until(ada, 'Ada stands', ({ sits, signs }) => !sits && signs.length === 0, 2);
  await until(bo, 'for Bo, too', ({ signs }) => signs.length === 0, 2);
  await Promise.all([ada, bo].map((page, at) => until(page, 'she is drawn standing', ({ head }) => head === high[at], 2)));
  ok('the key sits down and stands up, and both see her and the sign');

  await ada.getByRole('button', { name: 'Rest', exact: true }).click();
  const { at } = await until(ada, 'the button sits down', ({ sits }) => sits, 3);
  await stand.click();
  await until(ada, 'and stands up', ({ sits }) => !sits, 2);
  await ada.keyboard.press('z');
  await until(ada, 'Ada sits again', ({ signs }) => signs.join() === 'settled', 5);
  await ada.keyboard.down('ArrowRight');
  // The page walks at once, without waiting for the server.
  await until(ada, 'she walks', (now) => now.at[0] !== at[0] || now.at[1] !== at[1], 1);
  await until(ada, 'and stands', ({ sits, signs }) => !sits && signs.length === 0, 2);
  // While the key is still held, and another one that is let go of.
  await ada.keyboard.down('ArrowUp');
  await ada.keyboard.press('z');
  await until(ada, 'sitting down ends the walk', ({ signs }) => signs.join() === 'settled', 5);
  await ada.keyboard.up('ArrowUp');
  await ada.waitForTimeout(300);
  await ada.keyboard.up('ArrowRight');
  await ada.waitForTimeout(500);
  assert.equal((await state(ada)).sits, true, 'she stays down');
  await ada.setViewportSize({ width: 390, height: 780 });
  await ada.waitForTimeout(500);
  const box = (await stand.boundingBox())!;
  assert.ok(box.x >= 0 && box.x + box.width <= 390, 'the button is on a narrow screen, too');
  await shot('Ada', 'narrow');
  await ada.setViewportSize({ width: 1280, height: 720 });
  ok('the button does the same, walking ends it at once, and sitting down ends walking');

  await cut('Bo');
  await until(bo, 'Bo comes back and sees who has long been sitting', ({ signs }) => signs.join() === 'settled');
  await cut('Ada');
  await until(ada, 'Ada still sits after a cut', ({ sits, signs }) => sits && signs.join() === 'settled');
  await ada.keyboard.press('z');
  await until(ada, 'and stands up as before', ({ sits }) => !sits, 3);
  ok('it goes on over a cut line, for the one who sits and for the one who looks on');

  await promisify(execFile)('bash', ['-c', restart]);
  await ada.getByRole('button', { name: 'Log out' }).click();
  await ada.fill('[name=account]', `Ada ${letters}`);
  await secret(ada, 'password', password);
  await ada.getByRole('button', { name: 'Log in' }).last().click();
  await enter(ada);
  await until(ada, 'a rat comes', ({ foes }) => foes.some((far) => far < 9), 90);
  const knocked = ({ said }: State) => said.some((text) => /A hit made you stand up/.test(text));
  // A hit may also come before she sits; then the next try counts.
  for (let tries = 0; tries < 20 && !knocked(await state(ada)); tries += 1) {
    await ada.keyboard.press('z');
    await until(ada, 'she sits or was hit', (now) => now.sits || knocked(now), 3).catch(() => {});
    await until(ada, 'a hit', (now) => !now.sits || knocked(now), 30);
  }
  const hit = await until(ada, 'the page says why she stands', knocked, 1);
  assert.deepEqual([hit.sits, hit.fighting], [false, false], 'she stands and does not strike back by herself');
  await ada.locator('.refused').waitFor();
  await shot('Ada', 'hit');
  ok('a hit makes one stand up, and the page says so');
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
