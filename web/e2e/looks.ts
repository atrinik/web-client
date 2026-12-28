/**
 * Two people choose how they look on a local new server: one with the pointer, and one on a small screen with a finger and keys. Each sees the
 * other so, and a barber changes them. New characters must begin beside whoever sells `change_look` as "A new look", for nothing to
 * those who have chosen none yet, and for more than they have to all others. The page needs the pictures of people (`npm run fetch-figures`).
 *
 *   ATRINIK_INVITE_FILE=path [ATRINIK_BARBER=name] npm run e2e:looks -- [chromium|firefox|webkit] [directory for screenshots]
 */
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Page } from 'playwright-core';
import type { Play } from '../src/atrinik/play.ts';
import { atMost, BROWSERS, local, pageWith, screenshots, secret } from './local.ts';

const [name = 'chromium', directory = 'e2e/screenshots'] = process.argv.slice(2);
assert.ok(name in BROWSERS, `one of ${Object.keys(BROWSERS).join(', ')}`);
const { ATRINIK_INVITE_FILE: inviteFile, ATRINIK_BARBER: barber = 'Conuld' } = process.env;
assert.ok(inviteFile, 'ATRINIK_INVITE_FILE names a file with an invite code');
const letters = Array.from({ length: 8 }, () => String.fromCharCode(97 + randomInt(26))).join('');
const server = process.env['ATRINIK_SERVER'] ?? 'ws://127.0.0.1:13327/v1/play';
local(server);
const out = screenshots(directory);
atMost(120_000);
const ok = (what: string) => console.log(`ok - ${what}`);

const browser = await BROWSERS[name as keyof typeof BROWSERS]();
const errors: string[] = [];
const PEOPLE = ['Ada', 'Bo'] as const;
type Who = (typeof PEOPLE)[number];
const pages = new Map<Who, Page>();
const shot = (who: Who, what: string) => pages.get(who)!.screenshot({ path: `${out}/${name}-looks-${what}-${who}.png` });
const both = (act: (who: Who, page: Page) => Promise<void>) => Promise.all(PEOPLE.map((who) => act(who, pages.get(who)!)));

const state = (page: Page) => page.evaluate((its) => {
  const { world, trade } = window.atrinik.app.play.value as unknown as Play;
  const other = world.others(performance.now()).find(({ who, label }) => who !== undefined && label?.endsWith(` ${its}`));
  return { own: [...world.ownLook.gear?.chosen?.pairs ?? []], other: [...other?.object.gear?.chosen?.pairs ?? []], title: trade?.stall.value?.title, waits: trade?.waits.value ?? false };
}, letters);
type State = Awaited<ReturnType<typeof state>>;
async function until(page: Page, what: string, holds: (now: State) => boolean, seconds = 15): Promise<State> {
  for (const end = Date.now() + seconds * 1000; ;) {
    const now = await state(page);
    if (holds(now)) return now;
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(now)}`);
    await page.waitForTimeout(50);
  }
}
/** What tells the figures beside the choices apart, once they are drawn and stay so. The last one is to be another than `before`. */
async function drawn(page: Page, count: number, { before = '', which = '.mirror canvas' } = {}): Promise<string[]> {
  const now = () => page.locator(which).evaluateAll((all) => all.map((each) => {
    const canvas = each as HTMLCanvasElement;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    return [new Set(new Uint32Array(data.buffer)).size, canvas.toDataURL()] as const;
  }));
  for (let [last, tries] = ['', 0]; ; tries += 1) {
    const all = await now();
    const pictures = all.map(([, picture]) => createHash('sha256').update(picture).digest('hex').slice(0, 12));
    if (all.length === count && all.every(([colours]) => colours > 5) && pictures.join() === last && pictures.at(-1) !== before) return pictures;
    last = pictures.join();
    assert.ok(tries < 60, `${count} figures with colours: ${all.map(([colours]) => colours).join()}`);
    await page.waitForTimeout(200);
  }
}
/** The files with the pictures of one shape. */
async function sheetsOf(body: string, shape: string): Promise<ReadonlySet<string>> {
  type File = { sheets: Readonly<Record<string, unknown>>[]; shapes: Readonly<Record<string, unknown>>; parts?: Readonly<Record<string, { file: string; shapes: object }>> };
  const load = async (file: string) => await (await fetch(new URL(`figures/${file}`, pageWith({ server })))).json() as File;
  const whole = await load(`${body}.json`);
  const part = Object.values(whole.parts ?? {}).find(({ shapes }) => shape in shapes);
  const { sheets, shapes } = part ? await load(part.file) : whole;
  // Each picture is a list that begins with the number of its file.
  const numbers = [...JSON.stringify(shapes[shape]).matchAll(/\[(\d+)(?:,-?\d+){6}\]/g)].map(([, number]) => Number(number));
  assert.ok(numbers.length > 0, shape);
  return new Set(numbers.flatMap((number) => [sheets[number]!['color'], sheets[number]!['guide']] as string[]));
}
async function pick(who: Who, option: string, value: string): Promise<void> {
  const button = pages.get(who)!.getByRole('group', { name: option, exact: true }).getByRole('button', { name: value, exact: true });
  await (who === 'Bo' ? button.tap() : button.click());
  assert.equal(await button.getAttribute('aria-pressed'), 'true');
}
/** Picks a colour for one of the parts that share a list. */
async function dye(who: Who, part: string, value: string): Promise<void> {
  const button = pages.get(who)!.getByRole('group', { name: 'Which part' }).last().getByRole('button', { name: part, exact: true });
  await (who === 'Bo' ? button.tap() : button.click());
  await pick(who, part, value);
}
/** The figure of the character in the list. */
async function listed(page: Page): Promise<string> {
  await page.locator('.likeness canvas').waitFor();
  return (await drawn(page, 1, { which: '.likeness canvas' }))[0]!;
}
async function enter(page: Page): Promise<void> {
  await page.waitForFunction(() => window.atrinik.app.busy.value === '' && window.atrinik.app.characters.value.length > 0);
  await page.getByRole('listitem').getByRole('button').first().click();
  await page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined && window.atrinik.app.stage.value === 'game' && window.atrinik.app.play.value!.loading.value === '');
}

try {
  const password = randomBytes(12).toString('hex');
  await Promise.all(PEOPLE.map(async (who) => {
    const phone = who === 'Bo';
    const page = await (await browser.newContext({ viewport: phone ? { width: 390, height: 800 } : { width: 1280, height: 800 }, hasTouch: phone })).newPage();
    pages.set(who, page);
    page.setDefaultTimeout(20_000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(pageWith({ backend: 'webgl2', server }));
    await page.getByRole('button', { name: 'New test server' }).click();
    await page.getByRole('button', { name: 'New account' }).click();
    for (const [field, value] of Object.entries({ account: `${who} ${letters}`, password, again: password, invite: readFileSync(inviteFile, 'utf8').trim() })) await secret(page, field, value);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByRole('button', { name: 'Dwarf', exact: true }).click();
    assert.equal(await page.getByRole('group', { name: 'Skin', exact: true }).count(), 0);
    await page.getByText('new pictures').waitFor();
    if (who === 'Ada') await shot(who, 'dwarf');
    await page.getByRole('button', { name: 'Human', exact: true }).click();
    await page.getByRole('button', { name: 'Male', exact: true }).click();
    const called = page.getByLabel('Character name');
    await called.fill(`${who} ${letters}`);
    const [plain = ''] = await drawn(page, 1);
    // Another name is somebody else, as long as nothing is chosen.
    await called.fill('Borin');
    await drawn(page, 1, { before: plain });
    await called.fill(`${who} ${letters}`);
    await page.waitForTimeout(1000);
    assert.equal((await drawn(page, 1))[0], plain);
    await pick(who, 'Body', 'Woman');
    await pick(who, 'Skin', 'Ebony');
    await pick(who, 'Hair colour', phone ? 'Ice blue' : 'Crimson');
    let [style = ''] = await drawn(page, 1, { before: plain });
    const styles = await page.getByRole('group', { name: 'Hair style', exact: true }).getByRole('button').allInnerTexts();
    assert.equal(styles.at(-1), 'Bald');
    for (const name of [...styles, phone ? 'Braid' : 'Long']) {
      await pick(who, 'Hair style', name);
      [style = ''] = await drawn(page, 1, { before: style });
    }
    // The end of a braid does not show from the front.
    await page.getByRole('button', { name: 'Turn left' }).click();
    [style = ''] = await drawn(page, 1, { before: style });
    for (const [part, value] of [['Streaks', 'Blond'], ['Tips', 'Teal'], ['Shadows', 'Black']] as const) {
      await dye(who, part, value);
      [style = ''] = await drawn(page, 1, { before: style });
    }
    // Shaved hair has no tips. Their colour waits for another style.
    await pick(who, 'Hair style', 'Shaved');
    await page.getByText('This hair style has no tips.').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Tips', exact: true }).count(), 0);
    const [shaved = ''] = await drawn(page, 1, { before: style });
    await shot(who, 'shaved');
    await pick(who, 'Hair style', phone ? 'Braid' : 'Long');
    assert.equal((await drawn(page, 1, { before: shaved }))[0], style, 'the colours come back with the style');
    await pick(who, 'Beard', 'Long full');
    [style = ''] = await drawn(page, 1, { before: style });
    await dye(who, 'Beard colour', 'White');
    [style = ''] = await drawn(page, 1, { before: style });
    const [chosen] = await drawn(page, 1, { before: plain });
    await called.fill('Borin');
    await page.waitForTimeout(1000);
    await called.fill(`${who} ${letters}`);
    assert.equal((await drawn(page, 1))[0], chosen, 'the choices stay');
    for (const button of ['With a hat', 'Turn left']) {
      const [before = ''] = await drawn(page, 1);
      await page.getByRole('button', { name: button }).click();
      await drawn(page, 1, { before });
    }
    await shot(who, 'new');
    await page.getByRole('button', { name: 'By name', exact: true }).click();
    assert.equal(await page.locator('.options [aria-pressed=true]').count(), 6, 'a man has parted hair by himself, no beard, and one of the lists of colours');
    // Ada keeps what she chooses, and Bo leaves it to the name.
    if (who === 'Ada') {
      await pick(who, 'Body', 'Woman');
      await pick(who, 'Skin', 'Ebony');
      await pick(who, 'Hair colour', 'Crimson');
      await pick(who, 'Hair style', 'Long');
      await dye(who, 'Streaks', 'Blond');
    }
    await page.getByRole('button', { name: 'Create character' }).click();
    await listed(page);
    await shot(who, 'list');
    await enter(page);
  }));
  ok('both make a character, and see what they choose');
  await both(async (who, page) => {
    const { own, other } = await until(page, 'both looks', (now) => (who === 'Ada' ? now.own : now.other).length > 0, 30);
    assert.deepEqual([own.length, other.length], who === 'Ada' ? [10, 0] : [0, 10]);
    await page.waitForTimeout(1500);
    await shot(who, 'world');
  });
  ok('they look so in the world, and each sees the other');

  await both(async (who, page) => {
    await page.waitForTimeout(500);
    await page.keyboard.press('t');
    await until(page, 'the barber', ({ title }) => title?.startsWith(barber) ?? false, 20);
    const looks = page.locator('.trade .ware').filter({ hasText: 'A new look' }).last();
    await (who === 'Bo' ? looks.tap() : looks.click());
    const deal = page.locator('.trade .deal .primary');
    const [now = '', then] = await drawn(page, 2);
    assert.equal(then, now);
    assert.equal(await deal.isDisabled(), true, 'nothing to pay for');
    // A style whose pictures cannot be loaded is not for sale.
    const lost = await sheetsOf(who === 'Ada' ? 'woman' : 'man', 'hair_buns');
    const isLost = (url: URL) => lost.has(url.pathname.split('/').at(-1)!);
    await page.route(isLost, (route) => route.abort());
    await pick(who, 'Hair style', 'Buns');
    await page.locator('.trade').getByText('cannot be loaded right now').waitFor();
    assert.equal(await deal.isDisabled(), true, 'nobody pays for what does not show');
    await shot(who, 'lost');
    await page.unroute(isLost);
    await page.getByRole('button', { name: 'As I look now' }).click();
    await pick(who, 'Hair style', 'Ponytail');
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('.trade .deal .primary')!.disabled);
    await dye(who, 'Streaks', 'Pink');
    await pick(who, 'Beard', 'Goatee');
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('.trade .deal .primary')!.disabled);
    await shot(who, 'beard');
    await page.getByRole('button', { name: 'As I look now' }).click();
    await pick(who, 'Skin', 'Ivory');
    assert.equal((await drawn(page, 2, { before: now }))[0], now);
    assert.equal(await deal.isDisabled(), false);
    await shot(who, 'barber');
    await page.getByRole('button', { name: 'As I look now' }).click();
    assert.equal(await deal.isDisabled(), true, 'as before');
    await pick(who, 'Skin', 'Ivory');
    await page.waitForTimeout(500);
    const before = (await state(page)).own;
    await (who === 'Bo' ? deal.tap() : deal.click());
    if (who === 'Ada') {
      // She has chosen before, and has no money.
      await page.getByText('You do not have enough money.').first().waitFor();
      assert.deepEqual((await state(page)).own, before);
    } else await until(page, 'the new look', ({ own, waits }) => !waits && own.length > 0);
    await page.waitForTimeout(500);
    await shot(who, 'done');
  });
  await until(pages.get('Ada')!, 'the new look of the other', ({ other }) => other.length > 0);
  ok('the first look is free, and whoever has none of the money keeps the old one');

  await both(async (who, page) => {
    const { own } = await state(page);
    await page.reload();
    await page.getByRole('button', { name: 'New test server' }).click();
    await page.fill('[name=account]', `${who} ${letters}`);
    await secret(page, 'password', password);
    await page.getByRole('button', { name: 'Log in' }).last().click();
    await enter(page);
    await until(page, 'the look after a new login', (now) => now.own.join() === own.join(), 30);
  });
  ok('it stays after a new login');
  // A browser has only a few renderers for a page. Opening and closing the list takes one each time.
  await both(async (who, page) => {
    await page.reload();
    await page.getByRole('button', { name: 'New test server' }).click();
    await page.fill('[name=account]', `${who} ${letters}`);
    await secret(page, 'password', password);
    await page.getByRole('button', { name: 'Log in' }).last().click();
    const first = await listed(page);
    for (let i = 0; i < 20; i += 1) {
      await page.evaluate(() => { window.atrinik.app.stage.value = 'login'; });
      await page.locator('.likeness').waitFor({ state: 'detached' });
      await page.evaluate(() => { window.atrinik.app.stage.value = 'characters'; });
      // Some are closed before they have begun to draw.
      if (i % 4 === 0) assert.equal(await listed(page), first);
      else await page.waitForTimeout(100);
    }
    assert.equal(await listed(page), first);
    await enter(page);
    await page.waitForTimeout(500);
    await shot(who, 'after');
  });
  ok('the list can be opened again and again, and the game still draws');
  assert.deepEqual(errors, []);
} catch (error) {
  await Promise.all(PEOPLE.map((who) => shot(who, 'failed').catch(() => undefined)));
  console.error(errors);
  throw error;
} finally {
  await browser.close();
}
