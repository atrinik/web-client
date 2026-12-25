/**
 * Two people on a local new server trade in Brynknot side by side, one with the mouse and the keys and one with a
 * finger on a small screen: they buy a sword from the smith, sell what they have found, and let the priest end the
 * weakness after a death. At last they learn a spell. In between the line is cut and the server starts again.
 *
 *   ATRINIK_INVITE_FILE=path ATRINIK_RESTART=command npm run e2e:trade -- [chromium|firefox|webkit] [directory for screenshots]
 *
 * The command starts the server again with the same state, after putting all characters somewhere. It gets one more
 * word: `smith`, beside the smith Conbran, with 3000 copper coins, 40 arrows and a sword that is not identified, and
 * weak from a death; `priest`, beside the priest Conuld, with nothing else changed; or `teacher`, beside Feldain, with
 * 20000 copper coins. If the smith has just one
 * dagger left, both try to buy it.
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
atMost(480_000);
const ok = (what: string) => console.log(`ok - ${what}`);

const browser = await BROWSERS[name as keyof typeof BROWSERS]();
const errors: string[] = [];
const PEOPLE = ['Ada', 'Bo'] as const;
type Who = (typeof PEOPLE)[number];
const links = new Map<Who, WebSocketRoute>();
const pages = new Map<Who, Page>();
const shot = (who: Who, what: string) => pages.get(who)!.screenshot({ path: `${out}/${name}-trade-${what}-${who}.png` });

const inWorld = (page: Page) => page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined && window.atrinik.app.stage.value === 'game' && !window.atrinik.app.lost.value && window.atrinik.app.play.value!.loading.value === '');
/** What the page knows of the trade, the purse and the people. */
const state = (page: Page) => page.evaluate(() => {
  const { effects, inventory, lines, talk, trade, world } = window.atrinik.app.play.value as unknown as Play;
  const { spot: { x, y } } = world.walk;
  const stall = trade!.stall.value;
  return {
    said: lines.value.map(({ text }) => text), at: [x / 1024, y / 1024] as const, effects: effects!.now.value.map(({ name: called }) => called),
    text: talk!.dialogue.value?.parts.map(({ text }) => text).join(''), money: Number(inventory!.copper), items: inventory!.carried().map(({ thing }) => thing.called),
    title: stall?.title, waits: trade!.waits.value, news: trade!.news.value?.text ?? '',
    wares: Object.fromEntries((stall?.counters ?? []).map(({ id, wares }) => [id, wares.map(({ name: called, note, price }) => ({ name: called, note, price }))])),
    beings: [...world.beings()].map(({ id, name: called, canTalk, at }) => ({ id, name: called, canTalk, at: [at.x / 1024, at.y / 1024] as const, far: Math.hypot(at.x - x, at.y - y) / 1024 })).sort((a, b) => a.far - b.far),
  };
});
type State = Awaited<ReturnType<typeof state>>;
async function until(page: Page, what: string, holds: (now: State) => boolean, seconds = 60): Promise<State> {
  for (const end = Date.now() + seconds * 1000; ;) {
    const now = await state(page);
    if (holds(now)) return now;
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(now)}`);
    await page.waitForTimeout(100);
  }
}
async function logIn(who: Who, page: Page): Promise<void> {
  await page.fill('[name=account]', `${who} ${letters}`);
  await secret(page, 'password', password);
  await page.getByRole('button', { name: 'Log in' }).last().click();
  await page.getByRole('listitem').getByRole('button').first().click();
  await inWorld(page);
}
/** The server starts anew, and everybody comes back to it. */
async function anew(what: 'smith' | 'priest' | 'teacher'): Promise<void> {
  await promisify(execFile)('bash', ['-c', `${restart} ${what}`]);
  await Promise.all([...pages].map(async ([who, page]) => {
    // The new server does not know the old login any more.
    await page.getByRole('button', { name: 'Log out' }).click();
    await logIn(who, page);
  }));
}
async function cut(who: Who): Promise<void> {
  const page = pages.get(who)!;
  await links.get(who)!.close();
  await page.waitForFunction(() => window.atrinik.app.lost.value !== undefined);
  await inWorld(page);
}
/** Walks to a tile, over a few clicks if somebody is in the way. */
async function walk(page: Page, x: number, y: number, near = 0.8): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    const { at } = await state(page);
    if (Math.hypot(at[0] - x - 0.5, at[1] - y - 0.5) < near) return;
    if (tries % 20 === 0) await page.evaluate((tile) => (window.atrinik.app.play.value as unknown as Play).moving.click({ tile }), [x, y, 0] as const);
    await page.waitForTimeout(100);
  }
  throw new Error(`not at ${x}, ${y}: ${JSON.stringify((await state(page)).at)}`);
}
/** Looks for somebody with the pointer and clicks them. */
async function click(page: Page, id: number): Promise<void> {
  // The view moves with the player, and whoever it shows with it.
  for (let last = ''; ;) {
    const now = (await state(page)).at.join();
    if (now === last) break;
    last = now;
    await page.waitForTimeout(400);
  }
  for (let tries = 0; tries < 40; tries += 1) {
    const at = await page.evaluate((wanted) => {
      const { game, app } = window.atrinik;
      const { world } = app.play.value as unknown as Play;
      const found: [number, number][] = [];
      for (let y = 120; y < innerHeight - 100; y += 4) for (let x = 20; x < innerWidth - 20; x += 4) {
        if (document.elementFromPoint(x, y) !== game.canvas) continue;
        const { placed } = game.pick(x, y);
        if (placed && world.who(placed.object) === wanted) found.push([x, y]);
      }
      return found[Math.floor(found.length / 2)];
    }, id);
    if (at) return page.mouse.click(...at);
    await page.waitForTimeout(300);
  }
  throw new Error('nobody there to click');
}
/** Taps the sign above somebody, which also shows where a wall hides them. */
async function tapSign(page: Page, id: number): Promise<void> {
  // It comes with the figure, which waits for its picture, and it moves with the view.
  let at: readonly [number, number] | undefined;
  for (let tries = 0; ; tries += 1) {
    const now = await page.evaluate((wanted) => {
      const { game } = window.atrinik;
      const label = [...game.scene!.labels()].find(({ who }) => who === wanted);
      return label && game.locate(label.spot);
    }, id);
    if (now && at && Math.hypot(now[0] - at[0], now[1] - at[1]) < 1) break;
    assert.ok(tries < 50, 'a sign that stands still');
    at = now;
    await page.waitForTimeout(200);
  }
  await page.touchscreen.tap(at[0], at[1] - 10);
}
const person = async (page: Page, called: string) => (await until(page, called, ({ beings }) => beings.some((one) => one.name.startsWith(called) && one.canTalk), 90)).beings.find((one) => one.name.startsWith(called))!;
/** Begins to trade, one with the key or a click and one with a tap on the sign. */
async function visit(who: Who, called: string, by: 'key' | 'click' = 'click'): Promise<State> {
  const page = pages.get(who)!;
  const { id } = await person(page, called);
  if (who === 'Bo') await tapSign(page, id);
  else if (by === 'key') await page.keyboard.press('t');
  else await click(page, id);
  const now = await until(page, `the trade with ${called}`, ({ title }) => title?.startsWith(called) ?? false, 30);
  await window_(page).waitFor();
  return now;
}
const window_ = (page: Page) => page.locator('.trade');
const press = (who: Who, name: string | RegExp) => {
  const button = window_(pages.get(who)!).getByRole('button', { name }).first();
  return who === 'Bo' ? button.tap() : button.click();
};
const ware = (page: Page, name: RegExp) => window_(page).locator('.ware').filter({ hasText: name }).first();
async function choose(who: Who, name: RegExp): Promise<void> {
  const line = ware(pages.get(who)!, name);
  await (who === 'Bo' ? line.tap() : line.click());
}
/** Presses the button with the sum, and waits for the answer. */
async function deal(who: Who, verb: RegExp): Promise<State> {
  const page = pages.get(who)!;
  const button = window_(page).locator('.deal .primary');
  assert.match(await button.innerText(), verb);
  await page.waitForTimeout(500); // Before that it takes no click.
  await (who === 'Bo' ? button.tap() : button.click());
  return until(page, 'an answer', ({ waits, news }) => !waits && news !== '', 10);
}
const swords = ({ items }: State) => items.filter((one) => one === 'shortsword').length;

try {
  await Promise.all(PEOPLE.map(async (who) => {
    const page = await (await browser.newContext(who === 'Ada' ? { viewport: { width: 1280, height: 720 } } : { viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
    pages.set(who, page);
    page.setDefaultTimeout(20_000);
    page.on('pageerror', (error) => errors.push(error.message));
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
    await page.getByLabel('Character name').fill(`${who} ${letters}`);
    await page.getByRole('button', { name: 'Create character' }).click();
    await page.getByRole('listitem').getByRole('button').first().click();
    await inWorld(page);
  }));
  const [ada, bo] = PEOPLE.map((who) => pages.get(who)!) as [Page, Page];

  await anew('smith');
  await Promise.all([visit('Ada', 'Conbran'), visit('Bo', 'Conbran')]);
  for (const [page, who] of [[ada, 'Ada'], [bo, 'Bo']] as const) {
    const now = await state(page);
    assert.deepEqual([now.money, now.wares['buy']!.length > 30, now.effects.includes('Weakness'), now.said.some((line) => line.includes('still to come'))], [3000, true, true, false]);
    await shot(who, 'shop');
  }
  ok('both see the goods of the smith');

  // Choosing buys nothing, however often it is clicked.
  await ware(ada, /^shortsword/).dblclick();
  await ada.waitForTimeout(800);
  assert.deepEqual([(await state(ada)).money, swords(await state(ada))], [3000, 0]);
  await shot('Ada', 'chosen');
  await choose('Bo', /^shortsword/);
  await shot('Bo', 'chosen');
  for (const [who, page] of [['Ada', ada], ['Bo', bo]] as const) {
    const now = await deal(who, /^Buy for 3 silver, 50 copper$/);
    assert.deepEqual([now.money, now.news], [2650, 'You buy shortsword for 3 silver, 50 copper.']);
    await until(page, 'the sword', (one) => swords(one) === 1, 10);
  }
  await shot('Ada', 'bought');
  await shot('Bo', 'bought');
  ok('a double click only chooses, and each buys a sword for the price that shows');

  // Several at once, with the keys.
  await choose('Ada', /^torch/);
  await ada.getByLabel('How many').fill('0');
  assert.ok(await window_(ada).locator('.deal .primary').isDisabled());
  await ada.getByLabel('How many').fill('3');
  await ada.waitForTimeout(500);
  await ada.keyboard.press('Enter');
  const torches = await until(ada, 'the torches', ({ money }) => money < 2650, 10);
  assert.deepEqual([torches.money, torches.items.includes('3 torches')], [2620, true]);
  // The field keeps the keys, so digits are a new count and no answer to the talk. A held key buys once.
  await until(ada, 'the answer', ({ waits, news }) => !waits && news !== '', 10);
  await ada.waitForTimeout(500);
  await ada.keyboard.type('2');
  assert.equal(await ada.getByLabel('How many').inputValue(), '2');
  await ada.keyboard.down('Enter');
  for (let n = 0; n < 12; n += 1) {
    await ada.waitForTimeout(100);
    await ada.keyboard.down('Enter');
  }
  await ada.keyboard.up('Enter');
  const held = await state(ada);
  assert.deepEqual([held.money, held.items.includes('5 torches'), held.text !== undefined, held.title !== undefined], [2600, true, true, true]);
  await ada.keyboard.press('Escape');
  assert.equal((await state(ada)).text, held.text, 'this only leaves the field');
  // The inventory lies over it for a while.
  await ada.keyboard.press('i');
  await ada.getByRole('region', { name: 'Inventory' }).waitFor();
  assert.equal(await window_(ada).count(), 0);
  await shot('Ada', 'inventory');
  await ada.keyboard.press('i');
  await window_(ada).waitFor();
  await bo.getByRole('button', { name: 'Inventory' }).tap();
  await bo.getByRole('region', { name: 'Inventory' }).waitFor();
  await bo.getByRole('button', { name: 'Close Inventory' }).tap();
  await window_(bo).waitFor();
  ok('several at once, and the inventory lies over the trade for a while');

  const dagger = (await state(ada)).wares['buy']!.find(({ name: called }) => called === 'dagger')!;
  if (dagger.note === '1 left') {
    await Promise.all([choose('Ada', /^dagger/), choose('Bo', /^dagger/)]);
    // Who is too late either hears so, or sees that it is sold out before the click, which then does nothing.
    const race = (who: Who) => deal(who, /^Buy for/).catch(async (error: unknown) => {
      const now = await state(pages.get(who)!);
      if (now.news === '' && !now.waits && now.wares['buy']!.some(({ name: called, note }) => called === 'dagger' && note === 'sold out')) return now;
      throw error;
    });
    /** How many daggers each has, and how much money. */
    const owned = async () => (await Promise.all([ada, bo].map(state))).map(({ items, money }) => [items.filter((one) => one === 'dagger').length, money] as const);
    const had = await owned();
    const both = await Promise.all([race('Ada'), race('Bo')]);
    assert.equal(both.filter(({ news }) => news.startsWith('You buy')).length, 1, 'one of them gets it');
    for (const page of [ada, bo]) await until(page, 'that it is gone', ({ wares }) => wares['buy']!.some(({ name: called, note }) => called === 'dagger' && note === 'sold out'), 10);
    const won = both.findIndex(({ news }) => news.startsWith('You buy'));
    await until([ada, bo][won]!, 'the dagger', ({ items }) => items.filter((one) => one === 'dagger').length === had[won]![0] + 1, 10);
    const have = await owned();
    assert.ok(have[won]![1] < had[won]![1], 'who gets it pays');
    assert.deepEqual(have[1 - won], had[1 - won], 'and nobody else has it or pays');
    await shot('Bo', 'sold-out');
    assert.ok(await ware(bo, /^dagger/).evaluate((line) => line.getBoundingClientRect().bottom <= line.closest('.body')!.getBoundingClientRect().bottom + 1), 'what is chosen stays in view');
    ok('only one gets the last dagger, and both see that it is sold out');
  } else ok('the smith has more than one dagger, so nobody competes for it # SKIP');

  await cut('Ada');
  const after = await until(ada, 'the things after a cut', ({ items }) => items.length > 0);
  assert.deepEqual([after.title, swords(after)], [undefined, 1]);
  await visit('Ada', 'Conbran', 'key');
  ok('after a cut the sword is there, the window is closed, and it opens again');

  for (const who of PEOPLE) {
    const page = pages.get(who)!;
    await press(who, 'Sell');
    const { money } = await state(page);
    await choose(who, /^40 arrows/);
    // All but one, and then the last, for which there is nothing to say.
    await window_(page).getByLabel('How many').fill('39');
    const most = await deal(who, /^Sell for/);
    assert.ok(most.money > money && most.news.startsWith('You sell 39 arrows'), most.news);
    await ware(page, /^arrow/).waitFor();
    assert.equal(await window_(page).getByLabel('How many').count(), 0);
    await shot(who, 'sell');
    const now = await deal(who, /^Sell for/);
    assert.ok(now.money > most.money && now.news.startsWith('You sell arrow'), now.news);
    await until(page, 'the end of the arrows', ({ items, wares }) => !items.some((one) => one.includes('arrow')) && !wares['sell']!.some(({ name: called }) => called.includes('arrow')), 10);
  }
  ok('each sells what they have found');

  await press('Ada', 'Services');
  await choose('Ada', /^Identification of a single object/);
  assert.ok(await window_(ada).locator('.deal .primary').isDisabled(), 'it needs something');
  await ada.getByRole('group', { name: 'For which of your things' }).getByRole('button').first().click();
  await shot('Ada', 'identify');
  const known = await deal('Ada', /^Have it done for 6 silver, 50 copper$/);
  assert.match(known.news, /done with/);
  ok('a service for one thing takes the thing that was chosen');

  // Walking away ends it.
  await walk(ada, 24, 1660, 1.5);
  await until(ada, 'the end of the trade', ({ title }) => title === undefined);
  assert.equal(await window_(ada).count(), 0);
  await visit('Ada', 'Conbran');
  // One thing after the other: first what is said, then the trade.
  await ada.keyboard.press('Escape');
  await until(ada, 'the end of the talk', ({ text, title }) => text === undefined && title !== undefined, 10);
  await ada.keyboard.press('Escape');
  await until(ada, 'the end of the trade', ({ title }) => title === undefined, 10);
  // On the phone the talk lies behind the trade.
  const said = bo.locator('.dialogue');
  assert.deepEqual([await said.count(), await said.isVisible()], [1, false]);
  await bo.getByRole('button', { name: /^Close Conbran/ }).tap();
  await said.waitFor({ state: 'visible' });
  await bo.waitForTimeout(500);
  assert.equal((await state(bo)).title, undefined);
  ok('walking away ends it, and so does closing it');

  await anew('priest');
  await Promise.all([visit('Ada', 'Conuld'), visit('Bo', 'Conuld')]);
  for (const who of PEOPLE) {
    const page = pages.get(who)!;
    const before = await state(page);
    assert.ok(before.effects.includes('Weakness') && before.said.some((line) => line.includes('wake up here')));
    await choose(who, /^Removal of depletion/);
    await shot(who, 'priest');
    await deal(who, /^Have it done for/);
    const now = await until(page, 'the end of the weakness', ({ effects }) => !effects.includes('Weakness'), 10);
    assert.ok(now.money < before.money);
    const again = await deal(who, /^Have it done for/);
    assert.deepEqual([again.money, again.news], [now.money, 'You do not need that now, so it costs you nothing.']);
  }
  await shot('Bo', 'healed');
  await cut('Bo');
  await until(bo, 'the things after a cut', ({ items, effects }) => items.length > 0 && !effects.includes('Weakness'));
  await visit('Bo', 'Conuld');
  ok('the priest ends the weakness, once, also after a cut');

  await anew('teacher');
  await Promise.all([visit('Ada', 'Feldain'), visit('Bo', 'Feldain')]);
  for (const who of PEOPLE) {
    const page = pages.get(who)!;
    assert.deepEqual((await state(page)).wares['buy']!.map(({ name: called }) => called).sort(), ['Cause light wounds', 'Magic bullet', 'Minor healing']);
    await choose(who, /^Minor healing/);
    await shot(who, 'spells');
    const { money, news } = await deal(who, /^Learn for 50 silver$/);
    if (news === 'You cannot learn minor healing now.') {
      // Servers up to v1.44.0 sell none.
      assert.equal(money, 20_000);
      ok('this server sells no spells, and says so');
      continue;
    }
    assert.deepEqual([money, news], [15_000, 'You have learned minor healing for 50 silver.']);
    await shot(who, 'learned');
    const again = await deal(who, /^Learn for/);
    assert.deepEqual([again.money, again.news], [15_000, 'You know minor healing already.']);
    ok(`${who} learns a spell, and pays for it once`);
  }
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
