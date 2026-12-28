/**
 * Plays with things on a local new server: a new character takes something off, drops
 * it, walks away, picks it up again with a click and wears it. All of it is there again
 * after a cut, and after the server was started anew.
 *
 *   ATRINIK_INVITE_FILE=path [ATRINIK_RESTART=command] npm run e2e:items -- [chromium|firefox|webkit] [directory for screenshots]
 *
 * The command starts the server again with the same state. It also gives the character a
 * sack, if it has none, and puts it beside an open chest with something to take, for the
 * second half of this.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import type { WebSocketRoute } from 'playwright-core';
import type { Play } from '../src/atrinik/play.ts';
import { atMost, BROWSERS, local, pageWith, screenshots, secret } from './local.ts';

const [name = 'chromium', directory = 'e2e/screenshots'] = process.argv.slice(2);
assert.ok(name in BROWSERS, `one of ${Object.keys(BROWSERS).join(', ')}`);
const { ATRINIK_INVITE_FILE: inviteFile, ATRINIK_RESTART: restart } = process.env;
assert.ok(inviteFile, 'ATRINIK_INVITE_FILE names a file with an invite code');
const letters = Array.from({ length: 8 }, () => String.fromCharCode(97 + randomInt(26))).join('');
const password = randomBytes(12).toString('hex');
const server = process.env['ATRINIK_SERVER'] ?? 'ws://127.0.0.1:13327/v1/play';
local(server);
const out = screenshots(directory);
atMost(200_000);
const ok = (what: string) => console.log(`ok - ${what}`);

const browser = await BROWSERS[name as keyof typeof BROWSERS]();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(15_000);
const errors: string[] = [];
page.on('pageerror', (error) => errors.push(error.message));
// Without WebTransport, whose connections this could not cut.
await page.addInitScript(() => { delete (window as { WebTransport?: unknown }).WebTransport; });
let link: WebSocketRoute | undefined;
await page.routeWebSocket(/\/v1\/play/, (route) => {
  local(route.url());
  route.connectToServer();
  link = route;
});
const shot = (what: string) => page.screenshot({ path: `${out}/${name}-items-${what}.png` });

try {
  await page.goto(pageWith({ backend: 'webgl2', server }));
  await page.getByRole('button', { name: 'New test server' }).click();
  await page.getByRole('button', { name: 'New account' }).click();
  for (const [field, value] of Object.entries({ account: `items ${letters}`, password, again: password, invite: readFileSync(inviteFile, 'utf8').trim() })) await secret(page, field, value);
  await page.getByRole('button', { name: 'Create account' }).click();
  // Of the peoples that have figures.
  await page.getByRole('button', { name: 'Human', exact: true }).click();
  await page.getByLabel('Character name').fill(`Items ${letters}`);
  await page.getByRole('button', { name: 'Create character' }).click();
  const inWorld = () => page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined && window.atrinik.app.stage.value === 'game' && !window.atrinik.app.lost.value && window.atrinik.app.play.value!.loading.value === '');
  await page.getByRole('listitem').getByRole('button').first().click();
  await inWorld();

  const inventory = page.getByRole('region', { name: 'Inventory' });
  const tab = (what: 'Carried' | 'Worn') => inventory.getByRole('group', { name: 'Which items' }).getByRole('button', { name: what }).click();
  const place = (what: string, holds: string) => inventory.getByRole('group', { name: 'What you wear' }).getByRole('button', { name: `${what}: ${holds}` });
  const carried = (group: string, what: string) => inventory.getByRole('group', { name: group, exact: true }).getByRole('button', { name: what });
  const near = (window: string, what: string) => page.getByRole('region', { name: window }).getByRole('group', { name: window }).getByRole('button', { name: what });
  const press = (what: string) => inventory.getByRole('button', { name: what, exact: true }).click();
  /** All that the character has, in words. */
  const has = () => page.evaluate(() => {
    const { inventory } = window.atrinik.app.play.value as unknown as Play;
    const { outfit, money, load } = inventory!;
    return JSON.stringify([
      inventory!.shelves().map(({ name, note, bags, things }) => [name, note, bags?.map((bag) => bag?.called ?? ''), things.map(({ called, isUsed }) => [called, isUsed]).sort()]),
      outfit.places.map((one) => outfit.in(one)?.called ?? ''), money!.text, load.text,
    ]);
  });
  const settled = async () => {
    for (let before = ''; ;) {
      const now = await has();
      if (now === before) return now;
      before = now;
      await page.waitForTimeout(400);
    }
  };

  await page.keyboard.press('i');
  await tab('Worn');
  await place('Armour', 'padded armour').click();
  // The server's details make the text longer, which moves the buttons.
  await inventory.getByText(/quality \d+ .* worth /).waitFor();
  await press('Take off');
  await place('Armour', 'empty').waitFor();
  await tab('Carried');
  await carried('Clothing', 'padded armour').click();
  await inventory.getByText(/quality \d+ .* worth /).waitFor();
  await shot('carried');
  await press('Drop');
  await near('Within reach', 'padded armour').waitFor();
  assert.equal(await carried('Clothing', 'padded armour').count(), 0);
  ok('something is taken off, looked at and dropped');

  await page.keyboard.press('i');
  const spot = () => page.evaluate(() => {
    const { spot: { x, y }, steps } = (window.atrinik.app.play.value as unknown as Play).world.walk;
    return { x: x / 1024, y: y / 1024, steps };
  });
  const stands = async () => {
    for (let before = -1; ;) {
      const now = await spot();
      if (now.steps === before) return now;
      before = now.steps;
      await page.waitForTimeout(300);
    }
  };
  const from = await stands();
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(700);
  await page.keyboard.up('KeyS');
  const to = await stands();
  assert.ok(Math.hypot(to.x - from.x, to.y - from.y) > 2, 'the character went away');
  await page.getByRole('region', { name: 'Within reach' }).waitFor({ state: 'detached' });
  // The things of the world have no buttons, so the pointer looks for it where it lies.
  const zoom = await page.evaluate(() => window.atrinik.game.zoom);
  const [x, y] = [640 + (from.x - to.x - (from.y - to.y)) * 24 * zoom, 360 + (from.x - to.x + from.y - to.y) * 12 * zoom];
  let found = false;
  for (const [right, down] of [0, 12, -12, 24, -24, 36, -36].flatMap((up) => [0, 12, -12, 24, -24].map((across) => [across, up] as const))) {
    await page.mouse.move(x + right, y + down);
    await page.waitForTimeout(60);
    found = (await page.locator('#hover').innerText()).includes('padded armour');
    if (!found) continue;
    await shot('on the ground');
    await page.mouse.click(x + right, y + down);
    break;
  }
  assert.ok(found, 'the pointer finds it');
  await stands();
  await page.keyboard.press('i');
  await carried('Clothing', 'padded armour').waitFor();
  assert.equal((await page.evaluate(() => (window.atrinik.app.play.value as unknown as Play).world.walk.corrections)), 0);
  ok('a click in the world walks there and picks it up');

  // The second click does what is done most.
  await carried('Clothing', 'padded armour').dblclick();
  await tab('Worn');
  await place('Armour', 'padded armour').waitFor();
  await place('Boots', 'sandals').dblclick();
  await place('Boots', 'empty').waitFor();
  await tab('Carried');
  await carried('Clothing', 'sandals').focus();
  await page.keyboard.press('Enter');
  await press('Drop');
  await near('Within reach', 'sandals').waitFor();
  await page.keyboard.press('g');
  await carried('Clothing', 'sandals').waitFor();
  ok('it is worn again, and G picks up what lies near');

  const before = await settled();
  await link!.close();
  await page.waitForFunction(() => window.atrinik.app.lost.value !== undefined);
  await inWorld();
  assert.equal(await settled(), before);
  ok('all of it is there after a cut');

  await page.setViewportSize({ width: 320, height: 640 });
  // What a refusal says is not under the inventory.
  await page.evaluate(() => { (window.atrinik.app.play.value as unknown as Play).inventory!.refused.value = { text: 'It is not there any more.' }; });
  const said = (await page.locator('.refused').boundingBox())!;
  const sheet = (await inventory.boundingBox())!;
  assert.ok(said.y + said.height <= sheet.y && said.x >= 0 && said.x + said.width <= 320, 'a refusal shows above the inventory');
  await carried('Clothing', 'sandals').click();
  await press('Wear');
  await carried('Clothing', 'sandals').waitFor({ state: 'detached' });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page is not too wide');
  await shot('narrow');
  await tab('Worn');
  const fits = async (when: string) => assert.deepEqual(await inventory.locator('.body').evaluate((body) => [body.scrollWidth - body.clientWidth, [...body.querySelectorAll('.around small')].filter((name) => name.getBoundingClientRect().width > name.parentElement!.clientWidth).map((name) => name.textContent)]), [0, []], when);
  for (const text of ['normal', 'large']) {
    await page.evaluate((size) => { document.documentElement.dataset['text'] = size; }, text);
    for (const [name, count] of [['Clothes and weapons', 17], ['Jewellery', 12]] as const) {
      await inventory.getByRole('button', { name, exact: true }).click();
      assert.equal(await inventory.getByRole('group', { name: 'What you wear' }).locator('.slot').count(), count);
      await fits(`${name} in ${text} text`);
    }
  }
  await page.evaluate(() => { delete document.documentElement.dataset['text']; });
  await page.setViewportSize({ width: 1280, height: 720 });
  ok('the inventory works on a narrow page, and all places fit in it');

  // The figure is drawn, and another picture after each turn.
  const figure = () => inventory.locator('.self canvas').evaluate((canvas) => {
    const { width, height } = canvas as HTMLCanvasElement;
    const { data } = (canvas as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, width, height);
    return new Set(new Uint32Array(data.buffer)).size > 20 ? (canvas as HTMLCanvasElement).toDataURL() : '';
  });
  const drawn = async (not: string) => {
    for (let tries = 0; tries < 50; tries += 1) {
      const now = await figure();
      if (now !== '' && now !== not) return now;
      await page.waitForTimeout(200);
    }
    throw new Error('no new picture of the character');
  };
  // What was just put on may still be on its way.
  let front = await drawn('');
  for (let before = ''; before !== front;) {
    before = front;
    await page.waitForTimeout(700);
    front = await figure();
  }
  await inventory.getByRole('button', { name: 'Turn left' }).click();
  await drawn(front);
  await inventory.getByRole('button', { name: 'Clothes and weapons' }).click();
  await tab('Carried');
  ok('the character shows in the inventory and turns');

  if (restart) {
    /** The server starts anew, and the player comes back to it. */
    const anew = async () => {
      await promisify(execFile)('bash', ['-c', restart]);
      // The new server does not know the old login any more.
      await page.getByRole('button', { name: 'Log out' }).click();
      await page.fill('[name=account]', `items ${letters}`);
      await secret(page, 'password', password);
      await page.getByRole('button', { name: 'Log in' }).last().click();
      await page.getByRole('listitem').getByRole('button').first().click();
      await inWorld();
      if (await inventory.count() === 0) await page.keyboard.press('i');
    };
    const clothes = async () => (JSON.parse(await settled()) as [unknown, string[]])[1];
    const worn = await clothes();
    await anew();
    assert.deepEqual(await clothes(), worn);
    ok('all of it is there after the server was started again');

    await carried('Materials and other things', 'sack').click();
    await inventory.getByLabel('Use it for').selectOption('Materials and other things');
    await inventory.getByRole('button', { name: 'Bag for materials and other things: sack' }).click();
    await inventory.getByRole('button', { name: 'Take out' }).click();
    await carried('Materials and other things', 'sack').click();
    await inventory.getByLabel('Use it for').selectOption('Clothing');
    await tab('Worn');
    await place('Boots', 'sandals').dblclick();
    await place('Boots', 'empty').waitFor();
    await tab('Carried');
    await inventory.getByText(/^0\.\d+ kg instead of 0\.\d+ kg$/).waitFor();
    await inventory.getByRole('button', { name: 'Bag for clothing: sack' }).waitFor();
    ok('a bag goes to a group of things and makes them lighter');

    // Some chests are locked, and what others hold can only be looked at.
    const chest = page.getByRole('region', { name: 'Chest' });
    const inside = chest.getByRole('group', { name: 'Chest' }).getByRole('button');
    let what = '';
    for (let at = 0; what === ''; at += 1) {
      assert.ok(at < await near('Within reach', 'chest').count(), 'one of the chests gives something');
      const had = await settled();
      await near('Within reach', 'chest').nth(at).dblclick();
      await settled();
      if (await inside.count() === 0) continue;
      const label = (await inside.first().getAttribute('aria-label'))!;
      await inside.first().click();
      await settled();
      await shot(`chest ${at + 1}`);
      await inside.first().dblclick();
      if (await settled() !== had) what = label;
      else await chest.getByRole('button', { name: 'Close Chest' }).click();
    }
    await carried('Clothing', 'sandals').click();
    await press('Put into chest');
    const back = chest.getByRole('group', { name: 'Chest' }).getByRole('button', { name: 'sandals' });
    await back.dblclick();
    await carried('Clothing', 'sandals').waitFor();
    await chest.getByRole('button', { name: 'Close Chest' }).click();
    await chest.waitFor({ state: 'detached' });
    ok(`a chest gives ${what}, and takes and gives back something else`);

    const all = await settled();
    assert.ok(all.includes(what) || what.includes('money'));
    await anew();
    assert.equal(await settled(), all);
    ok('and that is kept as well');
  }
  assert.deepEqual(errors, []);
} catch (error) {
  await shot('failed');
  throw error;
} finally {
  await browser.close();
}
