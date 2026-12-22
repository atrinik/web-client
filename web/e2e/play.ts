/**
 * Plays as somebody new would, in one browser: makes an account and a
 * character, walks, talks, picks up, fights, and survives a lost connection.
 * Needs the same local server, gateway and page as `world.ts`.
 *
 *   npm run e2e:play -- chromium|firefox|webkit [directory for screenshots]
 */
import assert from 'node:assert/strict';
import type { WebSocketRoute } from 'playwright-core';
import { atMost, BROWSERS, command, go, PAGE, point, screenshots, where } from './local.ts';

const name = (process.argv[2] ?? 'chromium') as keyof typeof BROWSERS;
assert.ok(Object.hasOwn(BROWSERS, name), `no such browser: ${name}`);
const out = screenshots(process.argv[3] ?? 'e2e/screenshots');
atMost(100_000);

const letters = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => String.fromCharCode(97 + (byte % 26))).join('');
const [account, password, character] = [`e2e${letters}`, crypto.randomUUID().slice(0, 18), `E${letters}`];

/** Each browser has places of its own, so that all three can play at once. */
const pick = <T>(places: readonly [T, T, T]): T => places[Object.keys(BROWSERS).indexOf(name) as 0 | 1 | 2];
const started = performance.now();
const ok = (what: string) => console.log(`${name.padEnd(8)} ok ${((performance.now() - started) / 1000).toFixed(1).padStart(5)} s  ${what}`);
const browser = await BROWSERS[name]();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(12_000);
const errors: string[] = [];
page.on('pageerror', (error) => errors.push(error.message));
let link: WebSocketRoute | undefined;
let links = 0;
await page.routeWebSocket(/\/v1\/connect/, (route) => {
  route.connectToServer();
  link = route;
  links += 1;
});
const shot = (what: string) => page.screenshot({ path: `${out}/${name}-${what}.png` });
const log = page.getByRole('log');

try {
  await page.goto(`${PAGE}?backend=webgl2&hour=12`);
  await page.getByRole('button', { name: 'Local test server' }).click();
  await page.getByRole('button', { name: 'New account' }).click();
  await page.fill('[name=account]', account);
  await page.fill('[name=password]', password);
  await page.fill('[name=again]', password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Half-elf' }).click();
  await page.getByLabel('Character name').fill(character);
  await page.getByRole('button', { name: 'Create character' }).click();
  await page.getByRole('button', { name: character }).click();
  await page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined);
  await page.waitForTimeout(1500);
  await shot('start');
  ok('a new account and a new character enter the world');

  await command(page, '/tgm');
  await go(page, 'world_7_57', 12, 12);
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(() => window.atrinik.game.state!.info.path.endsWith('world_7_56'));
  await page.keyboard.up('ArrowRight');
  await page.keyboard.up('ArrowUp');
  ok('keys walk across the edge of a map');

  await page.keyboard.press('Enter');
  await page.keyboard.type(`good day from ${letters}`);
  await page.keyboard.press('Enter');
  await log.getByText(`good day from ${letters}`).waitFor();
  await page.keyboard.press('Escape');
  ok('what is said shows in the log');

  await go(page, 'world_1_68', pick([9, 11, 13]), 14);
  // The server puts what this makes into the inventory.
  await command(page, '/create shortsword');
  await page.keyboard.press('i');
  const carried = page.getByRole('group', { name: 'Your items' }).getByRole('button', { name: /sword/ });
  await carried.click();
  await page.getByRole('button', { name: 'Drop' }).click();
  const ground = page.getByRole('group', { name: 'On the ground' }).getByRole('button', { name: /sword/ });
  await ground.first().waitFor();
  await carried.waitFor({ state: 'detached' });
  await shot('inventory');
  await page.keyboard.press('g');
  await carried.first().dblclick();
  await page.getByRole('button', { name: /sword.*in use/ }).first().waitFor();
  await page.keyboard.press('i');
  ok('an item is dropped, picked up again and wielded');

  const [quiet, x, y] = pick([['world_1_67_1', 12, 13], ['world_5_44_1', 19, 12], ['world_5_44_-1', 19, 12]] as const);
  await go(page, quiet, x, y);
  // It appears where the player stands, and can be targeted from the next square.
  await command(page, '/create rat_a');
  await page.waitForTimeout(300);
  await go(page, quiet, x, y + 1);
  const target = page.getByRole('region', { name: 'Target' }).getByText(/rat/);
  for (let i = 0; i < 20 && !(await target.isVisible()); i += 1) {
    await page.keyboard.press('x');
    await page.waitForTimeout(300);
  }
  await page.getByRole('button', { name: 'Attack' }).click();
  await log.getByText(/you (killed|slay|kill)/i).first().waitFor({ timeout: 40_000 });
  await shot('fight');
  ok('an enemy is targeted, chased and beaten');

  await go(page, 'world_1_67', 16, 18);
  const stairs = await point(page, 'exit');
  await page.mouse.click(stairs.x, stairs.y);
  await page.waitForFunction(() => window.atrinik.game.state!.info.path.endsWith('world_1_67_1'));
  await shot('upstairs');
  ok('a click on stairs climbs them');

  const [room, roomX, roomY] = pick([['eld_woods_island/hemlock_cave/hemlock_cave_0202', 12, 12], ['world_4_53', 19, 6], ['world_4_53', 12, 12]] as const);
  await go(page, room, roomX, roomY);
  const door = await point(page, 'door');
  await page.mouse.click(door.x, door.y);
  // An open door looks different, and the player stands in it.
  await page.waitForFunction(([x, y, closed]) => {
    const { player, levels } = window.atrinik.game.state!;
    const doors = [...levels.get(player.level)!.values()].flatMap((tile) => [...tile.objects.values()]).filter((one) => one.door);
    return Math.max(Math.abs(player.x - x!), Math.abs(player.y - y!)) <= 1 && doors.some((one) => one.face === closed! + 1);
  }, [...door.at, door.face]);
  await shot('door');
  ok('a click on a door walks there and opens it');

  await go(page, 'world_1_68', 12, 12);
  const connections = links;
  await link!.close({ code: 1011, reason: 'the run cut it' });
  await page.getByRole('alertdialog', { name: 'Connection lost' }).waitFor();
  await shot('lost');
  await page.getByRole('alertdialog').waitFor({ state: 'detached', timeout: 20_000 });
  assert.equal(links, connections + 1);
  assert.equal((await where(page)).path, 'world_1_68');
  await page.keyboard.press('i');
  await carried.first().waitFor();
  ok('a lost connection comes back by itself, with everything carried');

  await browser.close();
} catch (error) {
  await shot('failed').catch(() => {});
  await browser.close();
  throw error;
}
assert.deepEqual(errors, []);
