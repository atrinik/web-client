/**
 * Plays as somebody new would, in one browser: makes an account and a
 * character, walks, talks, joins a party, picks up, dresses, fills quick slots, casts, shops, fights, shoots, hears
 * music, and survives a lost connection.
 * Needs the same local server, gateway and page as `world.ts`. The server has the maps of regions only if
 * their files were put into its `assets/client-maps` before it started; docs/wire/regions.md says how to make them.
 * The page has music after `npm run fetch-music`.
 *
 *   npm run e2e:play -- chromium|firefox|webkit [directory for screenshots]
 */
import assert from 'node:assert/strict';
import type { WebSocketRoute } from 'playwright-core';
import { tileKey } from '../src/world/map.ts';
import { atMost, begin, BROWSERS, command, go, local, point, screenshots } from './local.ts';

const name = (process.argv[2] ?? 'chromium') as keyof typeof BROWSERS;
assert.ok(Object.hasOwn(BROWSERS, name), `no such browser: ${name}`);
const out = screenshots(process.argv[3] ?? 'e2e/screenshots');
atMost(180_000, name);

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
// What the page plays is in no document, so the run keeps track of it.
await page.addInitScript(() => {
  const all: HTMLAudioElement[] = Object.assign(window, { sounds: [] as HTMLAudioElement[] }).sounds;
  const { play } = HTMLMediaElement.prototype;
  HTMLMediaElement.prototype.play = function (this: HTMLAudioElement) {
    if (!all.includes(this)) all.push(this);
    return play.call(this);
  };
});
let link: WebSocketRoute | undefined;
let links = 0;
await page.routeWebSocket(/\/v1\/connect/, (route) => {
  local(route.url());
  route.connectToServer();
  link = route;
  links += 1;
});
const shot = (what: string) => page.screenshot({ path: `${out}/${name}-${what}.png` });
const log = page.getByRole('log');
try {
  await begin(page, account, password, character);
  await page.waitForTimeout(1500);
  await shot('start');
  ok('a new account and a new character enter the world');

  const time = () => page.evaluate(() => ({ sky: window.atrinik.game.time.hour, clock: (window.atrinik.app.play.value!.clock.read(performance.now())! / 3600) % 24 }));
  const { sky, clock } = await time();
  assert.ok(Math.min(Math.abs(sky - clock), 24 - Math.abs(sky - clock)) < 0.1, `the sky is at ${sky} and the server's clock at ${clock}`);
  await page.waitForFunction((before) => window.atrinik.game.time.hour !== before, sky);
  ok('the sky follows the time of the server');

  await command(page, '/tgm');
  await log.getByText('Toggled god mode on.').waitFor();
  await go(page, 'world_7_57', 12, 12);
  await page.keyboard.down('ArrowUp');
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(() => window.atrinik.game.state!.info.path.endsWith('world_7_56'));
  await page.keyboard.up('ArrowRight');
  await page.keyboard.up('ArrowUp');
  ok('keys walk across the edge of a map');

  const zoom = () => page.evaluate(() => window.atrinik.game.zoom);
  const size = await zoom();
  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, -100);
  await page.waitForFunction((before) => window.atrinik.game.zoom === before + 1, size);
  await page.mouse.wheel(0, 100);
  await page.waitForFunction((before) => window.atrinik.game.zoom === before, size);
  ok('the wheel changes the size of the world');

  await page.keyboard.press('Enter');
  await page.keyboard.type(`good day from ${letters}`);
  await page.keyboard.press('Enter');
  await log.getByText(`good day from ${letters}`).waitFor();
  await page.keyboard.press('Escape');
  ok('what is said shows in the log');

  // Somebody else, who joins with a password, is cut off, and comes back into the party.
  const other = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  other.setDefaultTimeout(12_000);
  other.on('pageerror', (error) => errors.push(error.message));
  let otherLink: WebSocketRoute | undefined;
  await other.routeWebSocket(/\/v1\/connect/, (route) => {
    local(route.url());
    route.connectToServer();
    otherLink = route;
  });
  const friend = `F${letters}`;
  await begin(other, `f2e${letters}`, password, friend);
  const party = `Friends of ${letters}`;
  await page.keyboard.press('p');
  await page.getByLabel('Name of a new party').fill(party);
  await page.getByRole('button', { name: 'Form' }).click();
  const [mine, its] = [page, other].map((one) => one.getByRole('region', { name: party })) as [ReturnType<typeof page.locator>, ReturnType<typeof page.locator>];
  await mine.getByText('leads the party').waitFor();
  await mine.getByLabel(/^New password/).fill('open 123');
  await mine.getByRole('button', { name: 'Set' }).click();
  await log.getByText("changed to 'open 123'").waitFor();
  await other.keyboard.press('p');
  await other.getByRole('button', { name: `Join ${party}` }).click();
  await other.getByLabel(`Password of ${party}`).fill('open 123');
  await other.getByRole('button', { name: 'Join', exact: true }).click();
  await its.getByText('What the party kills: anyone may take it.').waitFor();
  const [beside, besideOther] = [page, other].map((one) => one.getByRole('region', { name: 'Your party' })) as [ReturnType<typeof page.locator>, ReturnType<typeof page.locator>];
  await beside.getByRole('meter', { name: `Health of ${friend}` }).waitFor();
  await besideOther.getByRole('meter', { name: `Mana of ${character}` }).waitFor();
  await mine.getByLabel('What the party kills').selectOption('split');
  await its.getByText('What the party kills: shared out in turn').waitFor();
  await shot('party');
  await other.screenshot({ path: `${out}/${name}-party-other.png` });
  await otherLink!.close({ code: 3001, reason: 'the run cut it' });
  await beside.waitFor({ state: 'detached' });
  await beside.getByRole('button', { name: friend }).waitFor();
  await its.getByRole('button', { name: `Write to ${character}` }).waitFor();
  const bothSplit = () => Promise.all([page, other].map((one) => one.waitForFunction(() => window.atrinik!.app.play.value!.party.loot.value === 'split')));
  await bothSplit();
  // A deployment cuts off everybody, and so ends the party.
  await Promise.all([link!, otherLink!].map((one) => one.close({ code: 3001, reason: 'the run cut it' })));
  // The second cut so soon is not mended by itself.
  await other.getByRole('button', { name: 'Reconnect now' }).click();
  // The server lets only a few log in at once, so coming back can take more than one try.
  const slowly = { timeout: 40_000 };
  await other.getByRole('button', { name: 'Reconnect now' }).waitFor({ ...slowly, state: 'detached' });
  await Promise.all([beside.getByRole('button', { name: friend }).waitFor(slowly), besideOther.getByRole('button', { name: character }).waitFor(slowly)]);
  // Whoever was back first leads now, with the rule from before.
  await Promise.all([mine, its].map((one) => one.getByText('leads the party').waitFor()));
  await bothSplit();
  if (await its.getByRole('button', { name: `Let ${character} lead` }).isVisible()) await its.getByRole('button', { name: `Let ${character} lead` }).click();
  await mine.getByRole('button', { name: `Remove ${friend}` }).click();
  await mine.getByRole('button', { name: `Really remove ${friend}` }).click();
  await other.getByLabel('Name of a new party').waitFor();
  // It has its password again.
  await other.getByRole('button', { name: `Join ${party}` }).click();
  await other.getByLabel(`Password of ${party}`).waitFor();
  // Also when the oldest messages are dropped for new ones.
  await page.evaluate(async () => {
    const play = window.atrinik!.app.play.value!;
    for (let at = 0; at < 340; at += 1) {
      play.note(`Note ${at} ${'that is long enough for more than one line '.repeat(at % 4)}`);
      if (at > 290) await new Promise((done) => setTimeout(done, 20));
    }
  });
  for (const one of [page, other]) {
    const behind = await one.getByRole('log').locator('ol').evaluate((list) => list.scrollHeight - list.scrollTop - list.clientHeight);
    assert.ok(behind < 24, `the messages stopped ${behind} pixels before the last one`);
  }
  await other.close();
  await mine.getByRole('button', { name: 'Leave the party' }).click();
  await page.getByLabel('Name of a new party').waitFor();
  await page.keyboard.press('p');
  ok('a party is formed, joined with a password, found again after cuts, and left');

  await go(page, 'world_1_68', 12, 12);
  // The middle of the round map is the player.
  const drawn = () => page.locator('.minimap canvas').evaluate((canvas: HTMLCanvasElement) => {
    const { data, width } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const at = (x: number, y: number) => [...data.slice((Math.round(y * width) * width + Math.round(x * width)) * 4).slice(0, 4)];
    return { self: at(0.5, 0.5), beside: at(0.5, 0.58), unseen: at(0.18, 0.18) };
  });
  const small = await drawn();
  assert.deepEqual([small.self, small.beside[3], small.unseen[3]], [[255, 255, 255, 255], 255, 0]);
  await page.getByRole('button', { name: 'Open the map' }).click();
  const region = page.getByRole('region', { name: 'The Strakewood Island' });
  const sheet = region.getByRole('img');
  // How much of the picture shows.
  const shown = () => sheet.evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let at = 3; at < data.length; at += 4) if (data[at]) count += 1;
    return count / (data.length / 4);
  });
  // Until the picture is there, the window shows what was seen of the place.
  await region.getByRole('button', { name: 'Region', exact: true }).click();
  const missing = region.getByText('This server has no map of');
  await page.waitForFunction(() => !document.querySelector('.region [role=status]')?.textContent?.startsWith('Loading'));
  if (await missing.isVisible()) console.warn(`${name}: the server has no maps of regions, so only the notice was tested`);
  else {
    let part = 0;
    for (const until = Date.now() + 8000; part === 0 && Date.now() < until;) {
      await page.waitForTimeout(250);
      part = await shown();
    }
    assert.ok(part > 0.005 && part < 0.3, `${part} of the map shows, for one place seen`);
    assert.doesNotMatch((await sheet.getAttribute('aria-label'))!, /Fort Ghzal/, 'a place never seen');
    await shot('map');
    await command(page, '/create region_map name strakewood_island');
    await page.waitForFunction(() => document.querySelector('.region canvas')!.getAttribute('aria-label')!.includes('Fort Ghzal'));
    let all = 0;
    for (const until = Date.now() + 8000; all <= 0.6 && Date.now() < until;) {
      await page.waitForTimeout(100);
      all = await shown();
    }
    assert.ok(all > 0.6, `the item shows all of the region, not ${all}`);
  }
  await page.keyboard.press('m');
  await region.waitFor({ state: 'detached' });
  ok('the maps show what has been seen, and the item of a region all of it');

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

  // Behind the near wall of a room, seen from its middle.
  const behind = pick([9, 10, 8]);
  await go(page, 'world_4_53', behind, 15);
  await command(page, '/create buckler');
  await page.keyboard.press('i');
  const shield = page.getByRole('group', { name: 'Your items' }).getByRole('button', { name: /buckler/ });
  await shield.click();
  await page.getByRole('button', { name: 'Drop' }).click();
  await shield.waitFor({ state: 'detached' });
  await page.keyboard.press('i');
  await go(page, 'world_4_53', 11, 12);
  await page.waitForFunction((x) => {
    const { game } = window.atrinik;
    const { position, player } = game.state!;
    return [...game.scene!.lying()].some(({ id, ...at }) => at.x - player.x + position[0] === x && at.y - player.y + position[1] === 15 && game.world!.get(id)?.showThrough);
  }, behind);
  await shot('behind-a-wall');
  ok('a thing behind a wall shows through it');

  for (const what of ['30 arrow', 'torch', 'buckler', 'bow_short', 'ring_generic title "of One" str 1', 'ring_generic title "of Two" str 1', 'ring_generic title "of Three" con 1']) await command(page, `/create ${what}`);
  await page.keyboard.press('i');
  const pack = page.getByRole('group', { name: 'Your items' });
  await pack.getByRole('button', { name: /of Three/ }).waitFor();
  const kinds = async () => (await pack.getByRole('button').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')!))).flatMap((one) => /of (?:One|Two|Three)|sword|buckler|short bow/.exec(one) ?? []);
  const sort = page.getByRole('button', { name: 'Sort by kind' });
  const came = await kinds();
  await sort.click();
  assert.deepEqual(await kinds(), ['sword', 'short bow', 'buckler', 'of One', 'of Three', 'of Two']);
  await sort.click();
  assert.deepEqual(await kinds(), came);
  ok('the inventory is sorted by kind, and back');
  await page.getByRole('button', { name: 'Worn', exact: true }).click();
  const places = page.getByRole('group', { name: 'What you wear' });
  const still = () => page.waitForFunction(() => !window.atrinik.app.play.value!.inventory.outfit.change.value);
  const wear = async (place: string, what: RegExp) => {
    await places.getByRole('button', { name: `${place}:` }).click();
    await page.getByRole('group', { name: `For ${place}` }).getByRole('button', { name: what }).first().click();
    await still();
    // Clicked twice; the second click comes after the server's answer, and must not hit what is there by then.
    const button = page.getByRole('button', { name: /^(Wear|Ready|Light)$/ });
    await button.scrollIntoViewIfNeeded();
    const { x, y, width, height } = (await button.boundingBox())!;
    await page.mouse.click(x + width / 2, y + height / 2);
    await page.waitForTimeout(250);
    const now = await page.locator('.details button.primary').boundingBox();
    assert.deepEqual([now!.x, now!.y], [x, y], 'the button stays where it is when the thing is on');
    await page.mouse.click(x + width / 2, y + height / 2);
  };
  const holds = (place: string, what: string) => places.getByRole('button', { name: new RegExp(`^${place}: .*${what}`) }).waitFor();
  // It may be night when the run comes to the enemies.
  await wear('Light', /torch/);
  await holds('Light', 'torch');
  await wear('Shield', /buckler/);
  await holds('Shield', 'buckler');
  const rings = () => places.getByRole('button', { name: / ring:/ }).evaluateAll((all) => all.map((one) => /of (\w+)/.exec(one.getAttribute('aria-label')!)?.[1]));
  const off = (what: string) => page.getByRole('group', { name: /^For .* ring$/ }).getByRole('button', { name: what }).waitFor();
  await wear('Left ring', /of One/);
  await holds('Left ring', 'of One');
  await wear('Right ring', /of Two/);
  await holds('(Left|Right) ring', 'of Two');
  const [, left] = await rings();
  await wear('Left ring', /of Three/);
  await holds('(Left|Right) ring', 'of Three');
  await off(`of ${left}`);
  const [right] = await rings();
  await wear('Right ring', new RegExp(`of ${left}`));
  await holds('(Left|Right) ring', `of ${left}`);
  await off(`of ${right}`);
  await wear('Ranged', /bow/);
  await holds('Ranged', 'bow');
  await wear('Ammunition', /arrow/);
  await holds('Ammunition', 'arrow');
  await places.getByRole('button', { name: 'Shield:' }).click();
  await page.getByText(/buckler gives nothing while you have the .*bow ready/).waitFor();
  await shot('worn');
  await still();
  await page.getByRole('button', { name: 'Take off' }).click();
  await places.getByRole('button', { name: 'Shield: empty' }).waitFor();
  // From here, too, a thing can be dragged into a quick slot, and out of it again.
  const slots = page.getByRole('group', { name: 'Quick slots' });
  const sixth = slots.getByRole('button', { name: 'Empty quick slot 6' });
  await page.getByRole('group', { name: 'For Shield' }).getByRole('button', { name: /buckler/ }).first().dragTo(sixth);
  const { x: x6, y: y6, width: w6, height: h6 } = (await slots.getByRole('button', { name: /buckler, quick slot 6/ }).boundingBox())!;
  await page.mouse.move(x6 + w6 / 2, y6 + h6 / 2);
  await page.mouse.down();
  await page.mouse.move(x6 + w6 / 2, y6 - 120, { steps: 4 });
  await page.mouse.up();
  await sixth.waitFor();
  // A button whose label changes keeps the focus, so the same key turns it back.
  await page.getByRole('group', { name: 'Which items' }).getByRole('button', { name: 'All' }).click();
  await pack.getByRole('button', { name: /buckler/ }).first().click();
  await page.getByRole('button', { name: 'Lock', exact: true }).focus();
  for (const label of ['Unlock', 'Lock']) {
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: label, exact: true }).waitFor();
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).innerText), label, 'the focus stays on the button');
  }
  await page.keyboard.press('i');
  ok('things are worn in their places, and either ring is replaced');

  const effects = page.getByRole('region', { name: 'Effects' });
  await command(page, '/create slowness applied 1');
  await effects.getByRole('button', { name: 'slowness' }).click();
  await effects.getByText(/^\d+ s left$/).waitFor();
  await effects.getByText('Your movement speed is decreased.').waitFor();
  await command(page, '/create spell_strength_self');
  await page.keyboard.press('k');
  await page.getByRole('button', { name: 'strength self' }).click();
  await page.getByRole('button', { name: 'Cast', exact: true }).click();
  await page.locator('.skills .cooling').first().waitFor();
  await effects.getByRole('button', { name: 'strength self' }).waitFor();
  const waiting = await page.evaluate(() => window.atrinik.app.play.value!.cooldown.value!.seconds);
  assert.ok(waiting > 1 && waiting < 2, `a spell makes the player wait ${waiting} s`);
  await shot('effects');
  await page.waitForFunction(() => !document.querySelector('.cooling'));
  await page.keyboard.press('k');
  await effects.getByRole('button', { name: 'slowness' }).waitFor({ state: 'detached', timeout: 15_000 });
  ok('effects come with their time and go, and a spell starts the cooldown');

  // A key that shoots or casts names nobody and nothing that a click there would not.
  for (const [x, y] of [[300, 200], [640, 150], [900, 260], [420, 420], [760, 330], [700, 500]] as const) {
    await page.mouse.move(x, y);
    const [pointed, clicked] = await page.evaluate(([x, y]) => {
      const { game } = window.atrinik;
      return [game.pointed()?.placed, game.pick(x, y).placed].map((one) => one && [one.id, one.level, one.x, one.y]);
    }, [x, y] as const);
    assert.deepEqual(pointed, clicked);
  }
  await page.getByRole('group', { name: 'Quick slots' }).hover();
  assert.equal(await page.evaluate(() => window.atrinik.game.pointed()), undefined, 'over a window it is nowhere in the world');
  // Of two presses in a row the second comes too early and does nothing. The town allows no harmful magic.
  await command(page, '/create spell_minor_healing');
  await page.keyboard.press('k');
  const spells = page.getByRole('region', { name: 'Skills and spells' });
  await spells.getByRole('button', { name: /^Minor healing ?\d+ mana ?Restoration$/ }).click();
  await spells.getByText('on a friend you have targeted, or yourself').waitFor();
  const quick = page.getByRole('group', { name: 'Quick slots' });
  await spells.getByRole('button', { name: 'minor healing' }).dragTo(quick.getByRole('button', { name: 'Empty quick slot 3' }));
  const heal = quick.getByRole('button', { name: 'minor healing, quick slot 3', exact: true });
  await heal.waitFor();
  await shot('spells');
  await spells.getByRole('button', { name: 'Skills', exact: true }).click();
  await spells.getByRole('list', { name: 'Skills to use' }).getByRole('button', { name: /^Find traps/i }).click();
  await spells.getByRole('button', { name: 'Use', exact: true }).waitFor();
  await shot('skills');
  await page.keyboard.press('k');
  const cast = () => page.evaluate(() => window.atrinik.app.play.value!.cooldown.value?.since ?? 0);
  const once = await cast();
  await page.keyboard.press('3');
  await page.waitForFunction((since) => (window.atrinik.app.play.value!.cooldown.value?.since ?? 0) > since, once);
  const twice = await cast();
  await page.waitForTimeout(300); // Sooner would be a double tap.
  await page.keyboard.press('3');
  await page.waitForFunction(() => { const { since, seconds } = window.atrinik.app.play.value!.cooldown.value!; return performance.now() > since + seconds * 1000 + 500; });
  assert.equal(await cast(), twice, 'neither at once nor later');
  assert.equal(await log.getByText('still recovering').count(), 0, 'and no word of it');
  // Another row and back, and into another slot.
  await page.keyboard.press('Shift+Digit2');
  await quick.getByRole('button', { name: 'Empty quick slot 9' }).waitFor();
  await quick.getByRole('button', { name: 'Row before' }).click();
  await heal.dragTo(quick.getByRole('button', { name: 'Empty quick slot 5' }));
  await quick.getByRole('button', { name: 'minor healing, quick slot 5' }).waitFor();
  // Taken out and put back: that is not a click.
  const box = (await quick.getByRole('button', { name: 'minor healing, quick slot 5' }).boundingBox())!;
  const [x5, y5] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x5, y5);
  await page.mouse.down();
  await page.mouse.move(x5, y5 - 120, { steps: 4 });
  await page.mouse.move(x5, y5, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  assert.equal(await cast(), twice, 'putting it back does not cast');
  ok('a spell is dragged into a quick slot, and an early press does nothing');

  // A bank and a farmer's stall as they are in the game, not made for the test.
  const talk = async (whom: string) => {
    await page.keyboard.press('y');
    await page.getByRole('region', { name: 'Target' }).getByText(whom).waitFor();
    await page.keyboard.press('t');
    const talking = page.getByRole('region', { name: whom, exact: true });
    await talking.waitFor();
    return talking;
  };
  await command(page, '/create 50 silvercoin');
  await go(page, 'world_0_67', 13, 17);
  const teller = await talk('Fallain');
  await teller.getByRole('button', { name: "I'd like to make a deposit." }).click();
  await teller.getByLabel('Your answer').fill('20 silver');
  await teller.getByRole('button', { name: 'Send' }).click();
  await teller.getByText('Your new balance is 20 silver coins.').waitFor();
  await teller.getByRole('button', { name: "I'd like to make a withdrawal." }).click();
  await teller.getByLabel('Your answer').fill('5 silver');
  await page.keyboard.press('Enter');
  await teller.getByText('Your new balance is 15 silver coins.').waitFor();
  await shot('bank');
  await go(page, 'world_4_47', 11, 21);
  const farmer = await talk('farmer');
  await farmer.getByRole('button', { name: 'Red apple' }).click();
  await farmer.getByText('How many do you want to purchase?').waitFor();
  await farmer.getByRole('button', { name: 'Five', exact: true }).click();
  await farmer.getByText('Pleasure doing business with you!').waitFor();
  await shot('merchant');
  await page.keyboard.press('Escape');
  await page.keyboard.press('i');
  await page.getByRole('region', { name: 'Inventory' }).getByRole('button', { name: /^5 red apples/ }).waitFor();
  await page.keyboard.press('i');
  ok('money goes to the bank and back, and buys apples from a merchant');

  // A creature appears where the player stands. From three squares away there is time to choose it before it bites,
  // which would make the server start the fight by itself.
  // Two share a map, so they fight different creatures.
  const [open, x, y, kind, enemy] = pick([
    ['world_6_58', 5, 19, 'kobold', 'kobold'], ['world_7_58', 5, 12, 'rat_a', 'big rat'], ['world_6_58', 5, 12, 'rat_a', 'big rat'],
  ] as const);
  await go(page, open, x, y);
  await command(page, `/create ${kind}`);
  await command(page, `/tpto /shattered_islands/${open} ${x} ${y + 3}`);
  const target = page.getByRole('region', { name: 'Target' }).getByText(enemy);
  const attack = page.getByRole('button', { name: 'Attack', exact: true });
  const beaten = log.getByText(`You killed ${enemy}.`).first();
  let attacked = false;
  // One that gets out of sight or reach is no longer the target, so choose and attack again as a player would.
  for (const until = Date.now() + 40_000; Date.now() < until && !(await beaten.isVisible());) {
    if (await target.isVisible()) {
      assert.ok(attacked || (await page.getByRole('button', { name: 'Peaceful' }).isVisible()), 'the fight began by itself');
      attacked = await attack.click({ timeout: 1000 }).then(() => true, () => attacked);
      await page.waitForTimeout(2000);
    } else {
      await page.keyboard.press('x');
      await page.waitForTimeout(200);
    }
  }
  assert.ok(attacked, `no ${enemy} to attack`);
  assert.ok(await beaten.isVisible(), `the ${enemy} was not beaten`);
  await shot('fight');
  ok('an enemy is targeted, attacked and beaten');

  const arrows = () => page.evaluate(() => window.atrinik.app.play.value!.items.own.filter(({ name }) => /arrow/.test(name)).reduce((sum, { count }) => sum + count, 0));
  assert.equal(await arrows(), 30);
  // The sword slashes, so a hit that pierces is an arrow's.
  const pierced = log.getByText(new RegExp(`^You hit ${enemy} for .* with pierce`)).first();
  await page.getByRole('button', { name: 'Fighting' }).click();
  await page.getByRole('button', { name: 'Peaceful' }).waitFor();
  for (let left = 4; left > 0 && !(await pierced.isVisible()); left--) {
    await go(page, open, x, y);
    await command(page, `/create ${kind}`);
    await command(page, `/tpto /shattered_islands/${open} ${x} ${y + 5}`);
    await page.waitForTimeout(500);
    for (let shots = 10; shots > 0 && !(await pierced.isVisible()); shots--) {
      // A right-click only chooses it, and the key shoots at whoever is under the pointer.
      const at = await point(page, 'creature').catch(() => undefined);
      if (!at) break;
      await page.mouse.click(at.x, at.y, { button: 'right' });
      // It may have walked on in the meantime.
      if (!(await target.waitFor({ timeout: 1000 }).then(() => true, () => false))) continue;
      assert.ok(await page.getByRole('button', { name: 'Peaceful' }).isVisible(), 'a right-click starts no fight');
      await page.keyboard.press('r');
      await page.waitForTimeout(900);
    }
  }
  assert.ok(await pierced.isVisible(), `no arrow hit the ${enemy}`);
  assert.ok((await arrows()) < 30, 'arrows are used up');
  await shot('shooting');
  ok('an arrow hits an enemy');

  await go(page, 'world_1_67', 16, 18);
  const stairs = await point(page, 'exit');
  await page.mouse.click(stairs.x, stairs.y);
  await page.waitForFunction(() => window.atrinik.game.state!.info.path.endsWith('world_1_67_1'));
  await shot('upstairs');
  // The map of a floor that the region's picture does not show is what was seen of it, with the way back.
  await page.keyboard.press('m');
  const floor = page.getByRole('region', { name: 'The Strakewood Island' });
  await floor.getByRole('img', { name: /^What you have seen of this place\. Ways out: [1-9]/ }).waitFor();
  await shot('floor');
  const own = await page.evaluate(() => {
    const { chart, map } = window.atrinik.app.play.value!;
    return [...chart.tiles(map.value!)].length;
  });
  assert.ok(own > 5 && own < 600, `${own} tiles seen`);
  await floor.getByRole('button', { name: 'Region', exact: true }).click();
  await floor.getByRole('img', { name: /^Map of/ }).waitFor();
  await page.keyboard.press('m');
  await floor.waitFor({ state: 'detached' });
  ok('the map of a floor shows what was seen there and the stairs');
  ok('a click on stairs climbs them');

  const [room, roomX, roomY] = pick([['eld_woods_island/hemlock_cave/hemlock_cave_0202', 12, 12], ['world_4_53', 19, 6], ['world_4_53', 12, 12]] as const);
  await go(page, room, roomX, roomY);
  const door = await point(page, 'door');
  await page.mouse.click(door.x, door.y);
  // The picture of an open door follows that of the closed one, and the player can stand in it.
  await page.waitForFunction(([x, y, key, closed]) => {
    const { player, levels } = window.atrinik.game.state!;
    const tile = levels.get(player.level)!.get(key);
    return Math.max(Math.abs(player.x - x), Math.abs(player.y - y)) <= 1 && [...tile!.objects.values()].some((one) => one.door && one.face === closed + 1);
  }, [...door.at, tileKey(...door.at), door.face] as const);
  await shot('door');
  ok('a click on a door walks there and opens it');

  await go(page, 'world_1_68', 12, 12);
  const sounds = () => page.evaluate(() => (window as unknown as { sounds: HTMLAudioElement[] }).sounds.map(({ paused, currentTime }) => ({ paused, currentTime })));
  assert.deepEqual(await sounds(), [], 'nothing is heard before the player asks for it');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('checkbox', { name: 'Music' }).check();
  await page.getByText(/^Town folk\. .*CC/).waitFor();
  await page.getByRole('slider', { name: 'Music volume' }).waitFor();
  await page.waitForFunction(() => (window as unknown as { sounds: HTMLAudioElement[] }).sounds[0]!.currentTime > 0.5);
  await shot('music');
  // The music of the forest is not free to share.
  await go(page, 'world_6_58', 5, 19);
  await page.getByText('Nothing plays in this place.').waitFor();
  await page.waitForFunction(() => (window as unknown as { sounds: HTMLAudioElement[] }).sounds[0]!.paused);
  await go(page, 'world_1_68', 12, 12);
  await page.waitForFunction(() => !(window as unknown as { sounds: HTMLAudioElement[] }).sounds[0]!.paused);
  await page.getByRole('checkbox', { name: 'Music' }).uncheck();
  await page.waitForFunction(() => (window as unknown as { sounds: HTMLAudioElement[] }).sounds.every(({ paused }) => paused));
  assert.equal((await sounds()).length, 1);
  await page.keyboard.press('Escape');
  ok('the music of a place plays when it is turned on, and stops where there is none');

  const connections = links;
  // Browsers let a page close with 3000 to 4999 only; another code would leave the real connection open.
  await link!.close({ code: 3001, reason: 'the run cut it' });
  await page.getByRole('alertdialog', { name: 'Connection lost' }).waitFor();
  await shot('lost');
  await page.getByRole('alertdialog').waitFor({ state: 'detached', timeout: 20_000 });
  assert.equal(links, connections + 1);
  await page.waitForFunction(() => window.atrinik.game.state?.info.path.endsWith('/world_1_68'));
  await page.keyboard.press('i');
  await carried.first().waitFor();
  ok('a lost connection comes back by itself, with the weapon still carried');

  await browser.close();
} catch (error) {
  await shot('failed').catch(() => {});
  // The second player, while there is one.
  await browser.contexts()[1]?.pages()[0]?.screenshot({ path: `${out}/${name}-failed-other.png` }).catch(() => {});
  const states = browser.contexts().flatMap((context) => context.pages()).map((one) => one.evaluate(() => {
    const { stage, error: wrong, lost } = window.atrinik!.app;
    return [stage.value, wrong.value, lost.value?.reason];
  }).catch(String));
  console.error(errors, await Promise.all(states));
  await browser.close();
  // The browser's own messages can quote what was typed.
  throw new Error(`${name}: ${String((error as Error).stack ?? error).replaceAll(password, '(password)')}`);
}
assert.deepEqual(errors, []);
