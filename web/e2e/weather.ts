/**
 * Rain on a local new server: Ada stands in it, sees the date and the night, looks at a dry house, goes into a cave, tries each choice in the
 * settings and comes back after a cut. Bo comes later, on a small screen. The server needs the small world for the weather of
 * `atrinik/content` (`python3 -m tools.world_conversion.weather_world`), where everybody begins on a meadow beside a house, and
 * these options, with which it begins to rain at once and there are thunderstorms after a minute:
 *
 *   -date=3-5-10,22:00 -weather=brynknot,100,0,0
 *
 *   ATRINIK_INVITE_FILE=path npm run e2e:weather -- [chromium|firefox|webkit] [directory for screenshots]
 */
import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Page, WebSocketRoute } from 'playwright-core';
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
atMost(300_000);
const ok = (what: string) => console.log(`ok - ${what}`);
/** The stairs into the cave, on the meadow, and the middle of the house beside it. Its roof lets nobody in. */
const [STAIRS, HOUSE] = [[27, 1653], [41, 1649]] as const;

declare global {
  interface Window { heard?: { context: AudioContext; meter: AnalyserNode }[] }
}
const browser = await BROWSERS[name as keyof typeof BROWSERS]();
const errors: string[] = [];
let link: WebSocketRoute | undefined;
const pages = new Map<string, Page>();
const shot = (who: string, what: string) => pages.get(who)!.screenshot({ path: `${out}/${name}-weather-${what}-${who}.png` });
const inWorld = (page: Page) => page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined && window.atrinik.app.stage.value === 'game' && !window.atrinik.app.lost.value && window.atrinik.app.play.value!.loading.value === '');

const state = (page: Page) => page.evaluate(() => {
  const { world } = window.atrinik.app.play.value as unknown as Play;
  const { spot } = world.walk;
  return {
    heard: world.heard(), today: world.today(), hour: world.time.hour, clouds: world.time.clouds ?? 0, at: [spot.x >> 10, spot.y >> 10] as const,
    shown: document.querySelector('#today')?.textContent ?? '',
    falls: window.atrinik.game.weatherCount,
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
/** How loud the page is, after a moment. */
const loudness = (page: Page) => page.evaluate(async () => {
  let most = 0;
  for (let i = 0; i < 10; i += 1) {
    for (const { context, meter } of window.heard ?? []) if (context.state === 'running') {
      const samples = new Float32Array(meter.fftSize);
      meter.getFloatTimeDomainData(samples);
      most = Math.max(most, Math.sqrt(samples.reduce((sum, one) => sum + one * one, 0) / samples.length));
    }
    await new Promise((done) => setTimeout(done, 60));
  }
  return most;
});
async function enter(who: string, viewport: { width: number; height: number }): Promise<Page> {
  const page = await (await browser.newContext({ viewport })).newPage();
  pages.set(who, page);
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (line) => { if (/no weather|no sounds/.test(line.text())) errors.push(line.text()); });
  await page.addInitScript(() => {
    // Without WebTransport, whose connections this could not cut.
    delete (window as { WebTransport?: unknown }).WebTransport;
    // Listens to what goes to the speakers.
    window.heard = [];
    const connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode | AudioParam, ...rest: number[]) => AudioNode;
    AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode | AudioParam, ...rest: number[]) {
      if (to === this.context.destination) {
        const context = this.context as AudioContext;
        const meter = context.createAnalyser();
        window.heard!.push({ context, meter });
        connect.call(this, meter);
      }
      return connect.call(this, to, ...rest);
    } as typeof connect;
  });
  await page.routeWebSocket(/\/v1\/play/, (route) => {
    local(route.url());
    route.connectToServer();
    if (who === 'Ada') link = route;
  });
  await page.goto(pageWith({ backend: 'webgl2', server }));
  await page.getByRole('button', { name: 'New test server' }).click();
  await page.getByRole('button', { name: 'New account' }).click();
  for (const [field, value] of Object.entries({ account: `${who} ${letters}`, password, again: password, invite: readFileSync(inviteFile!, 'utf8').trim() })) await secret(page, field, value);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Human', exact: true }).click();
  await page.getByRole('button', { name: 'Female', exact: true }).click();
  await page.getByLabel('Character name').fill(`${who} ${letters}`);
  await page.getByRole('button', { name: 'Create character' }).click();
  await page.getByRole('listitem').getByRole('button').first().click();
  await inWorld(page);
  return page;
}
async function reach(page: Page, x: number, y: number): Promise<void> {
  for (let tries = 0; tries < 100; tries += 1) {
    const { at } = await state(page);
    if (at[0] === x && at[1] === y) return;
    if (tries % 25 === 0) await page.evaluate(([x, y]) => {
      const { moving, world } = window.atrinik.app.play.value as unknown as Play;
      moving.click({ tile: [x, y, world.walk.spot.level] });
    }, [x, y] as const);
    await page.waitForTimeout(150);
  }
  throw new Error(`the way to ${x}, ${y} is too long: ${JSON.stringify(await state(page))}`);
}

try {
  const ada = await enter('Ada', { width: 1280, height: 720 });
  const night = await until(ada, 'the date', ({ shown }) => shown !== '');
  assert.match(night.shown, /^2[23]:\d0 · 10 Greenleaf$/);
  assert.ok(night.hour >= 22 && night.hour < 24);
  await until(ada, 'it rains', ({ heard, falls }) => (heard?.air.rain ?? 0) > 20 && falls > 0, 70);
  await ada.waitForTimeout(500);
  assert.ok(await loudness(ada) > 0.001, 'and one hears it');
  await shot('Ada', 'night');
  ok('it is night by the calendar, and begins to rain');

  const outside = await until(ada, 'it rains hard', ({ heard, clouds }) => heard!.air.rain > 60 && clouds === 1, 70);
  assert.equal(outside.heard!.isInside, false);
  assert.ok(await loudness(ada) > 0.01);
  assert.deepEqual(await ada.evaluate((tiles) => {
    const climes = (window.atrinik.app.play.value as unknown as Play).world.skies(performance.now())!;
    return tiles.map(([x, y]) => climes.isDry(0, x, y));
  }, [HOUSE, STAIRS] as const), [true, false]);
  await shot('Ada', 'storm');
  await reach(ada, ...STAIRS);
  await ada.keyboard.press('f');
  await until(ada, 'the cave', ({ heard, falls }) => heard === undefined && falls === 0);
  await ada.waitForTimeout(1500);
  assert.ok(await loudness(ada) < 0.001, 'it is quiet there');
  await shot('Ada', 'cave');
  // One comes out beside the stairs.
  await reach(ada, ...STAIRS);
  await ada.keyboard.press('f');
  await until(ada, 'the storm again', ({ heard, falls }) => (heard?.air.rain ?? 0) > 60 && falls > 0);
  ok('the house is dry, and the cave has no weather');

  const bo = await enter('Bo', { width: 390, height: 780 });
  const [first, second] = await Promise.all([state(ada), until(bo, 'Bo sees the same', ({ falls, shown }) => falls > 0 && shown !== '')]);
  assert.ok(Math.abs(first.heard!.air.rain - second.heard!.air.rain) <= 3 && first.heard!.air.direction === second.heard!.air.direction);
  assert.equal(first.shown.slice(3), second.shown.slice(3));
  await shot('Bo', 'later');
  ok('somebody who comes later has the same weather and date');

  await link!.close();
  await ada.waitForFunction(() => window.atrinik.app.lost.value !== undefined);
  await inWorld(ada);
  const after = await until(ada, 'the rain after a cut', ({ falls, heard }) => falls > 0 && (heard?.air.rain ?? 0) > 60);
  assert.equal(after.clouds, 1);
  ok('it goes on after a cut');

  await ada.getByRole('button', { name: 'Settings', exact: true }).click();
  const choice = ada.getByLabel('Rain, snow and fog');
  assert.equal(await choice.inputValue(), 'auto');
  await choice.selectOption('off');
  await until(ada, 'none of it', ({ falls }) => falls === 0);
  await choice.selectOption('calm');
  await until(ada, 'some of it', ({ falls }) => falls > 0);
  await shot('Ada', 'settings');
  await ada.getByLabel('Sounds of the weather').uncheck();
  await ada.waitForTimeout(500);
  assert.equal(await loudness(ada), 0);
  await ada.getByLabel('Sounds of the weather').check();
  await ada.waitForTimeout(1200);
  assert.ok(await loudness(ada) > 0.001);
  await ada.getByLabel('Effects of spells and fights').selectOption('still');
  await until(ada, 'nothing without motion', ({ falls }) => falls === 0);
  ok('each choice in the settings does what it says');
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
