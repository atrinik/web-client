/**
 * Two people on a local new server fight rats in the sewers together: each learns from
 * it and opens the corpse. One leaves, which waits in a fight, and one dies and wakes up
 * weak. All of it is there again after a cut.
 *
 *   ATRINIK_INVITE_FILE=path ATRINIK_RESTART=command npm run e2e:fights -- [chromium|firefox|webkit] [directory for screenshots]
 *
 * The command starts the server again with the same state, after putting all characters
 * beside rats. It gets one more word: `sewers`, or `weak` if they have hardly any health.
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
atMost(380_000);
const ok = (what: string) => console.log(`ok - ${what}`);

const browser = await BROWSERS[name as keyof typeof BROWSERS]();
const errors: string[] = [];
const PEOPLE = ['Ada', 'Bo'] as const;
type Who = (typeof PEOPLE)[number];
const links = new Map<Who, WebSocketRoute>();
const pages = new Map<Who, Page>();
const shot = (who: Who, what: string) => pages.get(who)!.screenshot({ path: `${out}/${name}-fights-${what}.png` });

const inWorld = (page: Page) => page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined && window.atrinik.app.stage.value === 'game' && !window.atrinik.app.lost.value && window.atrinik.app.play.value!.loading.value === '');
/** What the page knows of the character. */
const state = (page: Page) => page.evaluate(() => {
  const { combat, condition, effects, lines, world, announcement } = window.atrinik.app.play.value as unknown as Play;
  const { spot: { level, x, y } } = world.walk;
  return {
    health: condition!.health.now, most: condition!.health.most, level: condition!.level, gained: condition!.growth.gained, target: combat!.target.value?.name, foe: combat!.foe, chasing: combat!.chasing,
    effects: effects!.now.value.map((one) => one.name), said: lines.value.map(({ text }) => text), at: [level, x / 1024, y / 1024] as const, large: announcement.value?.text,
    foes: [...world.beings()].filter((one) => one.canBeAttacked).map(({ id, at }) => ({ id, far: Math.hypot(at.x - x, at.y - y) / 1024 })).sort((a, b) => a.far - b.far),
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
async function anew(what: 'sewers' | 'weak'): Promise<void> {
  await promisify(execFile)('bash', ['-c', `${restart} ${what}`]);
  await Promise.all([...pages].map(async ([who, page]) => {
    // The new server does not know the old login any more.
    await page.getByRole('button', { name: 'Log out' }).click();
    await logIn(who, page);
  }));
}
/** Looks for the nearest enemy with the pointer and clicks it. It may walk, so that takes a few tries. */
async function clickFoe(page: Page): Promise<void> {
  for (let tries = 0; tries < 40; tries += 1) {
    const at = await page.evaluate(() => {
      const { game, app } = window.atrinik;
      const { world } = app.play.value as unknown as Play;
      const found: [number, number][] = [];
      for (let y = 120; y < 600; y += 5) for (let x = 40; x < 1240; x += 5) {
        const { placed } = game.pick(x, y);
        const id = placed && world.who(placed.object);
        if (id !== undefined && world.being(id)?.canBeAttacked && document.elementFromPoint(x, y) === game.canvas) found.push([x, y]);
      }
      return found[Math.floor(found.length / 2)];
    });
    if (at) await page.mouse.click(...at);
    await page.waitForTimeout(300);
    const { foe, chasing, foes } = await state(page);
    if (at && foe !== undefined && (chasing || foes.some(({ id, far }) => id === foe && far < 1.5))) return;
  }
  throw new Error('no enemy could be clicked');
}

try {
  await Promise.all(PEOPLE.map(async (who) => {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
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
  const fresh = await state(ada);
  assert.deepEqual([fresh.health, fresh.level, fresh.foe], [fresh.most, 1, undefined]);
  const safe = fresh.at;

  await anew('sewers');
  await until(ada, 'a rat comes', ({ foes }) => foes.length > 0, 90);
  await shot('Ada', 'before');
  await clickFoe(ada);
  await until(bo, 'a rat is near', ({ foes }) => foes.length > 0, 30);
  await bo.keyboard.press('x');
  await until(bo, 'a target', ({ target }) => target !== undefined);
  await bo.getByRole('button', { name: 'Attack', exact: true }).click();
  await ada.waitForTimeout(1500);
  // Each has a bar above the head, and the target a ring.
  assert.ok(await ada.locator('.bars i').count() >= 3, 'the health of both people and a rat shows');
  await shot('Ada', 'fight');
  await Promise.all([ada, bo].map((page) => until(page, 'experience', ({ gained, level }) => gained > 0 || level > 1, 90)));
  await shot('Bo', 'won');
  ok('two people fight rats, and each learns from it');

  // Whoever has fought may open it, one after the other.
  for (const page of [ada, bo]) {
    await page.keyboard.press('i');
    // It may have a trap, which goes off at the first try.
    const open = page.getByRole('region', { name: /corpse$/i });
    for (let tries = 0; tries < 3 && await open.count() === 0; tries += 1) {
      await page.getByRole('region', { name: 'Within reach' }).getByRole('button', { name: /corpse/ }).first().dblclick();
      await page.waitForTimeout(700);
    }
    await open.waitFor();
  }
  await shot('Ada', 'corpse');
  ok('both may open the corpse');

  // Leaving in a fight waits, and can be called off.
  await until(bo, 'the next rat', ({ foes }) => foes.some(({ far }) => far < 9), 90);
  await clickFoe(bo);
  await until(bo, 'a fight', ({ foe, foes }) => foes.some(({ id, far }) => id === foe && far < 1.5));
  await bo.waitForTimeout(1500);
  await bo.getByRole('button', { name: 'Settings' }).click();
  await bo.getByRole('button', { name: 'Change character' }).click();
  await bo.getByText('You were attacked a moment ago').waitFor();
  await shot('Bo', 'leaving');
  await bo.getByRole('button', { name: 'Stay' }).click();
  await bo.getByText('You were attacked a moment ago').waitFor({ state: 'detached' });
  assert.equal(await bo.evaluate(() => window.atrinik.app.stage.value), 'game');
  ok('leaving in a fight waits, and one may stay after all');

  // What is known of the character comes again after a cut.
  const before = await state(ada);
  await links.get('Ada')!.close();
  await ada.waitForFunction(() => window.atrinik.app.lost.value !== undefined);
  await inWorld(ada);
  const after = await until(ada, 'the state after a cut', ({ level }) => level > 0);
  assert.ok(after.level > before.level || after.gained >= before.gained, 'the experience is kept');
  assert.equal(after.most, before.most);
  ok('it is all there after a cut');

  await anew('weak');
  const dead = await until(ada, 'death', ({ large }) => large === 'You have died', 120);
  await ada.locator('.dark').waitFor();
  await ada.waitForTimeout(400);
  await shot('Ada', 'dark');
  await ada.locator('.dark').waitFor({ state: 'detached' });
  assert.deepEqual([dead.foe, dead.said.some((text) => /killed by|You have died/.test(text))], [undefined, true]);
  const weak = await until(ada, 'weakness', ({ effects }) => effects.includes('Weakness'));
  assert.ok(Math.hypot(weak.at[1] - safe[1], weak.at[2] - safe[2]) < 6 && weak.at[0] === safe[0], `at the safe place: ${weak.at}, not ${safe}`);
  assert.ok(weak.health > 5 && weak.most < before.most, 'alive, with less health than before');
  await ada.waitForTimeout(700);
  await shot('Ada', 'died');
  await ada.keyboard.press('v');
  await ada.getByRole('region', { name: 'Character', exact: true }).getByRole('heading', { name: 'Skills' }).waitFor();
  await shot('Ada', 'character');
  await links.get('Ada')!.close();
  await ada.waitForFunction(() => window.atrinik.app.lost.value !== undefined);
  await inWorld(ada);
  await until(ada, 'weakness after a cut', ({ effects, most }) => effects.includes('Weakness') && most === weak.most);
  ok('one dies, wakes up at the safe place and is weak, also after a cut');
  assert.deepEqual(errors, []);
} catch (error) {
  for (const [who, page] of pages) {
    await shot(who, `failed ${who}`).catch(() => {});
    console.error(who, JSON.stringify(await state(page).catch(String)));
  }
  throw error;
} finally {
  await browser.close();
}
