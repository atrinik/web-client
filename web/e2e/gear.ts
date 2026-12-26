/**
 * Two people on a local new server see what the other one wears: when they meet, when one changes clothes or shoots, and
 * after a cut line. The page of each also shows its own character as everybody sees it. The world of the server needs
 * looks (`item_looks`), and the page the pictures of people (`npm run fetch-figures`).
 *
 *   ATRINIK_INVITE_FILE=path ATRINIK_RESTART=command npm run e2e:gear -- [chromium|firefox|webkit] [directory for screenshots]
 *
 * The command starts the server again with the same state, after dressing the characters whose names begin with `Ada` in
 * banded mail, a cloak, combat boots, an axe, a short bow with arrows and a magical ring, and those called `Bo` in a robe
 * with a dye, a blue hat and a buckler.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
atMost(240_000);
const ok = (what: string) => console.log(`ok - ${what}`);

/** The pictures of a piece, as the page asks for them. */
const FIGURES = join(import.meta.dirname, '../public/figures');
function sheetsOf(body: string, piece: string): readonly string[] {
  type Frames = Record<string, ([number] | null)[][]>;
  const { shapes, sheets } = JSON.parse(readFileSync(join(FIGURES, `${body}.json`), 'utf8')) as { shapes: Record<string, { art: Record<string, { frames: Frames }> }>; sheets: { color: string }[] };
  return [...new Set(Object.values(shapes[piece]!.art).flatMap(({ frames }) => Object.values(frames).flat(2)).flatMap((frame) => (frame ? [sheets[frame[0]]!.color] : [])))];
}

const browser = await BROWSERS[name as keyof typeof BROWSERS]();
const errors: string[] = [];
const PEOPLE = ['Ada', 'Bo'] as const;
type Who = (typeof PEOPLE)[number];
const links = new Map<Who, WebSocketRoute>();
const pages = new Map<Who, Page>();
/** The pictures that each page has loaded. */
const loaded = new Map<Who, Set<string>>(PEOPLE.map((who) => [who, new Set()]));
const shot = (who: Who, what: string) => pages.get(who)!.screenshot({ path: `${out}/${name}-gear-${what}-${who}.png` });

const inWorld = (page: Page) => page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined && window.atrinik.app.stage.value === 'game' && !window.atrinik.app.lost.value && window.atrinik.app.play.value!.loading.value === '');
/** What is drawn of the own character and of the other one: the parts by their places, and whether they have just shot. */
const state = (page: Page) => page.evaluate(() => {
  const { world, inventory } = window.atrinik.app.play.value as unknown as Play;
  type Drawn = NonNullable<ReturnType<typeof world.others>[number]>['object'];
  const of = (object: Drawn | undefined) => object && { animation: window.atrinik.app.library.value?.animations[object.face]?.name, shoots: object.shoots === true, parts: object.gear?.parts, conditions: object.gear?.conditions };
  const { player, levels } = world.state!;
  const own = [...levels.get(player.level)!.values()].flatMap(({ objects }) => [...objects.values()]).find(({ gear }) => gear);
  const other = world.others(performance.now()).find(({ who, label }) => who !== undefined && label && /^(Ada|Bo) /.test(label));
  return { own: of(own), other: of(other?.object), worn: inventory!.carried().filter(({ item }) => item.worn !== 0).map(({ item }) => item.name) };
});
type State = Awaited<ReturnType<typeof state>>;
const names = (one: State['own']) => one?.parts?.map(({ slot, name }) => `${slot}:${name}`) ?? [];
async function until(page: Page, what: string, holds: (now: State) => boolean, seconds = 30): Promise<State> {
  for (const end = Date.now() + seconds * 1000; ;) {
    const now = await state(page);
    if (holds(now)) return now;
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(now)}`);
    await page.waitForTimeout(50);
  }
}
/** Until a page has loaded a picture of a piece, which it only does to draw it. */
async function draws(who: Who, body: string, piece: string): Promise<void> {
  const files = sheetsOf(body, piece);
  for (const end = Date.now() + 15_000; !files.some((file) => loaded.get(who)!.has(file));) {
    if (Date.now() > end) throw new Error(`${who}'s page has no picture of ${piece}`);
    await pages.get(who)!.waitForTimeout(100);
  }
}
async function enter(page: Page): Promise<void> {
  await page.getByRole('listitem').getByRole('button').first().click();
  await inWorld(page);
}

try {
  await Promise.all(PEOPLE.map(async (who) => {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    pages.set(who, page);
    page.setDefaultTimeout(20_000);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('response', (response) => { if (response.ok()) loaded.get(who)!.add(response.url().split('/').at(-1)!); });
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
    // Only humans and half-elves have pictures that wear something.
    await page.getByRole('button', { name: 'Human', exact: true }).click();
    await page.getByRole('button', { name: who === 'Ada' ? 'Female' : 'Male', exact: true }).click();
    await page.getByLabel('Character name').fill(`${who} ${letters}`);
    await page.getByRole('button', { name: 'Create character' }).click();
    await enter(page);
  }));
  const [ada, bo] = PEOPLE.map((who) => pages.get(who)!) as [Page, Page];
  await Promise.all([ada, bo].map((page) => until(page, 'they see each other', ({ own, other }) => own?.parts !== undefined && other?.parts !== undefined)));

  await promisify(execFile)('bash', ['-c', restart]);
  await Promise.all(PEOPLE.map(async (who) => {
    const page = pages.get(who)!;
    // The new server does not know the old login any more.
    await page.getByRole('button', { name: 'Log out' }).click();
    await page.fill('[name=account]', `${who} ${letters}`);
    await secret(page, 'password', password);
    await page.getByRole('button', { name: 'Log in' }).last().click();
    await enter(page);
  }));
  const [ofAda, ofBo] = await Promise.all([ada, bo].map((page) => until(page, 'everybody is dressed', ({ own, other }) => names(own).length > 2 && names(other).length > 2))) as [State, State];
  assert.deepEqual([ofBo.other, ofAda.other], [ofAda.own, ofBo.own], 'each sees the other one as they see themselves');
  const slots = ofAda.own!.parts!.map(({ slot }) => slot);
  for (const slot of ['weapon', 'ranged', 'cloak', 'body', 'feet']) assert.ok(slots.includes(slot), `${slot} in ${names(ofAda.own)}`);
  const ring = ofAda.own!.parts!.find(({ slot }) => slot.endsWith('ring'));
  assert.ok(ring && ring.name === '' && ring.magic > 0, 'a ring is told for its magic');
  assert.ok(ofBo.own!.parts!.find(({ slot }) => slot === 'cloak')!.colours.some((colour) => colour >= 0x0100_0000), 'the robe has its dye');
  const [bodyOfAda, bodyOfBo] = [ofAda, ofBo].map(({ own }) => (own!.animation!.endsWith('female') ? 'woman' : 'man')) as [string, string];
  const pieceOf = ({ own }: State, slot: string) => own!.parts!.find((part) => part.slot === slot)!.name;
  await Promise.all([draws('Bo', bodyOfAda, pieceOf(ofAda, 'weapon')), draws('Ada', bodyOfBo, pieceOf(ofBo, 'shield'))]);
  // A few steps apart, or one would hide the other.
  await bo.keyboard.down('ArrowLeft');
  await bo.waitForTimeout(500);
  await bo.keyboard.up('ArrowLeft');
  await ada.waitForTimeout(1500);
  await Promise.all(PEOPLE.map((who) => shot(who, 'dressed')));
  ok('two people see what the other one wears, and themselves as others see them');

  const inventory = ada.getByRole('region', { name: 'Inventory' });
  const tab = (what: 'Carried' | 'Worn') => inventory.getByRole('group', { name: 'Which items' }).getByRole('button', { name: what }).click();
  await ada.keyboard.press('i');
  await tab('Worn');
  await inventory.getByRole('button', { name: /^Cloak: / }).dblclick();
  await until(bo, 'the cloak is gone', ({ other }) => !names(other).some((one) => one.startsWith('cloak:')), 5);
  await until(ada, 'for its owner, too', ({ own }) => !names(own).some((one) => one.startsWith('cloak:')), 2);
  await bo.waitForTimeout(800);
  await shot('Bo', 'without-cloak');
  await tab('Carried');
  await inventory.getByRole('button', { name: /cloak/i }).first().dblclick();
  await until(bo, 'the cloak is back', ({ other }) => names(other).join() === names(ofAda.own).join(), 5);
  await ada.keyboard.press('i');
  ok('a change of clothes shows on both pages');

  await ada.keyboard.press('r');
  await until(bo, 'Ada holds the bow', ({ other }) => other?.shoots === true, 5);
  await bo.waitForTimeout(700);
  await shot('Bo', 'bow');
  await draws('Bo', bodyOfAda, pieceOf(ofAda, 'ranged'));
  await until(bo, 'and then the axe again', ({ other }) => other?.shoots === false, 5);
  ok('whoever shoots holds the bow for a moment');

  await links.get('Bo')!.close();
  await bo.waitForFunction(() => window.atrinik.app.lost.value !== undefined);
  await inWorld(bo);
  const back = await until(bo, 'everybody is there again', ({ other }) => names(other).length > 2, 15);
  assert.deepEqual([names(back.other), names(back.own)], [names(ofAda.own), names(ofBo.own)]);
  ok('after a cut everybody still wears the same');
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
