/**
 * Two people on a local new server play the island where new characters begin, from waking up on the ship to Melanye's
 * thanks: one with mouse and keys, and one with a finger on a small screen; only where they walk is chosen by the test. In between the line is cut.
 *
 *   ATRINIK_INVITE_FILE=path npm run e2e:island -- [chromium|firefox|webkit] [directory for screenshots]
 *
 * The server needs a world with triggers, and before its version 1.55 `-start=deserted_tutorial_island.ship_lower_deck,0,1,2`. It takes about five minutes.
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
atMost(900_000);
const ok = (what: string) => console.log(`ok - ${what}`);

const browser = await BROWSERS[name as keyof typeof BROWSERS]();
const errors: string[] = [];
const PEOPLE = ['Ada', 'Bo'] as const;
type Who = (typeof PEOPLE)[number];
const links = new Map<Who, WebSocketRoute>();
const pages = new Map<Who, Page>();
const shot = (who: Who, what: string) => pages.get(who)!.screenshot({ path: `${out}/${name}-island-${what}-${who}.png` });

const inWorld = (page: Page) => page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined && window.atrinik.app.stage.value === 'game' && !window.atrinik.app.lost.value && window.atrinik.app.play.value!.loading.value === '');
/** What the page knows of the talk, the journal, the things and the people. */
const state = (page: Page) => page.evaluate(() => {
  const { inventory, journal, lines, place, talk, world } = window.atrinik.app.play.value as unknown as Play;
  const { spot: { level, x, y } } = world.walk;
  const dialogue = talk!.dialogue.value;
  return {
    said: lines.value.map(({ text }) => text), at: [x / 1024, y / 1024] as const, level, place: place.value,
    text: dialogue?.parts.map(({ text }) => text).join(''), answers: dialogue?.answers.map(({ text }) => text) ?? [], waits: talk!.waits.value,
    carried: Object.fromEntries(inventory!.carried().map(({ item }) => [item.name, item.count])),
    journal: journal!.quests.value.map((quest) => quest.name),
    quests: Object.fromEntries(journal!.quests.value.flatMap((quest) => quest.parts.map((part) => [part.name, part.state]))),
    beings: [...world.beings()].map(({ id, name: called, canTalk }) => ({ id, name: called, canTalk })),
  };
});
type State = Awaited<ReturnType<typeof state>>;
async function until(page: Page, what: string, holds: (now: State) => boolean, seconds = 20): Promise<State> {
  for (const end = Date.now() + seconds * 1000; ;) {
    const now = await state(page);
    if (holds(now)) return now;
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify({ ...now, said: now.said.slice(-3) })}`);
    await page.waitForTimeout(100);
  }
}
/** Walks to a tile, over a few clicks if somebody is in the way. */
async function walk(page: Page, x: number, y: number, near = 0): Promise<void> {
  for (let tries = 0; tries < 900; tries += 1) {
    const now = await state(page);
    if (Math.hypot(Math.floor(now.at[0]) - x, Math.floor(now.at[1]) - y) <= near) return;
    if (tries % 30 === 0) await page.evaluate((tile) => (window.atrinik.app.play.value as unknown as Play).moving.click({ tile }), [x, y, now.level] as const);
    await page.waitForTimeout(100);
  }
  throw new Error(`not at ${x}, ${y}: ${JSON.stringify((await state(page)).at)}`);
}
/** Walks onto an exit, which may take the player along or wait for the key. */
async function leave(page: Page, x: number, y: number, to: string): Promise<void> {
  const { place } = await state(page);
  await page.evaluate((tile) => (window.atrinik.app.play.value as unknown as Play).moving.click({ tile }), [x, y, 0] as const);
  for (let tries = 0; (await state(page)).place === place; tries += 1) {
    assert.ok(tries < 300, `the way to ${to}`);
    const { at } = await state(page);
    if (Math.floor(at[0]) === x && Math.floor(at[1]) === y) await page.evaluate(() => (window.atrinik.app.play.value as unknown as Play).use());
    await page.waitForTimeout(200);
  }
  await until(page, to, (now) => now.place.includes(to));
  await inWorld(page);
}
const numberOf = async (page: Page, whom: string) => (await until(page, whom, ({ beings }) => beings.some((one) => one.name === whom && one.canTalk))).beings.find((one) => one.name === whom)!.id;
/** Looks for somebody with the pointer and clicks them. */
async function click(page: Page, whom: string): Promise<void> {
  // The view moves with the player, and whoever it shows with it.
  for (let last = ''; ;) {
    const now = (await state(page)).at.join();
    if (now === last) break;
    last = now;
    await page.waitForTimeout(400);
  }
  for (let tries = 0; tries < 40; tries += 1) {
    // Who was hidden for a moment has another number.
    const id = await numberOf(page, whom);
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
async function tapSign(page: Page, whom: string): Promise<void> { await page.touchscreen.tap(...await signOf(page, whom)); }
async function clickSign(page: Page, whom: string): Promise<void> { await page.mouse.click(...await signOf(page, whom)); }
async function signOf(page: Page, whom: string): Promise<[number, number]> {
  // It comes with the figure, which waits for its picture, and it moves with the view.
  let at: readonly [number, number] | undefined;
  for (let tries = 0; ; tries += 1) {
    const id = await numberOf(page, whom);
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
  return [at[0], at[1] - 10];
}
const open = async (page: Page) => {
  const inventory = page.getByRole('region', { name: 'Inventory' });
  if (await inventory.count() === 0) await page.getByRole('button', { name: 'Inventory' }).first().click();
  await inventory.waitFor();
  return inventory;
};
/** Uses something in the inventory, by its button. */
async function use(page: Page, thing: RegExp): Promise<void> {
  const inventory = await open(page);
  const chosen = Date.now();
  await inventory.getByRole('button', { name: thing }).first().click();
  const button = page.locator('.details').getByRole('button', { name: 'Use', exact: true });
  // The buttons wait for the description, which would push them away otherwise, but not for ever.
  await button.waitFor();
  const isEarly = Date.now() - chosen < 450;
  assert.ok(!isEarly || await page.locator('.details p').count() > 0, 'a button came before the description');
  await button.click();
  await page.waitForTimeout(700);
}
const shut = async (page: Page) => { if (await page.getByRole('region', { name: 'Inventory' }).count() > 0) await page.keyboard.press('Escape'); };

/** Talks to somebody, and gives the answers that begin so. */
async function talk(who: Who, whom: string, ...answers: string[]): Promise<void> {
  const page = pages.get(who)!;
  await shut(page);
  // Somebody may stand before them, and be clicked instead; the sign above the head is seen then.
  for (let tries = 0; ; tries += 1) {
    if (who === 'Bo') await tapSign(page, whom);
    else if (tries === 0) await click(page, whom);
    else await clickSign(page, whom);
    if (await until(page, `a talk with ${whom}`, ({ text }) => text !== undefined, 5).then(() => true, () => false)) break;
    assert.ok(tries < 3, `a talk with ${whom}`);
  }
  for (const wanted of answers) {
    const { text } = await until(page, wanted, (now) => now.answers.some((one) => one.startsWith(wanted)) && !now.waits);
    await page.waitForTimeout(500);
    const button = page.locator('.answers button').filter({ hasText: wanted }).first();
    await (who === 'Ada' ? button.click() : button.tap());
    await until(page, `what follows ${wanted}`, (now) => now.text !== text && !now.waits);
  }
  await page.keyboard.press('Escape');
}
const sam = async (who: Who, ...answers: string[]) => {
  // The mast hides him from elsewhere.
  await walk(pages.get(who)!, -159, 1835);
  await talk(who, 'Sam Goodberry', ...answers);
};
const runs = (page: Page, part: string) => until(page, part, ({ quests }) => quests[part] === 'running');

async function play(who: Who): Promise<void> {
  const page = pages.get(who)!;
  await shot(who, 'ship');
  await leave(page, 1, 6, 'Island');
  await sam(who, 'Who are you', "I don't remember", 'Deserted island', 'Should we', 'What if I');
  await runs(page, 'Clean Water Source');
  await shot(who, 'quest');
  await walk(page, -124, 1840);
  await runs(page, 'Reporting To Sam Goodberry');
  ok(`${who} finds the lake`);

  await sam(who);
  await runs(page, 'Collecting Clean Water');
  // Where there is no water, the world says so.
  await use(page, /empty barrel/);
  await until(page, 'words about water', ({ said }) => said.some((text) => text.startsWith('You need to stand next to some clean water')));
  // Also where the open window covers the messages.
  await page.locator('p.refused', { hasText: 'You need to stand next to some clean water' }).waitFor();
  await shot(who, 'no-water');
  await shut(page);
  await walk(page, -123, 1840);
  await use(page, /empty barrel/);
  await until(page, 'a full barrel', ({ carried }) => carried['water barrel'] === 1 || carried['barrel'] === 1);
  await shot(who, 'water');
  ok(`${who} fills the barrel`);

  if (who === 'Ada') {
    await links.get(who)!.close();
    await page.waitForFunction(() => window.atrinik.app.lost.value !== undefined);
    await inWorld(page);
  }
  await sam(who, "Can't we", 'What about', "I'll go");
  await runs(page, 'Collecting Mushrooms');
  await leave(page, -108, 1845, 'Cavern');
  for (let round = 0; ((await state(page)).carried['wild white mushroom'] ?? 0) < 70; round += 1) {
    assert.ok(round < 80, 'seventy mushrooms');
    // The nearest heap, over the ground. What lies there comes a moment after the place.
    const nearest = () => page.evaluate(() => {
      const { world: { finds, walk: { spot } } } = window.atrinik.app.play.value as unknown as Play;
      const all = Array.from({ length: 60_000 }, (_, id) => finds.get(id)).filter((one) => one?.name.includes('mushroom'));
      return all.map((one) => ({ tile: one!.tile, far: Math.hypot(one!.at.x - spot.x, one!.at.y - spot.y) })).sort((a, b) => a.far - b.far)[0]?.tile;
    });
    let next = await nearest();
    for (let tries = 0; !next && tries < 50; tries += 1) {
      await page.waitForTimeout(100);
      next = await nearest();
    }
    assert.ok(next, 'mushrooms are left');
    await walk(page, next.x, next.y);
    await page.waitForTimeout(300);
    if (who === 'Ada') await page.keyboard.press('g');
    else {
      await open(page);
      const near = page.getByRole('region', { name: 'Within reach' });
      if (await near.getByRole('button', { name: 'Take all' }).count() > 0) await near.getByRole('button', { name: 'Take all' }).tap();
      else await near.getByRole('button', { name: /mushroom/ }).first().dblclick();
      await page.waitForTimeout(300);
      await shut(page);
    }
    await page.waitForTimeout(900);
  }
  await shot(who, 'mushrooms');
  ok(`${who} has seventy mushrooms`);

  await leave(page, 11, 3, 'Island');
  await sam(who, 'How do we', 'I saw some');
  await runs(page, 'Collecting Branches');
  await walk(page, -122, 1838);
  await use(page, /Sam Goodberry's saw/);
  await until(page, 'ten branches', ({ carried }) => carried['thick tree branch'] === 10);
  await shot(who, 'branches');
  ok(`${who} saws ten branches`);

  await sam(who, 'Where are', "Let's go", 'Alright then');
  await until(page, 'the boat lands', ({ place }) => !place.includes('Island'));
  await inWorld(page);
  await shot(who, 'landed');
  ok(`${who} reaches Brynknot`);
  await walk(page, 30, 1627, 2);
  await talk(who, 'Melanye', 'Why are you asking', 'How did you know', 'Your enchanted', 'Sure');
  await until(page, 'a quest of hers', ({ journal }) => journal.some((quest) => quest.includes('Melanye')));
  assert.ok(!(await state(page)).said.some((text) => text.includes('Tutorial Available')));
  ok(`${who} has the thanks of Melanye`);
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
    for (const [field, value] of Object.entries({ account: `${who} ${letters}`, password, again: password, invite: readFileSync(inviteFile, 'utf8').trim() })) await secret(page, field, value);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByLabel('Character name').fill(`${who} ${letters}`);
    await page.getByRole('button', { name: 'Create character' }).click();
    await page.getByRole('listitem').getByRole('button').first().click();
    await inWorld(page);
  }));
  await Promise.all(PEOPLE.map(play));
  assert.deepEqual(errors, []);
} catch (error) {
  for (const [who, page] of pages) {
    // Not at the login, which shows the invite code.
    if (await page.evaluate(() => window.atrinik.app.stage.value === 'game').catch(() => false)) await shot(who, 'failed').catch(() => {});
    console.error(who, JSON.stringify(await state(page).then((now) => ({ ...now, said: now.said.slice(-6) })).catch(String)));
  }
  throw error;
} finally {
  await browser.close();
}
