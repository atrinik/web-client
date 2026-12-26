/**
 * Plays against a local Classic server through a local gateway and page, as
 * the README sets them up, with the throwaway account of `test/`.
 *
 *   npm run e2e -- [directory for screenshots]
 */
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import account from '../test/local-account.json' with { type: 'json' };
import { atMost, BROWSERS, command, go, pageWith, point, screenshots, secret, still, where } from './local.ts';

const out = screenshots(process.argv[2] ?? 'e2e/screenshots');
atMost(100_000);
const browser = await BROWSERS.chromium();
const errors: string[] = [];

/** Logs in and waits until the world shows. */
async function enter(query: Readonly<Record<string, string>>): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(pageWith({ backend: 'webgl2', ...query }));
  await page.getByRole('button', { name: 'Local test server' }).click();
  const logIn = async () => {
    await page.fill('[name=account]', account.account);
    await secret(page, 'password', account.password);
  };
  await logIn();
  const play = page.getByRole('button', { name: account.character });
  const refusal = page.getByRole('alert');
  let unknown = false;
  // The server lets only a few log in at once.
  for (let tries = 1; ; tries += 1) {
    await page.locator('form').getByRole('button', { name: 'Log in' }).click();
    await play.or(refusal).first().waitFor();
    if (await play.isVisible()) break;
    const text = await refusal.innerText();
    if ((unknown = text.includes('No such account.'))) break;
    assert.ok(tries < 10 && text.includes('temporarily busy'), `cannot log in: ${text}`);
    await page.waitForTimeout(1000);
  }
  if (unknown) {
    await page.getByRole('button', { name: 'New account' }).click();
    await logIn();
    await secret(page, 'again', account.password);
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

const page = await enter({ hour: '12' });
await go(page, 'world_2_67', 12, 12, `${out}/town.png`);
assert.match(await page.locator('#place').innerText(), /Brynknot/);

// Clicking a creature makes it the target; the server answers with its name.
const creature = await point(page, 'creature');
await page.mouse.move(creature.x, creature.y);
assert.notEqual(await page.locator('#hover').innerText(), '');
await page.mouse.click(creature.x, creature.y);
await page.getByRole('region', { name: 'Target' }).waitFor().catch(async () => {
  // This has failed now and then for a reason not found yet, so say what there is to see.
  const seen = await page.evaluate(([x, y]) => {
    const { game, app } = window.atrinik;
    const { object } = game.renderer!.pick(x, y);
    const placed = object === undefined ? undefined : game.scene!.find(object);
    return { there: placed && { x: placed.x, y: placed.y, target: placed.object.target }, player: game.state!.player, target: app.play.value?.combat.target.value };
  }, [creature.x, creature.y] as const);
  await page.screenshot({ path: `${out}/no-target.png` });
  throw new Error(`no target after a click on a creature: ${JSON.stringify({ creature, ...seen })}`);
});
console.log('ok   a click targets a creature');

// Clicking an item walks to it. The click before still leads to the creature, and moves the view.
await still(page);
const item = await point(page, 'item', 2);
await page.mouse.click(item.x, item.y);
await page.waitForFunction(([x, y]) => {
  const { player } = window.atrinik.game.state!;
  return player.x === x && player.y === y;
}, item.at, { timeout: 15_000 });
console.log('ok   a click on an item walks there');

// Holding a key walks over the edge of the map, without a jump on the screen.
await go(page, 'world_7_57', 12, 12, `${out}/slopes.png`);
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
await go(page, 'world_4_53', 12, 12, `${out}/fort.png`);
const door = await point(page, 'door', 2);
await page.mouse.click(door.x, door.y);
await page.waitForFunction(([x, y]) => {
  const { player } = window.atrinik.game.state!;
  return Math.hypot(player.x - x!, player.y - y!) < 1.5;
}, door.at, { timeout: 15_000 });
console.log('ok   a click on a door walks there');
await page.screenshot({ path: `${out}/door.png` });

await go(page, 'eld_woods_island/hemlock_cave/hemlock_cave_0202', 12, 12, `${out}/cave.png`);
await go(page, 'world_3_81_-1', 12, 11, `${out}/cave-slopes.png`);
await go(page, 'world_5_44', 12, 12, `${out}/palace.png`);
await go(page, 'world_1_67_1', 12, 13, `${out}/tavern-upstairs.png`);
await page.close();

// Without a fixed hour the sky is the server's.
const night = await enter({});
await command(night, '/settime 22');
await command(night, '/celestial phase full');
await night.waitForFunction(() => window.atrinik.game.time.hour >= 22 && window.atrinik.game.time.lit === 1);
await go(night, 'world_2_67', 12, 12, `${out}/night.png`);
await go(night, 'world_10_67', 12, 12, `${out}/night-city.png`);
await command(night, '/celestial phase new');
await night.waitForFunction(() => window.atrinik.game.time.lit === 0);
await night.screenshot({ path: `${out}/night-new-moon.png` });
await command(night, '/celestial clear');
await night.waitForTimeout(300);
console.log('ok   the night and the moon are the server\'s');
await browser.close();
assert.deepEqual(errors, []);
console.log(`screenshots in ${out}`);
