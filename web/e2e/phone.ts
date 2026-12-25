/**
 * Plays with the fingers, upright and with the phone on its side, in one browser: taps, holds to walk, pinches,
 * reads and writes messages, opens the windows, and hears music. Needs the same local server, gateway and page as `world.ts`.
 *
 *   npm run e2e:phone -- chromium|firefox|webkit [directory for screenshots]
 */
import assert from 'node:assert/strict';
import type { Play as ClassicPlay } from '../src/classic/play/play.ts';
import { atMost, begin, BROWSERS, command, go, local, screenshots, where } from './local.ts';

const name = (process.argv[2] ?? 'chromium') as keyof typeof BROWSERS;
assert.ok(Object.hasOwn(BROWSERS, name), `no such browser: ${name}`);
const out = screenshots(process.argv[3] ?? 'e2e/screenshots');
atMost(90_000, name);

const letters = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => String.fromCharCode(97 + (byte % 26))).join('');
const password = crypto.randomUUID().slice(0, 18);
const browser = await BROWSERS[name]();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, ...(name !== 'firefox' && { isMobile: true }) });
const page = await context.newPage();
page.setDefaultTimeout(12_000);
const errors: string[] = [];
page.on('pageerror', (error) => errors.push(error.message));
await page.routeWebSocket(/\/v1\/connect/, (route) => { local(route.url()); route.connectToServer(); });
const started = performance.now();
const ok = (what: string) => console.log(`${name.padEnd(8)} ok ${((performance.now() - started) / 1000).toFixed(1).padStart(5)} s  ${what}`);
const shot = (what: string) => page.screenshot({ path: `${out}/${name}-phone-${what}.png`, scale: 'css' });

type Point = readonly [number, number];
const chrome = name === 'chromium' ? await context.newCDPSession(page) : undefined;
/** Puts fingers down, moves them or lifts them all. Only Chromium lets a test touch the screen; the others are sent the events. */
async function touch(what: 'down' | 'move' | 'up', points: readonly Point[] = []): Promise<void> {
  if (chrome) return void (await chrome.send('Input.dispatchTouchEvent', {
    type: ({ down: 'touchStart', move: 'touchMove', up: 'touchEnd' } as const)[what], touchPoints: points.map(([x, y], id) => ({ x, y, id })),
  }));
  await page.evaluate(([type, at]) => {
    const each = type === 'pointerup' ? [[0, 0], [0, 0]] : at;
    each.forEach(([x, y], id) => document.querySelector('.surface')!.dispatchEvent(new PointerEvent(type, {
      pointerId: 100 + id, pointerType: 'touch', clientX: x!, clientY: y!, bubbles: true, cancelable: true, isPrimary: id === 0,
    })));
  }, [`pointer${what}`, points] as const);
}
const menu = (which: string) => page.getByRole('navigation').getByRole('button', { name: which, exact: true });
const player = async () => { const { x, y } = await where(page); return [x, y] as const; };
/** Which of the buttons lie outside the screen or under something. */
const covered = (which = '.actions button, .quick button, .menu button') => page.evaluate((selector) => [...document.querySelectorAll<HTMLElement>(selector)].filter((button) => {
  const { left, top, width, height } = button.getBoundingClientRect();
  const under = document.elementFromPoint(left + width / 2, top + height / 2);
  return left < 0 || top < 0 || left + width > innerWidth || top + height > innerHeight || !under || !button.contains(under);
}).map((button) => button.textContent || button.ariaLabel), which);

try {
  await begin(page, `p2e${letters}`, password, `P${letters}`);
  await command(page, '/tgm');
  await go(page, 'world_1_68', 9, 12);
  await shot('upright');
  assert.deepEqual(await covered(), []);
  ok('a phone enters the world, with every button in reach');

  const [x, y] = await player();
  await touch('down', [[300, 422]]);
  await page.waitForFunction((from) => window.atrinik.game.state!.position[0] > from + 1, x);
  await touch('move', [[195, 600]]);
  const turned = await player();
  await page.waitForFunction((from) => window.atrinik.game.state!.position[1] > from + 1, turned[1]);
  await touch('up');
  await page.waitForTimeout(600);
  const stopped = await player();
  await page.waitForTimeout(700);
  assert.deepEqual(await player(), stopped, 'still walking after the finger was lifted');
  assert.notDeepEqual(stopped, [x, y]);
  ok('a finger held walks, turns as it slides, and stops when lifted');

  await touch('down', [[260, 470]]);
  await touch('up');
  await page.waitForFunction(([a, b]) => { const [c, d] = window.atrinik.game.state!.position; return c !== a || d !== b; }, stopped);
  ok('a tap walks to a place');

  const zoom = await page.evaluate(() => window.atrinik.game.zoom);
  await page.waitForTimeout(1500);
  const before = await player();
  await touch('down', [[150, 420], [250, 420]]);
  await touch('move', [[165, 420], [235, 420]]);
  await touch('up');
  await page.waitForFunction((was) => window.atrinik.game.zoom === was - 1, zoom);
  await page.waitForTimeout(500);
  assert.deepEqual(await player(), before, 'two fingers made the player walk');
  ok('two fingers change the size of the world');

  const fresh = page.getByRole('log', { name: 'New messages' });
  await menu('Chat').tap();
  const line = page.getByLabel('Say something');
  await line.fill(`good day from ${letters}`);
  await line.press('Enter');
  await page.getByRole('region', { name: 'Messages' }).getByText(`good day from ${letters}`).waitFor();
  await shot('chat');
  await menu('Chat').tap();
  await line.waitFor({ state: 'hidden' });
  await fresh.getByText(`good day from ${letters}`).tap();
  await line.waitFor();
  await page.getByRole('button', { name: 'Close Messages' }).tap();
  await fresh.getByText(`good day from ${letters}`).waitFor({ state: 'detached' });
  ok('new messages show for a while, and a tap opens them all');

  for (const which of ['Inventory', 'Skills', 'Map']) {
    await menu(which).tap();
    await page.locator('.window:visible').first().waitFor();
    await menu(which).tap();
  }
  for (const which of ['Character', 'Party', 'Quests', 'Help', 'Settings']) {
    await menu('More').tap();
    await menu(which).tap();
    await page.locator('.window:visible').first().waitFor();
    await page.getByRole('button', { name: /^Close / }).last().tap();
    await page.locator('.window:visible').first().waitFor({ state: 'detached' });
  }
  ok('every window opens from the menu and closes');

  // As after a reload: the browser lets nothing be heard before the next tap.
  await page.evaluate(() => {
    const { play } = HTMLMediaElement.prototype;
    HTMLMediaElement.prototype.play = function () {
      HTMLMediaElement.prototype.play = play;
      return Promise.reject(new DOMException('not yet', 'NotAllowedError'));
    };
  });
  await menu('More').tap();
  await menu('Settings').tap();
  await page.getByRole('checkbox', { name: 'Music' }).tap();
  await page.getByText('The music begins when you next press or tap something.').tap();
  await page.getByText(/^Town folk\. .*CC/).waitFor();
  await shot('music');
  await page.getByRole('checkbox', { name: 'Music' }).tap();
  await page.locator('.news summary').tap();
  await page.locator('.news h3').first().waitFor();
  assert.ok(await page.locator('.news li').count() > 0, 'nothing is new');
  await page.getByRole('button', { name: 'Close Settings' }).tap();
  ok('music that has to wait begins with the next tap');

  // A name in a message is written to at once: the messages open with the line in focus.
  await page.evaluate(() => { const play = window.atrinik.app.play.value!; play.message({ kind: 3, color: 'ffffff', text: '[a=#charname]Somebody[/a] waves.' }); });
  await fresh.getByRole('button', { name: 'Somebody' }).tap();
  await page.waitForFunction(() => document.activeElement?.ariaLabel === 'Say something' && (document.activeElement as HTMLInputElement).value === '/tell Somebody ');
  await page.getByRole('button', { name: 'Close Messages' }).tap();
  ok('a tap on a name writes to the player');

  // With a target there are more buttons; and any has to work while another finger walks.
  await page.evaluate(() => (window.atrinik.app.play.value!.combat.target.value = { id: 1, name: 'Somebody', about: '', color: 'ffff00', kind: 'neutral' }));
  await page.getByRole('button', { name: 'Attack', exact: true }).waitFor();
  await shot('target');
  assert.deepEqual(await covered(), [], 'with a target');
  const next = page.getByRole('button', { name: 'Next row' });
  const { x: left, y: top, width: wide, height: high } = (await next.boundingBox())!;
  const on = [left + wide / 2, top + high / 2] as const;
  await touch('down', [[300, 422]]);
  await page.waitForTimeout(400);
  if (chrome) {
    await touch('down', [[300, 422], on]);
    await chrome.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: on[0], y: on[1], id: 1 }] });
  } else {
    await next.evaluate((button, [x, y]) => {
      for (const type of ['pointerdown', 'pointerup']) button.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, isPrimary: false }));
    }, on);
  }
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.atrinik.app.play.value!.items.row.value), 1, 'pressed once');
  await touch('up');
  ok('a second finger presses a button while the first one walks');

  for (const [width, height] of [[844, 390], [667, 375], [568, 320], [320, 568], [932, 430]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    await shot(`${width}x${height}`);
    assert.deepEqual(await covered(), [], `${width} x ${height}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { document.documentElement.dataset['text'] = 'large'; });
  await page.waitForTimeout(400);
  assert.deepEqual(await covered(), [], 'large text');
  await shot('large');
  await page.evaluate(() => { document.documentElement.dataset['text'] = 'medium'; });
  ok('every button stays in reach on its side, on small screens and with large text');

  // The keyboard of a tablet takes so much of the height that the page is laid out for a phone.
  await page.setViewportSize({ width: 900, height: 700 });
  await line.fill('half a sentence');
  for (let times = 0; times < 5; times++) {
    await page.setViewportSize({ width: 900, height: 380 });
    await page.waitForTimeout(150);
    assert.ok(await line.isVisible() && await line.evaluate((one) => one === document.activeElement), 'the keyboard closed what is typed in');
    await page.setViewportSize({ width: 900, height: 700 });
    await page.waitForTimeout(150);
  }
  await line.fill('');
  await page.setViewportSize({ width: 390, height: 844 });
  if (!(await line.isVisible())) await menu('Chat').tap();
  await line.fill('/help');
  await line.press('Enter');
  await page.locator('.windows .window:visible').first().waitFor();
  assert.deepEqual(await covered('.windows .window .close'), [], 'a page came up behind the messages');
  await page.locator('.windows .close').first().tap();
  for (const which of ['Map', 'Chat']) {
    await menu(which).tap();
    await page.evaluate(() => (window.atrinik.app.lost.value = { reason: 'a test', retrying: false }));
    await page.getByRole('alertdialog').waitFor();
    assert.deepEqual(await covered('.notice button'), [], `the notice of a lost connection lies under ${which}`);
    await page.evaluate(() => (window.atrinik.app.lost.value = undefined));
    await menu(which).tap();
  }
  // During a conversation, with a page that opening the messages closes.
  await page.evaluate(() => {
    const { talk } = window.atrinik.app.play.value as unknown as ClassicPlay;
    talk.dialogue.value = { title: 'Somebody', parts: [{ text: 'Hello.' }], answers: [] } as unknown as NonNullable<typeof talk.dialogue.value>;
    talk.page.value = { title: 'A page', text: 'Read.' } as NonNullable<typeof talk.page.value>;
  });
  await page.getByRole('region', { name: 'A page' }).waitFor();
  await menu('Chat').tap();
  await page.waitForTimeout(300);
  assert.deepEqual([await line.isVisible(), await covered('.log .close')], [true, []], 'the messages do not show over a conversation');
  await line.focus();
  await page.getByRole('button', { name: 'Close Messages' }).tap();
  await line.waitFor({ state: 'hidden' });
  ok('typing, pages and notices are not hidden by each other');
  await browser.close();
} catch (error) {
  await shot('failed').catch(() => {});
  console.error(errors);
  await browser.close();
  throw new Error(`${name}: ${String((error as Error).stack ?? error).replaceAll(password, '(password)')}`);
}
assert.deepEqual(errors, []);
