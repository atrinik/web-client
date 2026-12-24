/**
 * Walks about on a local new server, set up as the README says: logs in, waits for
 * the town, walks with keys, the mouse and clicks, opens the windows there are, and
 * comes back after a cut.
 *
 *   ATRINIK_NAME=someone ATRINIK_PASSWORD_FILE=path npm run e2e:new -- [chromium|firefox|webkit] [directory for screenshots]
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { WebSocketRoute } from 'playwright-core';
import type { Play } from '../src/atrinik/play.ts';
import { atMost, BROWSERS, local, pageWith, screenshots } from './local.ts';

const [name = 'chromium', directory = 'e2e/screenshots'] = process.argv.slice(2);
assert.ok(name in BROWSERS, `one of ${Object.keys(BROWSERS).join(', ')}`);
const [account, file] = [process.env['ATRINIK_NAME'], process.env['ATRINIK_PASSWORD_FILE']];
assert.ok(account && file, 'ATRINIK_NAME names an account of the server, and ATRINIK_PASSWORD_FILE the file with its password');
const password = readFileSync(file, 'utf8').trim();
const server = process.env['ATRINIK_SERVER'] ?? 'ws://127.0.0.1:13327/v1/play';
local(server);
const out = screenshots(directory);
atMost(90_000);
const ok = (what: string) => console.log(`ok - ${what}`);

const browser = await BROWSERS[name as keyof typeof BROWSERS]();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(15_000);
const errors: string[] = [];
page.on('pageerror', (error) => errors.push(error.message));
/** What was fetched for the world, by kind, with the bytes that came over the wire. */
const fetched = { pieces: [0, 0], pictures: [0, 0], lists: [0, 0] };
const sizes: Promise<unknown>[] = [];
page.on('requestfinished', (request) => {
  const path = new URL(request.url()).pathname;
  const kind = path.includes('/v1/pieces/') ? 'pieces' : /\/art\/.*\.(webp|png)$/.test(path) ? 'pictures' : /\/art\/.*\.json$/.test(path) ? 'lists' : undefined;
  if (kind) sizes.push(request.sizes().then(({ responseBodySize }) => {
    fetched[kind][0]! += 1;
    fetched[kind][1]! += responseBodySize;
  }));
});
let link: WebSocketRoute | undefined;
let links = 0;
const sent: string[] = [];
await page.routeWebSocket(/\/v1\/play/, (route) => {
  local(route.url());
  const there = route.connectToServer();
  route.onMessage((message) => {
    sent.push(Buffer.from(message).toString('latin1'));
    there.send(message);
  });
  [link, links] = [route, links + 1];
});
const shot = (what: string) => page.screenshot({ path: `${out}/${name}-new-${what}.png` });
const inTown = () => page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined && window.atrinik.app.stage.value === 'game' && !window.atrinik.app.lost.value && window.atrinik.app.play.value!.loading.value === '');

try {
  await page.goto(pageWith({ backend: 'webgl2', server }));
  await page.getByRole('button', { name: 'New test server' }).click();
  assert.equal(await page.getByRole('button', { name: 'New account' }).count(), 0, 'accounts are not made here');
  const logIn = async (word: string) => {
    await page.fill('[name=account]', account);
    await page.fill('[name=password]', word);
    await page.getByRole('button', { name: 'Log in' }).click();
  };
  await logIn(`${password}x`);
  await page.getByText('The name or the password is wrong.').waitFor();
  ok('a wrong password is refused');

  const began = Date.now();
  await logIn(password);
  await inTown();
  const took = Date.now() - began;
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await Promise.all(sizes);
  const place = await page.evaluate(() => {
    const { player, levels, info } = window.atrinik.game.state!;
    return { name: window.atrinik.app.play.value!.place.value, plane: info.path, x: player.x, y: player.y, tiles: [...levels.values()].reduce((sum, { size }) => sum + size, 0) };
  });
  assert.ok(place.name !== '' && place.tiles > 500, `there is a town: ${JSON.stringify(place)}`);
  const amount = Object.entries(fetched).map(([kind, [count, bytes]]) => `${count} ${kind} with ${Math.round(bytes! / 1024)} KiB`).join(', ');
  ok(`${place.name} shows ${took} ms after the login, ${place.tiles} tiles from ${amount}`);
  await page.waitForTimeout(1500);
  await shot('town');

  // The world stands still: no tile changes when nobody moves.
  const same = await page.evaluate(async () => {
    const before = window.atrinik.game.state;
    await new Promise((done) => setTimeout(done, 1500));
    return before === window.atrinik.game.state;
  });
  assert.ok(same, 'nothing is told again');
  ok('the world is steady');

  // Walking: every step is foreseen, so the server never has to correct one.
  const walk = () => page.evaluate(() => {
    const { spot: { level, x, y }, steps, corrections, furthest } = (window.atrinik.app.play.value as unknown as Play).world.walk;
    return { level, x: x / 1024, y: y / 1024, steps, corrections, furthest };
  });
  const stands = async () => {
    for (let before = -1, now = 0; before !== now;) {
      before = now;
      await page.waitForTimeout(300);
      now = (await walk()).steps;
    }
    return walk();
  };
  const start = await walk();
  const far = (to: { x: number; y: number }, from: { x: number; y: number }) => Math.hypot(to.x - from.x, to.y - from.y);
  let went = 0;
  const frames: number[] = [];
  for (const keys of [['KeyD'], ['KeyA'], ['KeyW', 'KeyD'], ['KeyS', 'KeyA'], ['ArrowUp'], ['ArrowDown']]) {
    const from = await walk();
    for (const key of keys) await page.keyboard.down(key);
    frames.push(...await page.evaluate(async () => {
      const [took, end]: [number[], number] = [[], performance.now() + 1000];
      for (let last = performance.now(); last < end;) {
        const now = await new Promise<number>((done) => requestAnimationFrame(() => done(performance.now())));
        took.push(now - last);
        last = now;
      }
      return took;
    }));
    for (const key of keys) await page.keyboard.up(key);
    went = Math.max(went, far(await stands(), from));
  }
  assert.ok(went > 3, `one second leads ${went} tiles`);
  await shot('walked');
  // Holding the button walks towards the pointer, a click walks to a place.
  await page.mouse.move(900, 360);
  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.mouse.up();
  const held = await stands();
  await page.mouse.click(520, 300);
  const clicked = await stands();
  assert.ok(far(clicked, held) > 0.5 || held.level !== clicked.level, 'a click leads somewhere');
  // A key held while the window loses the focus does not go on.
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(200);
  await page.evaluate(() => dispatchEvent(new Event('blur')));
  const left = await stands();
  await page.keyboard.up('KeyS');
  assert.equal(left.corrections, 0, `${left.corrections} corrections, by ${left.furthest} tiles at most`);
  frames.sort((a, b) => a - b);
  ok(`${left.steps - start.steps} steps without a correction; frames take ${frames[frames.length >> 1]!.toFixed(0)} ms, and ${frames[Math.floor(frames.length * 0.95)]!.toFixed(0)} ms at the 95th percentile`);

  const windows = page.getByRole('navigation').getByRole('button');
  const offered = (await windows.allInnerTexts()).map((text) => text.trim()).filter((text) => text !== '');
  assert.deepEqual(offered, ['Map', 'Help', 'Settings']);
  assert.equal(await page.getByPlaceholder(/Say something/).count(), 0);
  for (const what of offered) {
    await windows.filter({ hasText: what }).click();
    await page.getByRole('dialog', { name: what }).or(page.getByRole('region', { name: what })).first().waitFor();
    await page.keyboard.press('Escape');
  }
  for (const key of ['i', 'k', 'p', '1', 'Enter', 'Escape', ' ']) await page.keyboard.press(key);
  ok('only the windows for what this server can do are there, and other keys do nothing');

  const before = sent.length;
  await link!.close();
  for (let tries = 0; links < 2; tries += 1) {
    assert.ok(tries < 40, 'the page connects again');
    await page.waitForTimeout(50);
  }
  await inTown();
  assert.ok(sent.length > before && !sent.slice(before).some((message) => message.includes(password)), 'the password is not sent again');
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(500);
  await page.keyboard.up('KeyD');
  const again = await stands();
  assert.ok(again.steps > 5 && again.corrections === 0, 'and walking goes on');
  await shot('back');
  ok('a cut connection comes back by itself, without the password');

  await page.getByRole('button', { name: 'Settings' }).click();
  assert.equal(await page.getByRole('button', { name: 'Change character' }).count(), 0);
  await page.getByRole('button', { name: 'Log out' }).click();
  await page.locator('[name=password]').waitFor();
  ok('logging out leads to the login');
  assert.deepEqual(errors, []);
} catch (error) {
  await shot('failed');
  throw error;
} finally {
  await browser.close();
}
