/**
 * Plays against a local Classic server through a local gateway and page, as
 * the README sets them up, with the throwaway account of `test/`.
 *
 *   npm run e2e -- [directory for screenshots]
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import account from '../test/local-account.json' with { type: 'json' };
import type { Game } from '../src/game.ts';
import type { Session } from '../src/session.ts';

declare global {
  interface Window { atrinik: { game: Game; session: Session; command(text: string): void } }
}

const PAGE = process.env['ATRINIK_PAGE'] ?? 'http://127.0.0.1:5173/';
const out = process.argv[2] ?? 'e2e/screenshots';
const { hostname } = new URL(PAGE);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) throw new Error('this test plays on a local server only');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome', args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'],
});
const errors: string[] = [];

/** Logs in and waits until the world shows. */
async function enter(query: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${PAGE}?backend=webgl2&${query}`);
  await page.getByRole('button', { name: 'Local test server' }).click();
  const logIn = async () => {
    await page.fill('[name=account]', account.account);
    await page.fill('[name=password]', account.password);
  };
  await logIn();
  await page.locator('form').getByRole('button', { name: 'Log in' }).click();
  const play = page.getByRole('button', { name: account.character });
  await play.or(page.getByRole('alert')).first().waitFor();
  if (!(await play.isVisible())) {
    await page.getByRole('button', { name: 'New account' }).click();
    await logIn();
    await page.fill('[name=again]', account.password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByRole('button', { name: 'Half-elf' }).click();
    await page.getByLabel('Character name').fill(account.character);
    await page.getByRole('button', { name: 'Create character' }).click();
  }
  await play.click();
  await page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined);
  // The command toggles, and the server remembers it between runs.
  const on = page.getByText('Toggled god mode on.');
  for (let i = 0; i < 2 && !(await on.isVisible()); i += 1) {
    await command(page, '/tgm');
    await page.waitForTimeout(500);
  }
  return page;
}

const command = (page: Page, text: string) => page.evaluate((sent) => window.atrinik.command(sent), text);
const where = (page: Page) => page.evaluate(() => {
  const { info, position, player } = window.atrinik.game.state!;
  return { path: info.path.split('/').at(-1)!, x: position[0], y: position[1], level: player.level };
});

async function go(page: Page, path: string, x: number, y: number, shot?: string): Promise<void> {
  await command(page, `/tpto /shattered_islands/${path} ${x} ${y}`);
  await page.waitForFunction((name) => window.atrinik.game.state!.info.path.endsWith(`/${name}`), path.split('/').at(-1)!);
  await page.waitForTimeout(1500); // for the art, the light and the creatures that appear
  if (shot) await page.screenshot({ path: `${out}/${shot}.png` });
}

/** A point of the page that shows what is wanted, or an error. */
async function point(page: Page, wanted: 'door' | 'creature' | 'item' | 'exit'): Promise<{ x: number; y: number; at: number[] }> {
  const found = await page.evaluate((kind) => {
    const { game } = window.atrinik;
    for (let y = 100; y < 640; y += 6) for (let x = 20; x < 1260; x += 6) {
      const { object } = game.renderer!.pick(x, y);
      const placed = object === undefined ? undefined : game.scene!.find(object);
      if (!placed) continue;
      const { door, exit, target, layer } = placed.object;
      const is = { door, exit, creature: target, item: [2, 3].includes(layer % 7) && !exit }[kind];
      if (is && placed.level === game.state!.player.level) return { x, y, at: [placed.x, placed.y] };
    }
    return undefined;
  }, wanted);
  assert.ok(found, `no ${wanted} in view`);
  return found;
}

const page = await enter('hour=12');
await go(page, 'world_2_67', 12, 12, 'town');
assert.match(await page.locator('#place').innerText(), /Brynknot/);

// Clicking a creature makes it the target; the server answers with its name.
const creature = await point(page, 'creature');
await page.mouse.move(creature.x, creature.y);
assert.notEqual(await page.locator('#hover').innerText(), '');
const answered = page.evaluate(() => new Promise<number>((done) => {
  const { game } = window.atrinik;
  const receive = game.receive.bind(game);
  game.receive = (packet) => {
    if (packet.command === 5 && packet.body[0] !== 0) done(packet.body[0]!);
    return receive(packet);
  };
}));
await page.mouse.click(creature.x, creature.y);
assert.ok(await answered);
console.log('ok   a click targets a creature');

// Clicking an item walks to it.
const item = await point(page, 'item');
await page.mouse.click(item.x, item.y);
await page.waitForFunction(([x, y]) => {
  const { player } = window.atrinik.game.state!;
  return player.x === x && player.y === y;
}, item.at, { timeout: 15_000 });
console.log('ok   a click on an item walks there');

// Holding a key walks over the edge of the map, without a jump on the screen.
await go(page, 'world_7_57', 12, 12, 'slopes');
await page.evaluate(() => {
  const { game } = window.atrinik;
  const draw = game.draw.bind(game);
  let last: readonly [number, number] | undefined;
  Object.assign(window, { jump: 0 });
  game.draw = (now) => {
    draw(now);
    const at = game.scene!.frame(performance.now());
    if (last) Object.assign(window, { jump: Math.max((window as unknown as { jump: number }).jump, Math.hypot(at[0] - last[0], at[1] - last[1])) });
    last = at;
  };
});
await page.locator('#world').focus();
await page.keyboard.down('ArrowUp');
await page.keyboard.down('ArrowRight');
await page.waitForFunction(() => window.atrinik.game.state!.info.path.endsWith('world_7_56'), undefined, { timeout: 15_000 });
await page.waitForTimeout(500);
await page.keyboard.up('ArrowRight');
await page.keyboard.up('ArrowUp');
await page.screenshot({ path: `${out}/map-edge.png` });
const jump = await page.evaluate(() => (window as unknown as { jump: number }).jump);
assert.ok(jump < 1, `the view jumped ${jump} tiles`);
await page.waitForTimeout(600);
const stopped = await where(page);
await page.waitForTimeout(500);
assert.deepEqual(await where(page), stopped, 'letting go stops the walk');
console.log('ok   keys walk across the edge of a map');

// A closed door opens when walked into.
await go(page, 'world_4_53', 12, 12, 'fort');
const door = await point(page, 'door');
await page.mouse.click(door.x, door.y);
await page.waitForFunction(([x, y]) => {
  const { player } = window.atrinik.game.state!;
  return Math.hypot(player.x - x!, player.y - y!) < 1.5;
}, door.at, { timeout: 15_000 });
console.log('ok   a click on a door walks there');
await page.screenshot({ path: `${out}/door.png` });

await go(page, 'eld_woods_island/hemlock_cave/hemlock_cave_0202', 12, 12, 'cave');
await go(page, 'world_3_81_-1', 12, 11, 'cave-slopes');
await go(page, 'world_5_44', 12, 12, 'palace');
await go(page, 'world_1_67_1', 12, 13, 'tavern-upstairs');
await page.close();

const night = await enter('hour=22');
await go(night, 'world_2_67', 12, 12, 'night');
await go(night, 'world_10_67', 12, 12, 'night-city');
await browser.close();
assert.deepEqual(errors, []);
console.log(`screenshots in ${out}`);
