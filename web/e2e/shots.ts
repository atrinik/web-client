/**
 * Two people on a local new server shoot, throw and cast in the sewers, one with the mouse and the keys and one with a
 * finger on a small screen. They fill their quick slots and use them, against rats and for each other. In between the
 * line is cut and the server starts again.
 *
 *   ATRINIK_INVITE_FILE=path ATRINIK_RESTART=command npm run e2e:shots -- [chromium|firefox|webkit] [directory for screenshots]
 *
 * The command starts the server again with the same state, after putting all characters beside rats in the sewers. It
 * gets one more word: `archers`, who are strong enough to win and have nothing but a short bow, 40 arrows, 3 throwing
 * daggers, a wand of magic
 * bullet with 2 charges, 2 scrolls of it, a potion of minor healing, and the spells cause light wounds, magic bullet
 * and minor healing; `again`, which changes nothing else; or `hurt`, with 9 health.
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
atMost(440_000);
const ok = (what: string) => console.log(`ok - ${what}`);

const browser = await BROWSERS[name as keyof typeof BROWSERS]();
const errors: string[] = [];
const PEOPLE = ['Ada', 'Bo'] as const;
type Who = (typeof PEOPLE)[number];
const links = new Map<Who, WebSocketRoute>();
const pages = new Map<Who, Page>();
const shot = (who: Who, what: string) => pages.get(who)!.screenshot({ path: `${out}/${name}-shots-${what}-${who}.png` });

const inWorld = (page: Page) => page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined && window.atrinik.app.stage.value === 'game' && !window.atrinik.app.lost.value && window.atrinik.app.play.value!.loading.value === '');
/** What the page knows of the character, and what it has seen fly since `watch`. */
const state = (page: Page) => page.evaluate(() => {
  const { combat, condition, hands, inventory, lines, world } = window.atrinik.app.play.value as unknown as Play;
  const { spot: { x, y } } = world.walk;
  return {
    health: condition!.health.now, most: condition!.health.most, mana: condition!.mana.now, target: combat!.target.value?.name,
    said: lines.value.map(({ text }) => text), items: Object.fromEntries(inventory!.carried().map(({ item, thing }) => [item.name, { id: thing.id, count: item.count, worn: item.worn }])),
    slots: Array.from({ length: 32 }, (_, slot) => hands!.in(slot)).map((one) => one && `${one.called}${one.problem && ` (${one.problem})`}`), busy: hands!.cooldown.value,
    foes: [...world.beings()].filter((one) => one.canBeAttacked).map(({ id, at, health }) => ({ id, health, far: Math.hypot(at.x - x, at.y - y) / 1024 })).sort((a, b) => a.far - b.far),
    flown: (window as unknown as { flown?: string[] }).flown ?? [],
  };
});
type State = Awaited<ReturnType<typeof state>>;
async function until(page: Page, what: string, holds: (now: State) => boolean, seconds = 30): Promise<State> {
  for (const end = Date.now() + seconds * 1000; ;) {
    const now = await state(page);
    if (holds(now)) return now;
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(now)}`);
    await page.waitForTimeout(100);
  }
}
/** Notes the name of the picture of everything that flies from now on. */
const watch = (page: Page) => page.evaluate(() => {
  const { app, game } = window.atrinik;
  const seen = new Set<number>();
  const flown: string[] = [];
  (window as unknown as { flown: string[] }).flown = flown;
  const look = () => {
    const world = (app.play.value as unknown as Play | undefined)?.world;
    const library = app.library.value;
    for (const { key, flies, object } of world?.others(performance.now()) ?? []) if (flies !== undefined && !seen.has(key)) {
      seen.add(key);
      flown.push((object.animated ? library?.animations[object.face] : library?.faces[object.face])?.name ?? '?');
    }
    if (game) requestAnimationFrame(look);
  };
  look();
});
async function logIn(who: Who, page: Page): Promise<void> {
  await page.fill('[name=account]', `${who} ${letters}`);
  await secret(page, 'password', password);
  await page.getByRole('button', { name: 'Log in' }).last().click();
  await page.getByRole('listitem').getByRole('button').first().click();
  await inWorld(page);
}
/** The server starts anew, and everybody comes back to it. */
async function anew(what: 'archers' | 'again' | 'hurt'): Promise<void> {
  await promisify(execFile)('bash', ['-c', `${restart} ${what}`]);
  await Promise.all([...pages].map(async ([who, page]) => {
    // The new server does not know the old login any more.
    await page.getByRole('button', { name: 'Log out' }).click();
    await logIn(who, page);
  }));
}
const quick = (page: Page) => page.getByRole('group', { name: 'Quick slots' });
const slotOf = (page: Page, called: string | RegExp) => quick(page).getByRole('button', { name: called }).first();
/** Until the character can act again. */
const rested = (page: Page) => page.waitForFunction(() => {
  const { since, seconds } = (window.atrinik.app.play.value as unknown as Play).cooldown?.value ?? { since: 0, seconds: 0 };
  return performance.now() > since + seconds * 1000 + 100;
});
/** Chooses the nearest enemy, as soon as there is one so near. */
async function aim(page: Page, far = 8): Promise<State> {
  await until(page, 'a rat comes', ({ foes }) => foes.length > 0 && foes[0]!.far < far, 90);
  await page.keyboard.press('x');
  return until(page, 'a target', ({ target }) => target !== undefined);
}

try {
  await Promise.all(PEOPLE.map(async (who) => {
    const page = await (await browser.newContext(who === 'Ada' ? { viewport: { width: 1280, height: 720 } } : { viewport: { width: 390, height: 780 }, hasTouch: true })).newPage();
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
  assert.equal(await quick(ada).getByRole('button', { name: /^Empty quick slot/ }).count(), 8);
  assert.equal(await ada.getByRole('button', { name: 'Shoot' }).count(), 0, 'nothing is ready to shoot');

  await anew('archers');
  await Promise.all([ada, bo].map(watch));

  // Ada drags everything into its slot, and Bo chooses the slots in the windows.
  await ada.keyboard.press('i');
  const inventory = ada.getByRole('region', { name: 'Inventory' });
  const fill = async (at: number, called: RegExp) => {
    await inventory.getByRole('button', { name: called }).first().dragTo(quick(ada).getByRole('button', { name: `Empty quick slot ${at + 1}` }));
    await until(ada, `something in slot ${at + 1}`, ({ slots }) => slots[at] !== undefined, 10);
  };
  await fill(4, /^2 scrolls/);
  // A scroll whose spell flies needs a target, and stays without one. Rats that attack would be one, so this comes first of all.
  // Escape would close the inventory before it lets go of a target.
  await ada.keyboard.press('i');
  if ((await state(ada)).target !== undefined) await ada.keyboard.press('Escape');
  await ada.keyboard.press('5');
  assert.ok((await until(ada, 'the reason', ({ said }) => said.some((line) => line.includes('without a target')), 10)).slots[4]!.startsWith('2 scrolls'));
  await ada.keyboard.press('i');
  for (const [at, called] of [[0, /^short bow/], [1, /^40 arrows/], [2, /throwing daggers/], [3, /^wand/], [5, /^potion/]] as const) await fill(at, called);
  await shot('Ada', 'slots');
  await ada.keyboard.press('k');
  const spells = ada.getByRole('region', { name: 'Skills and spells' });
  for (const [at, called] of ['Magic bullet', 'Minor healing'].entries()) await spells.getByRole('button', { name: called }).dragTo(quick(ada).getByRole('button', { name: `Empty quick slot ${at + 7}` }));
  await until(ada, 'spells in the slots', ({ slots }) => slots[6] === 'magic bullet' && slots[7] === 'minor healing', 10);
  await spells.getByRole('button', { name: 'Magic bullet' }).click();
  await shot('Ada', 'spells');
  await ada.keyboard.press('k');
  await bo.getByRole('navigation', { name: 'Windows' }).getByRole('button', { name: 'Skills' }).tap();
  for (const [at, called] of ['Cause light wounds', 'Magic bullet', 'Minor healing'].entries()) {
    await bo.getByRole('region', { name: 'Skills and spells' }).getByRole('button', { name: called }).tap();
    await bo.getByRole('group', { name: 'Quick slot', exact: true }).getByRole('button', { name: `Quick slot ${at + 1}`, exact: true }).tap();
    await until(bo, `a spell in slot ${at + 1}`, ({ slots }) => slots[at] === called.toLowerCase(), 10);
  }
  await shot('Bo', 'spells');
  await bo.getByRole('button', { name: 'Close Skills and spells' }).tap();
  ok('things and spells go into the quick slots, by dragging and by choosing');

  // The first press makes the bow ready, and the next ones shoot, ahead without a target.
  await ada.keyboard.press('1');
  await until(ada, 'the bow is ready', ({ items }) => items['short bow']!.worn !== 0);
  await ada.keyboard.press('2');
  await until(ada, 'the arrows are ready', ({ items }) => items['arrow']!.worn !== 0);
  await rested(ada);
  await ada.keyboard.press('1');
  await ada.waitForFunction(() => (window as unknown as { flown: string[] }).flown.length > 0);
  await shot('Ada', 'flies');
  const first = await until(ada, 'an arrow flies', ({ flown }) => flown.length > 0, 10);
  assert.deepEqual([first.flown, first.items['arrow']!.count], [['arrow'], 39]);
  await until(bo, 'the other one sees it', ({ flown }) => flown.includes('arrow'), 10);
  ok('a bow shoots ahead, and both see the arrow fly');

  // One press is one shot, and an early one waits for its turn.
  await rested(ada);
  await ada.keyboard.press('r');
  await until(ada, 'the character is busy', ({ items, busy }) => items['arrow']!.count === 38 && busy !== undefined);
  await ada.keyboard.press('1');
  await ada.keyboard.press('1');
  await slotOf(ada, /quick slot 1, waiting$/).waitFor({ timeout: 5000 });
  await shot('Ada', 'waiting');
  await until(ada, 'the one that waited', ({ items }) => items['arrow']!.count === 37);
  await rested(ada);
  await ada.waitForTimeout(700);
  assert.equal((await state(ada)).items['arrow']!.count, 37, 'three presses, two of them for the same shot');
  ok('an early press waits for its turn, and only once');

  // It goes to the target.
  for (let tries = 0; (await state(ada)).slots[4]!.startsWith('2 scrolls'); tries += 1) {
    assert.ok(tries < 10, 'a scroll is read');
    await aim(ada);
    await rested(ada);
    await ada.keyboard.press('5');
    await ada.waitForTimeout(500);
  }
  ok('a scroll casts its spell at the target');

  // Only a few rats are here, and at this level they teach nothing any more.
  const { foes: [rat] } = await aim(ada);
  for (let tries = 0; (await state(ada)).foes.some(({ id, health }) => id === rat!.id && health === 100); tries += 1) {
    assert.ok(tries < 40, 'an arrow hits a rat');
    await aim(ada);
    await rested(ada);
    await ada.keyboard.press('1');
    if (tries === 0) await ada.waitForTimeout(120).then(() => shot('Ada', 'arrow'));
    await ada.waitForTimeout(700);
  }
  ok('arrows hurt a rat');
  const full = await state(bo);
  for (const [slot, seen] of [[1, 'cause_wounds'], [2, 'bullet']] as const) {
    await rested(bo);
    await slotOf(bo, new RegExp(`quick slot ${slot}\\b`)).tap();
    await until(bo, `${seen} flies`, ({ flown }) => flown.includes(seen), 10);
  }
  await shot('Bo', 'cast');
  assert.ok((await state(bo)).mana < full.mana, 'spells take mana');
  await until(ada, 'the other one sees them', ({ flown }) => flown.includes('cause_wounds') && flown.includes('bullet'), 10);
  ok('spells fly with their own pictures, and take mana');

  // A wand until it is empty, and daggers until there are none left.
  await rested(ada);
  await ada.keyboard.press('4');
  await until(ada, 'the wand is ready', ({ items }) => items['wand of magic bullet']!.worn !== 0);
  for (let tries = 0; !(await state(ada)).said.includes('There is nothing left to shoot with it.'); tries += 1) {
    assert.ok(tries < 5, 'two charges and no more');
    await rested(ada);
    await ada.keyboard.press('4');
    await ada.waitForTimeout(700);
  }
  assert.ok((await state(ada)).flown.filter((one) => one === 'bullet').length >= 3, 'the wand casts the spell');
  await ada.keyboard.press('3');
  await until(ada, 'the daggers are ready', ({ items }) => items['throwing dagger']!.worn !== 0);
  for (let left = 2; left >= 0; left -= 1) {
    await rested(ada);
    await ada.keyboard.press('3');
    await until(ada, `${left} daggers left`, ({ items }) => (items['throwing dagger']?.count ?? 0) === left);
  }
  const used = await until(ada, 'the slot of the daggers', ({ slots }) => slots[2]?.endsWith('(none left)') ?? false);
  assert.ok(used.flown.includes('t_dagger') || used.flown.some((one) => one.startsWith('t_dagger')), `daggers fly: ${used.flown}`);
  await shot('Ada', 'none-left');
  ok('a wand works until it is empty, and daggers fly until there are none left');

  // What is in the slots is kept through a cut and by the server.
  const kept = (await state(ada)).slots;
  await ada.keyboard.press('Shift+3');
  await links.get('Ada')!.close();
  await ada.waitForFunction(() => window.atrinik.app.lost.value !== undefined);
  await inWorld(ada);
  await until(ada, 'the slots after a cut', ({ slots }) => slots.join() === kept.join(), 15);
  await ada.getByRole('group', { name: 'Row 3 of 4' }).waitFor();
  await ada.keyboard.press('Shift+1');
  await anew('hurt');
  await until(ada, 'the slots of the next day', ({ slots }) => slots.join() === kept.join(), 15);
  ok('the quick slots are still there after a cut and after coming back');

  const hurt = await state(ada);
  assert.ok(hurt.health < hurt.most);
  await ada.keyboard.press('6');
  const better = await until(ada, 'the potion helps', ({ health, slots }) => health > hurt.health && (slots[5]?.endsWith('(none left)') ?? false), 10);
  await rested(ada);
  await ada.keyboard.press('8');
  await until(ada, 'the spell helps', ({ mana }) => mana < better.mana, 10);
  // Bo helps Ada: a healing goes to the player who was chosen.
  await Promise.all([ada, bo].map((page) => rested(page)));
  await bo.keyboard.press('y');
  await until(bo, 'Ada is chosen', ({ target }) => target?.startsWith('Ada') ?? false, 10);
  const { mana, health } = await state(bo);
  await slotOf(bo, /quick slot 3\b/).tap();
  await until(bo, 'Bo has cast it', (now) => now.mana < mana, 10);
  assert.ok((await state(bo)).health <= health + 2, 'it helped Ada and not Bo');
  await shot('Bo', 'helped');
  ok('potions and spells heal, oneself or the one who was chosen');

  // A slot is emptied by dragging out what is in it, also if there is none left.
  const slot = (await slotOf(ada, /quick slot 3\b/).boundingBox())!;
  await ada.mouse.move(slot.x + 20, slot.y + 20);
  await ada.mouse.down();
  await ada.mouse.move(slot.x + 40, slot.y - 60, { steps: 4 });
  await ada.mouse.move(slot.x + 60, slot.y - 180, { steps: 4 });
  await ada.mouse.up();
  await until(ada, 'an empty slot', ({ slots }) => slots[2] === undefined, 10);
  await slotOf(ada, /quick slot 7\b/).dragTo(slotOf(ada, /quick slot 8\b/));
  await until(ada, 'two that changed places', ({ slots }) => slots[6] === 'minor healing' && slots[7]!.startsWith('magic bullet'), 10);
  ok('what is in the slots can be dragged out and around');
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
