/**
 * Plays on a local new server, set up as the README says: two players make accounts
 * with an invite code and characters, one of them with the keyboard alone and on a
 * narrow page. They wait for the town, walk with keys, the mouse and clicks, meet, see
 * each other's names, open the windows there are, come back after a cut, and change
 * characters. If server and browser have WebTransport, it starts with that, and comes
 * back over a WebSocket as well.
 *
 *   ATRINIK_INVITE_FILE=path npm run e2e:new -- [chromium|firefox|webkit] [directory for screenshots]
 *
 * The file has a code for at least two accounts. On a server without a list of
 * characters, two accounts with the same password take its place:
 *
 *   ATRINIK_NAME=someone ATRINIK_OTHER_NAME=friend ATRINIK_PASSWORD_FILE=path npm run e2e:new -- …
 */
import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { decodeClient, encodeServer, Refused_Reason } from '@atrinik/play-protocol';
import type { Page, WebSocketRoute } from 'playwright-core';
import type { Play } from '../src/atrinik/play.ts';
import { atMost, BROWSERS, local, pageWith, screenshots, secret } from './local.ts';

const [name = 'chromium', directory = 'e2e/screenshots'] = process.argv.slice(2);
assert.ok(name in BROWSERS, `one of ${Object.keys(BROWSERS).join(', ')}`);
const { ATRINIK_INVITE_FILE: inviteFile, ATRINIK_PASSWORD_FILE: file } = process.env;
const letters = Array.from({ length: 8 }, () => String.fromCharCode(97 + randomInt(26))).join('');
const [account, friend] = inviteFile ? [`one ${letters}`, `two ${letters}`] : [process.env['ATRINIK_NAME'], process.env['ATRINIK_OTHER_NAME']];
assert.ok(inviteFile || (account && friend && file), 'ATRINIK_INVITE_FILE names a file with an invite code, or ATRINIK_NAME, ATRINIK_OTHER_NAME and ATRINIK_PASSWORD_FILE two accounts and the file with their password');
const invite = inviteFile && readFileSync(inviteFile, 'utf8').trim();
assert.ok(invite !== '', 'there is a code in ATRINIK_INVITE_FILE');
const password = invite ? randomBytes(12).toString('hex') : readFileSync(file!, 'utf8').trim();
/** The characters of the two players, and one more of the first. */
const [hero, other, spare] = [`Hero ${letters}`, `Other ${letters}`, `Spare ${letters}`];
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
/** What was fetched for the world, by kind, with the bytes that came over the wire. */
const fetched = { pieces: [0, 0], pictures: [0, 0], lists: [0, 0] };
const sizes: Promise<unknown>[] = [];
page.on('requestfinished', (request) => {
  const path = new URL(request.url()).pathname;
  const kind = path.includes('/v1/pieces/') ? 'pieces' : /\/art\/.*\.(webp|png)$/.test(path) ? 'pictures' : /\/art\/.*\.json$/.test(path) ? 'lists' : undefined;
  if (kind) sizes.push(request.sizes().then(({ responseBodySize }) => {
    fetched[kind][0]! += 1;
    fetched[kind][1]! += responseBodySize;
  }));
});
let link: WebSocketRoute | undefined;
let links = 0;
/** Answers a message in place of the server, or does not. */
let answers: ((message: Uint8Array) => boolean) | undefined;
const sent: string[] = [];
await page.routeWebSocket(/\/v1\/play/, (route) => {
  local(route.url());
  const there = route.connectToServer();
  route.onMessage((message) => {
    sent.push(Buffer.from(message).toString('latin1'));
    if (!answers?.(Buffer.from(message))) there.send(message);
  });
  [link, links] = [route, links + 1];
});
/** What the page's side of WebTransport is asked for. */
interface Lines { open: WebTransport[]; sent: string[]; blocked: boolean }
const lines = () => page.evaluate(() => {
  const { open, sent } = (window as unknown as { lines: Lines }).lines;
  return { count: open.length, sent };
});
await page.addInitScript(() => {
  const lines: Lines = { open: [], sent: [], blocked: false };
  Object.assign(window, { lines });
  if (!('WebTransport' in window)) return;
  const Native = window.WebTransport;
  window.WebTransport = class extends Native {
    constructor(url: string | URL, options?: WebTransportOptions) {
      // Nobody answers there.
      super(lines.blocked ? 'https://127.0.0.1:9/' : url, options);
      lines.open.push(this);
    }
    override async createBidirectionalStream(): Promise<WebTransportBidirectionalStream> {
      const stream = await super.createBidirectionalStream();
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>({
        transform(bytes, on) {
          lines.sent.push(String.fromCharCode(...bytes));
          on.enqueue(bytes);
        },
      });
      void readable.pipeTo(stream.writable as WritableStream<Uint8Array>).catch(() => {});
      return { readable: stream.readable, writable } as unknown as WebTransportBidirectionalStream;
    }
  };
});
const shot = (what: string) => page.screenshot({ path: `${out}/${name}-new-${what}.png` });
const inTown = (of = page) => of.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined && window.atrinik.app.stage.value === 'game' && !window.atrinik.app.lost.value && window.atrinik.app.play.value!.loading.value === '');
/** The page of the other player. */
let second: Page | undefined;

try {
  await page.goto(pageWith({ backend: 'webgl2', server }));
  await page.getByRole('button', { name: 'New test server' }).click();
  /** Nothing sticks out at the sides. */
  const fits = async (of: Page) => assert.ok(await of.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page is not too wide');
  const register = async (code: string, who = account!) => {
    await page.fill('[name=account]', who);
    await secret(page, 'password', password);
    await secret(page, 'again', password);
    await secret(page, 'invite', code);
    await page.getByRole('button', { name: 'Create account' }).click();
  };
  if (invite) {
    await page.getByRole('button', { name: 'New account' }).click();
    await register('0000-0000-0000-0000');
    await page.getByRole('alert').filter({ hasText: 'This invite code does not work.' }).waitFor();
    await register(invite);
    await page.getByRole('heading', { name: 'New character' }).waitFor();
    await page.getByRole('button', { name: 'Log out' }).click();
    ok('an invite code makes an account, and a wrong one does not');
  }
  const logIn = async (word: string, of = page, who = account!) => {
    await of.fill('[name=account]', who);
    await secret(of, 'password', word);
    await of.getByRole('button', { name: 'Log in' }).last().click();
  };
  const isTransport = await page.evaluate(async (from) => 'WebTransport' in window && 'webtransport' in await (await fetch(from)).json(), new URL('info', server.replace(/^ws/, 'http')).href);
  await logIn(`${password}x`);
  await page.getByText('The name or the password is wrong.').waitFor();
  ok('a wrong password is refused');

  const make = async (who: string, look: string) => {
    await page.getByRole('group', { name: 'Race' }).getByRole('button').first().click();
    await page.getByRole('group', { name: 'Gender' }).getByRole('button', { name: look, exact: true }).click();
    await page.getByLabel('Character name').fill(who);
    await page.getByRole('button', { name: 'Create character' }).click();
  };
  const choice = (who: string, of = page) => of.getByRole('listitem').getByRole('button', { name: who });
  if (invite) {
    await logIn(password);
    await make('No', 'Female');
    await page.getByRole('alert').filter({ hasText: '4 to 20 letters' }).waitFor();
    await make(hero, 'Female');
    await choice(hero).waitFor();
    await page.getByRole('button', { name: 'New character' }).click();
    await make(hero, 'Male');
    await page.getByRole('alert').filter({ hasText: 'already has this name' }).waitFor();
    await make(spare, 'Male');
    await choice(spare).waitFor();
    await shot('characters');
    // The list is there again after a cut, without the login.
    const all = async () => links + (await lines()).count;
    const had = await all();
    if (links > 0) await link!.close();
    else await page.evaluate(() => (window as unknown as { lines: Lines }).lines.open.at(-1)!.close());
    for (let tries = 0; await all() === had; tries += 1) {
      assert.ok(tries < 200, 'the page connects again');
      await page.waitForTimeout(50);
    }
    await page.waitForFunction(() => window.atrinik.app.busy.value === '');
    assert.equal(await page.getByRole('listitem').count(), 2);
    ok('characters are made, with names of their own, and the list comes back after a cut');
  }

  const began = Date.now();
  if (invite) await choice(hero).click();
  else await logIn(password);
  await inTown();
  const took = Date.now() - began;
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await Promise.all(sizes);
  const place = await page.evaluate(() => {
    const { player, levels, info } = window.atrinik.game.state!;
    return { name: window.atrinik.app.play.value!.place.value, plane: info.path, x: player.x, y: player.y, tiles: [...levels.values()].reduce((sum, { size }) => sum + size, 0) };
  });
  assert.ok(place.name !== '' && place.tiles > 500, `there is a town: ${JSON.stringify(place)}`);
  const amount = Object.entries(fetched).map(([kind, [count, bytes]]) => `${count} ${kind} with ${Math.round(bytes! / 1024)} KiB`).join(', ');
  ok(`${place.name} shows ${took} ms after ${invite ? 'entering' : 'the login'}, ${place.tiles} tiles from ${amount}`);
  await page.waitForTimeout(1500);
  await shot('town');

  // The world stands still: no tile changes when nobody moves.
  const same = await page.evaluate(async () => {
    const before = window.atrinik.game.state;
    await new Promise((done) => setTimeout(done, 1500));
    return before === window.atrinik.game.state;
  });
  assert.ok(same, 'nothing is told again');
  ok('the world is steady');

  // Walking: every step is foreseen, so the server never has to correct one.
  const walk = () => page.evaluate(() => {
    const { spot: { level, x, y }, steps, corrections, furthest } = (window.atrinik.app.play.value as unknown as Play).world.walk;
    return { level, x: x / 1024, y: y / 1024, steps, corrections, furthest };
  });
  const stands = async () => {
    for (let before = -1, now = 0; before !== now;) {
      before = now;
      await page.waitForTimeout(300);
      now = (await walk()).steps;
    }
    return walk();
  };
  const start = await walk();
  const far = (to: { x: number; y: number }, from: { x: number; y: number }) => Math.hypot(to.x - from.x, to.y - from.y);
  let went = 0;
  const frames: number[] = [];
  for (const keys of [['KeyD'], ['KeyA'], ['KeyW', 'KeyD'], ['KeyS', 'KeyA'], ['ArrowUp'], ['ArrowDown']]) {
    const from = await walk();
    for (const key of keys) await page.keyboard.down(key);
    frames.push(...await page.evaluate(async () => {
      const [took, end]: [number[], number] = [[], performance.now() + 1000];
      for (let last = performance.now(); last < end;) {
        const now = await new Promise<number>((done) => requestAnimationFrame(() => done(performance.now())));
        took.push(now - last);
        last = now;
      }
      return took;
    }));
    for (const key of keys) await page.keyboard.up(key);
    went = Math.max(went, far(await stands(), from));
  }
  assert.ok(went > 3, `one second leads ${went} tiles`);
  await shot('walked');
  // Holding the button walks towards the pointer, a click walks to a place.
  await page.mouse.move(900, 360);
  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.mouse.up();
  const held = await stands();
  await page.mouse.click(520, 300);
  const clicked = await stands();
  assert.ok(far(clicked, held) > 0.5 || held.level !== clicked.level, 'a click leads somewhere');
  // A key held while the window loses the focus does not go on.
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(200);
  await page.evaluate(() => dispatchEvent(new Event('blur')));
  const left = await stands();
  await page.keyboard.up('KeyS');
  assert.equal(left.corrections, 0, `${left.corrections} corrections, by ${left.furthest} tiles at most`);
  frames.sort((a, b) => a - b);
  ok(`${left.steps - start.steps} steps without a correction; frames take ${frames[frames.length >> 1]!.toFixed(0)} ms, and ${frames[Math.floor(frames.length * 0.95)]!.toFixed(0)} ms at the 95th percentile`);

  // Somebody else, in a browser of their own.
  const guest = await (await browser.newContext({ viewport: { width: 640, height: 480 } })).newPage();
  second = guest;
  guest.setDefaultTimeout(15_000);
  guest.on('pageerror', (error) => errors.push(`the other page: ${error.message}`));
  await guest.goto(pageWith({ backend: 'webgl2', server }));
  if (invite) {
    // Without a mouse, and on a narrow page.
    await guest.setViewportSize({ width: 320, height: 640 });
    /** Goes on to a part of the page by its name, as somebody who hears it does. */
    const press = async (what: string, key = 'Enter', back = false) => {
      for (let tries = 0; ; tries += 1) {
        const at = await guest.evaluate(() => (document.activeElement as HTMLElement | null)?.innerText || (document.activeElement as HTMLInputElement | null)?.labels?.[0]?.innerText || '');
        if (at.trim().startsWith(what)) break;
        assert.ok(tries < 40, `the keyboard gets to ${what}`);
        // Safari leaves buttons out unless a setting or this key is used.
        await guest.keyboard.press(`${back ? 'Shift+' : ''}${name === 'webkit' ? 'Alt+' : ''}Tab`);
      }
      if (key) await guest.keyboard.press(key);
    };
    const write = async (what: string, text: string) => {
      await press(what, '');
      await guest.keyboard.type(text);
    };
    await guest.getByRole('button', { name: 'New test server' }).waitFor();
    await press('New test server');
    await guest.getByLabel('Account name').waitFor();
    await press('New account', 'Enter', true);
    await fits(guest);
    await write('Account name', friend!);
    await write('Password', password);
    await write('Password again', password);
    await write('Invite code', invite);
    await guest.keyboard.press('Enter');
    await guest.getByRole('heading', { name: 'New character' }).waitFor();
    await fits(guest);
    await write('Character name', other);
    await guest.keyboard.press('Enter');
    await choice(other, guest).waitFor();
    await fits(guest);
    await press(other);
  } else {
    await guest.getByRole('button', { name: 'New test server' }).click();
    await logIn(password, guest, friend);
  }
  await inTown(guest);
  if (invite) ok('all of that works with the keyboard alone, and on a narrow page');
  await guest.setViewportSize({ width: 640, height: 480 });
  /** The player and the others, as a page draws them. */
  const drawn = (of = page) => of.evaluate(() => {
    const { world } = window.atrinik.app.play.value as unknown as Play;
    const { spot } = world.walk;
    return { own: [spot.level, spot.x / 1024 - 0.5, spot.y / 1024 - 0.5], others: world.others(performance.now()).map(({ level, x, y }) => [level, x, y]) };
  });
  /** Whether both pages have both of them on the same places. */
  const agree = async () => {
    const near = (a: readonly number[], b: readonly number[]) => a.every((part, at) => Math.abs(part - b[at]!) < 0.01);
    for (let tries = 0; ; tries += 1) {
      const [one, two] = [await drawn(), await drawn(guest)];
      if (one.others.some((other) => near(other, two.own)) && two.others.some((other) => near(other, one.own))) return two.own;
      assert.ok(tries < 40, `both see each other: ${JSON.stringify([one, two])}`);
      await page.waitForTimeout(250);
    }
  };
  // The first walked off and may be out of sight, so they meet where everybody starts.
  await page.evaluate(([x, y]) => window.atrinik.app.play.value!.moving.click({ tile: [Math.round(x!), Math.round(y!), 0] }), (await drawn(guest)).own.slice(1));
  await stands();
  const met = await agree();
  if (invite) {
    /** The names that show, and how far each is from the middle of the page. */
    const names = (of: Page) => of.evaluate(() => [...document.querySelectorAll('.names .shown')].map((shown) => {
      const { x, y, width } = shown.getBoundingClientRect();
      return [shown.textContent, Math.hypot(x + width / 2 - innerWidth / 2, y - innerHeight / 2)] as const;
    }));
    await page.waitForTimeout(500);
    const [one, two] = [await names(page), await names(guest)];
    assert.ok([hero, other].every((who) => one.some(([text]) => text === who)), `the first sees both names: ${JSON.stringify(one)}`);
    assert.ok([hero, other].every((who) => two.some(([text]) => text === who)), `and the other way round: ${JSON.stringify(two)}`);
    ok('each reads the names of both above their heads');
  }
  await guest.keyboard.down('KeyD');
  await page.waitForTimeout(300);
  /** How far the other one got in each frame, in tiles, and in how many milliseconds. */
  const paces = await page.evaluate(async (who) => {
    const { world } = window.atrinik.app.play.value as unknown as Play;
    const [places, end]: [number[][], number] = [[], performance.now() + 700];
    for (let now = 0; now < end;) {
      now = await new Promise<number>((done) => requestAnimationFrame(done));
      const moving = world.others(now).filter(({ object }) => (object.name ?? '') === who && object.animated?.flags === 1);
      if (moving.length === 1) places.push([now, moving[0]!.x, moving[0]!.y]);
    }
    return places.slice(1).map(([now, x, y], at) => [Math.hypot(x! - places[at]![1]!, y! - places[at]![2]!), now! - places[at]![0]!] as const);
  }, invite ? other : '');
  await shot('others');
  await guest.keyboard.up('KeyD');
  // Both pages share this computer, so one that is held up catches up, but nobody jumps.
  const usual = paces.map(([way, took]) => (way / took) * 1000).sort((a, b) => a - b)[paces.length >> 1]!;
  const longest = Math.max(...paces.map(([way]) => way));
  const jumps = paces.filter(([way, took]) => way > 0.8 + (9 * took) / 1000);
  assert.ok(paces.length > 10 && usual > 5 && usual < 9 && jumps.length === 0, `the other one glides: ${JSON.stringify(paces)}`);
  const there = await agree();
  assert.ok(Math.hypot(there[1]! - met[1]!, there[2]! - met[2]!) > 1, 'the other one walked');
  ok(`two players see each other where they are; the other one walks at ${usual.toFixed(1)} tiles a second, by at most ${longest.toFixed(2)} tiles in a frame`);

  const windows = page.getByRole('navigation').getByRole('button');
  const offered = (await windows.allInnerTexts()).map((text) => text.trim()).filter((text) => text !== '');
  const can = await page.evaluate(() => {
    const { inventory, crafts, condition, journal } = window.atrinik.app.play.value as unknown as Partial<Play>;
    return { Inventory: inventory !== undefined, Skills: crafts !== undefined, Character: condition !== undefined, Journal: journal !== undefined };
  });
  assert.deepEqual(offered, ['Inventory', 'Skills', 'Character', 'Map', 'Journal', 'Help', 'Settings'].filter((name) => can[name as keyof typeof can] ?? true));
  assert.equal(await page.getByPlaceholder(/Say something/).count(), 0);
  for (const what of offered) {
    await windows.filter({ hasText: what }).click();
    await page.getByRole('dialog', { name: what }).or(page.getByRole('region', { name: what })).first().waitFor();
    await page.keyboard.press('Escape');
  }
  for (const key of ['i', 'k', 'p', '1', 'Enter', 'Escape', ' ']) await page.keyboard.press(key);
  ok('only the windows for what this server can do are there, and other keys do nothing');

  /** Whether the character still walks, and both still see each other. */
  const goesOn = async (both = true) => {
    await inTown();
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(500);
    await page.keyboard.up('KeyD');
    const again = await stands();
    assert.ok(again.steps > 5 && again.corrections === 0, `walking goes on: ${JSON.stringify(again)}`);
    if (both) await agree();
  };
  if (isTransport) {
    const cut = () => page.evaluate(() => (window as unknown as { lines: Lines }).lines.open.at(-1)!.close());
    const first = await lines();
    assert.deepEqual([first.count, links], [invite ? 5 : 2, 0], 'every connection went over WebTransport');
    assert.ok(first.sent.some((message) => message.includes(password)), 'and this sees what is sent');
    await cut();
    await page.waitForFunction((count) => (window as unknown as { lines: Lines }).lines.open.length > count, first.count);
    await goesOn();
    await page.evaluate(() => ((window as unknown as { lines: Lines }).lines.blocked = true));
    await cut();
    for (let tries = 0; links < 1; tries += 1) {
      assert.ok(tries < 200, 'a WebSocket takes over');
      await page.waitForTimeout(50);
    }
    await goesOn();
    const { count, sent: all } = await lines();
    assert.deepEqual([count, links], [first.count + 2, 1]);
    assert.ok(![...all.slice(first.sent.length), ...sent].some((message) => message.includes(password)), 'the password is not sent again');
    ok(`WebTransport carries the game, also after a cut; where it is blocked, a WebSocket takes over`);
  }
  const [before, had, tried] = [sent.length, links, (await lines()).count];
  await link!.close();
  for (let tries = 0; links === had; tries += 1) {
    assert.ok(tries < 200, 'the page connects again');
    await page.waitForTimeout(50);
  }
  await goesOn();
  assert.ok(sent.length > before && !sent.slice(before).some((message) => message.includes(password)), 'the password is not sent again');
  assert.equal((await lines()).count, tried, 'what did not work is not tried again');
  await shot('back');
  ok('a cut connection comes back by itself, without the password');

  // As when a player closes the tab. A browser that is killed says no goodbye over WebTransport, and the server takes longer to notice.
  await guest.close({ runBeforeUnload: true });
  // The server keeps a character for a while when its line is cut.
  await page.waitForFunction((who) => (window.atrinik.app.play.value as unknown as Play).world.others(performance.now()).every(({ object }) => (object.name ?? '') !== who), invite ? other : '', { timeout: 45_000 });
  ok('and whoever left the world is gone');

  await page.getByRole('button', { name: 'Settings' }).click();
  const change = page.getByRole('button', { name: 'Change character' });
  assert.equal(await change.count(), invite ? 1 : 0);
  if (invite) {
    const [same, { steps }] = [links, await walk()];
    await change.click();
    await choice(spare).click();
    await inTown();
    assert.equal(await page.evaluate(() => window.atrinik.app.play.value!.self.value!.name), spare);
    const again = await walk();
    assert.ok(again.steps >= steps, 'steps are counted on');
    await goesOn(false);
    assert.equal(links, same);
    ok('another character enters on the same connection');

    // The server says both of these only when something is wrong, so this test says them.
    link!.send(Buffer.from(encodeServer({ message: { case: 'saving', value: { failing: true } } })));
    await page.getByRole('status').filter({ hasText: 'cannot save' }).waitFor();
    link!.send(Buffer.from(encodeServer({ message: { case: 'saving', value: { failing: false } } })));
    let request = 0;
    answers = (message) => {
      const { message: said } = decodeClient(message);
      const reply = (answer: Parameters<typeof encodeServer>[0]) => link!.send(Buffer.from(encodeServer(answer)));
      if (said.case === 'leave') reply({ message: { case: 'leaving', value: { request: (request = said.value.request), seconds: 30 } } });
      if (said.case === 'stay') reply({ message: { case: 'refused', value: { request, reason: Refused_Reason.STAYED, retrySeconds: 0 } } });
      return said.case === 'leave' || said.case === 'stay';
    };
    await page.getByRole('button', { name: 'Settings' }).click();
    await change.click();
    await page.getByRole('status').filter({ hasText: 'cannot leave at once' }).waitFor();
    await shot('leaving');
    assert.equal(await page.getByRole('dialog').count(), 0, 'no window covers it');
    await page.getByRole('button', { name: 'Stay' }).click();
    await page.getByRole('button', { name: 'Stay' }).waitFor({ state: 'detached' });
    await goesOn(false);
    ok('whoever has to wait before leaving can stay after all');
    await page.getByRole('button', { name: 'Settings' }).click();
  }
  await page.getByRole('button', { name: 'Log out' }).click();
  await page.locator('[name=password]').waitFor();
  ok('logging out leads to the login');
  assert.deepEqual(errors, []);
} catch (error) {
  await shot('failed');
  if (second && !second.isClosed()) await second.screenshot({ path: `${out}/${name}-new-failed-other.png` });
  throw error;
} finally {
  await browser.close();
}
