/**
 * Two people on a local new server do the quest of Melanye in the tavern of Brynknot side by side, one with the
 * mouse and the keys and one with a finger on a small screen: they talk, read the journal, take the stick from the
 * treant, each their own, and bring it back. In between the line is cut and the server starts again.
 *
 *   ATRINIK_INVITE_FILE=path ATRINIK_RESTART=command npm run e2e:talks -- [chromium|firefox|webkit] [directory for screenshots]
 *
 * The command starts the server again with the same state, after putting all characters somewhere, with full health.
 * It gets one more word: `treant`, which also makes them strong enough to win, or `tavern` for beside Melanye.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import type { Page, WebSocketRoute } from 'playwright-core';
import type { Play } from '../src/atrinik/play.ts';
import { atMost, BROWSERS, local, pageWith, screenshots } from './local.ts';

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

const [QUEST, STICK] = ["Melanye's Lost Walking Stick", "Melanye's Walking Stick"];
const browser = await BROWSERS[name as keyof typeof BROWSERS]();
const errors: string[] = [];
const PEOPLE = ['Ada', 'Bo'] as const;
type Who = (typeof PEOPLE)[number];
const links = new Map<Who, WebSocketRoute>();
const pages = new Map<Who, Page>();
const shot = (who: Who, what: string) => pages.get(who)!.screenshot({ path: `${out}/${name}-talks-${what}-${who}.png` });

const inWorld = (page: Page) => page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined && window.atrinik.app.stage.value === 'game' && !window.atrinik.app.lost.value && window.atrinik.app.play.value!.loading.value === '');
/** What the page knows of the talk, the journal and the people. */
const state = (page: Page) => page.evaluate(() => {
  const { condition, journal, lines, talk, world } = window.atrinik.app.play.value as unknown as Play;
  const { spot: { x, y } } = world.walk;
  const dialogue = talk!.dialogue.value;
  return {
    said: lines.value.map(({ text }) => text), at: [x / 1024, y / 1024] as const, health: condition?.health.now,
    text: dialogue?.parts.map(({ text }) => text).join(''), answers: dialogue?.answers.length ?? 0, waits: talk!.waits.value,
    quests: journal!.quests.value.map((quest) => ({ name: quest.name, state: quest.state, have: quest.parts[0]?.need?.have, count: quest.parts[0]?.need?.count })), news: journal!.news.value.size,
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
  await page.fill('[name=password]', password);
  await page.getByRole('button', { name: 'Log in' }).last().click();
  await page.getByRole('listitem').getByRole('button').first().click();
  await inWorld(page);
}
/** The server starts anew, and everybody comes back to it. */
async function anew(what: 'treant' | 'tavern'): Promise<void> {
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
const melanye = async (page: Page) => (await until(page, 'Melanye', ({ beings }) => beings.some((one) => one.name === 'Melanye' && one.canTalk), 90)).beings.find((one) => one.name === 'Melanye')!;
/** Gives the first answer once the text takes one, and waits for what follows. */
async function answer(page: Page, by: 'key' | 'finger'): Promise<State> {
  const { text } = await state(page);
  await page.waitForTimeout(500);
  if (by === 'key') await page.keyboard.press('1');
  else await page.locator('.answers button').first().tap();
  return until(page, 'the next text', (now) => now.text !== text && !now.waits, 10);
}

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
    for (const [field, value] of Object.entries({ account: `${who} ${letters}`, password, again: password, invite: readFileSync(inviteFile, 'utf8').trim() })) await page.fill(`[name=${field}]`, value);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByLabel('Character name').fill(`${who} ${letters}`);
    await page.getByRole('button', { name: 'Create character' }).click();
    await page.getByRole('listitem').getByRole('button').first().click();
    await inWorld(page);
  }));
  const [ada, bo] = PEOPLE.map((who) => pages.get(who)!) as [Page, Page];
  assert.deepEqual((await state(ada)).quests, []);

  await Promise.all([walk(ada, 27, 1626, 1.5), walk(bo, 30, 1629)]);
  await click(ada, (await melanye(ada)).id);
  const hello = await until(ada, 'a talk', ({ text }) => text !== undefined);
  assert.match(hello.text!, /evil treants/);
  await shot('Ada', 'hello');
  // From outside, where the wall hides them.
  await tapSign(bo, (await melanye(bo)).id);
  await until(bo, 'a talk', ({ text }) => text !== undefined);
  ok('both talk to the same person, each on their own');

  // A second press at once does not answer the next text.
  await ada.waitForTimeout(500);
  await ada.keyboard.press('1');
  await until(ada, 'the second text', ({ text, waits }) => text !== hello.text && !waits, 10);
  await ada.keyboard.press('1');
  await ada.waitForTimeout(700);
  const second = await state(ada);
  assert.deepEqual([second.quests, second.answers > 0], [[], true]);
  // Walking away ends it, and it begins anew.
  await walk(ada, 35, 1626);
  await until(ada, 'the end of the talk', ({ text }) => text === undefined);
  assert.equal(await ada.locator('.dialogue').count(), 0);
  // The merchant behind the counter is nearer now, and trades. That ends on the way back.
  await until(ada, 'the merchant', ({ beings }) => beings.find(({ canTalk }) => canTalk)?.name === 'Kestrei', 20);
  await ada.keyboard.press('t');
  await ada.getByRole('region', { name: 'Kestrei' }).and(ada.locator('.trade')).waitFor();
  await walk(ada, 27, 1626, 1.5);
  await click(ada, (await melanye(ada)).id);
  await until(ada, 'the same talk', ({ text }) => text === hello.text);
  assert.equal(await ada.locator('.trade').count(), 0);
  ok('a second press answers nothing, and walking away ends the talk');

  for (let n = 0; n < 4; n += 1) await Promise.all([answer(ada, 'key'), answer(bo, 'finger')]);
  const begun = { name: QUEST, state: 'running', have: 0, count: 1 };
  for (const page of [ada, bo]) {
    const now = await until(page, 'the quest', ({ quests }) => quests.length > 0, 10);
    assert.deepEqual([now.quests, now.news], [[begun], 1]);
    assert.ok(now.said.some((line) => line.startsWith('New quest')));
  }
  await shot('Ada', 'quest');
  await ada.keyboard.press('q');
  await bo.getByRole('button', { name: 'Journal' }).tap();
  for (const page of [ada, bo]) await page.getByRole('region', { name: 'Journal' }).getByText('0 of 1').waitFor();
  assert.equal((await state(bo)).news, 0);
  await shot('Ada', 'journal');
  await shot('Bo', 'journal');
  ok('the quest is in both journals');

  await cut('Ada');
  const after = await until(ada, 'the journal after a cut', ({ quests }) => quests.length > 0);
  assert.deepEqual([after.quests, after.text, after.news], [[begun], undefined, 0]);
  await anew('treant');
  for (const page of [ada, bo]) assert.deepEqual((await until(page, 'the journal after the server has started again', ({ quests }) => quests.length > 0)).quests, [begun]);
  ok('it is still there after a cut, and after a new start of the server');

  // The one with the stick stands at 82, 1646.
  const holds = ({ beings }: State) => beings.find((one) => one.name === 'evil treant' && Math.hypot(one.at[0] - 82.5, one.at[1] - 1646.5) < 2);
  const treants = await Promise.all([ada, bo].map(async (page) => holds(await until(page, 'the treant', (now) => holds(now) !== undefined, 90))!.id));
  await Promise.all([ada, bo].map((page, at) => page.evaluate((id) => (window.atrinik.app.play.value as unknown as Play).combat!.attack(id), treants[at]!)));
  await Promise.all([ada, bo].map((page, at) => until(page, 'the end of the treant', ({ beings }) => !beings.some(({ id }) => id === treants[at]), 120)));
  await shot('Ada', 'treant');
  for (const [page, who] of [[ada, 'Ada'], [bo, 'Bo']] as const) {
    if (who === 'Ada') await page.keyboard.press('i');
    else await page.getByRole('button', { name: 'Inventory' }).tap();
    const open = page.getByRole('region', { name: /corpse$/i });
    for (let tries = 0; tries < 4 && await open.count() === 0; tries += 1) {
      await page.getByRole('region', { name: 'Within reach' }).getByRole('button', { name: /corpse/ }).first().dblclick();
      await page.waitForTimeout(700);
    }
    await open.getByRole('button', { name: new RegExp(STICK) }).first().dblclick();
    const now = await until(page, 'the stick', ({ quests }) => quests[0]?.have === 1, 20);
    assert.ok(now.said.some((line) => line.includes('1 of 1')), 'it is told');
    await shot(who, 'stick');
  }
  ok('each finds their own stick, and the journal counts it');

  await anew('tavern');
  for (const page of [ada, bo]) await melanye(page);
  await ada.keyboard.press('t');
  await tapSign(bo, (await melanye(bo)).id);
  for (const [page, by] of [[ada, 'key'], [bo, 'finger']] as const) {
    const asks = await until(page, 'the question for the stick', ({ text }) => text !== undefined);
    assert.match(asks.text!, /recovered my walking stick/);
    await answer(page, by);
    const now = await until(page, 'the end of the quest', ({ quests }) => quests[0]?.state === 'completed', 10);
    assert.equal(now.quests.length, 1);
    assert.ok(now.said.some((line) => line.startsWith('You have completed the quest')));
  }
  await shot('Ada', 'done');
  await shot('Bo', 'done');
  await cut('Bo');
  assert.equal((await until(bo, 'the journal after a cut', ({ quests }) => quests.length > 0)).quests[0]!.state, 'completed');
  await bo.getByRole('button', { name: 'Journal' }).tap();
  await bo.getByRole('region', { name: 'Journal' }).getByRole('heading', { name: 'Finished' }).waitFor();
  await shot('Bo', 'finished');
  ok('both bring it back, and the quest is over, also after a cut');
  assert.deepEqual(errors, []);
} catch (error) {
  for (const [who, page] of pages) {
    await shot(who, 'failed').catch(() => {});
    console.error(who, JSON.stringify(await state(page).catch(String)));
  }
  throw error;
} finally {
  await browser.close();
}
