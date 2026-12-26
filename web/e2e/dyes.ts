/**
 * Two people dye what they wear on a local new server: one with the pointer, and
 * one on a small screen with a finger and then with keys alone. Each sees what the other has done. The world of the server
 * needs looks and dyes, and the page the pictures of people and items (`npm run fetch-figures`, `npm run fetch-items`).
 *
 *   ATRINIK_INVITE_FILE=path ATRINIK_RESTART=command npm run e2e:dyes -- [chromium|firefox|webkit] [directory for screenshots]
 *
 * The command starts the server again with the same state, after giving everybody three identified cloaks in one stack, one that is
 * not identified, enough experience for them, a robe that is worn, leather armour, a ring, three pots of `dye_woad` and one of `dye_madder`.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import type { Page } from 'playwright-core';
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

const browser = await BROWSERS[name as keyof typeof BROWSERS]();
const errors: string[] = [];
const PEOPLE = ['Ada', 'Bo'] as const;
type Who = (typeof PEOPLE)[number];
const pages = new Map<Who, Page>();
const shot = (who: Who, what: string) => pages.get(who)!.screenshot({ path: `${out}/${name}-dyes-${what}-${who}.png` });

const inWorld = (page: Page) => page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined && window.atrinik.app.stage.value === 'game' && !window.atrinik.app.lost.value && window.atrinik.app.play.value!.loading.value === '');
const state = (page: Page) => page.evaluate(() => {
  const { world, inventory, dyeing } = window.atrinik.app.play.value as unknown as Play;
  const other = world.others(performance.now()).find(({ who, label }) => who !== undefined && label && /^(Ada|Bo) /.test(label));
  const parts = (gear: { parts: readonly { slot: string; colours: readonly number[] }[] } | undefined) => gear?.parts.map(({ slot, colours }) => ({ slot, colours: [...colours] }));
  return {
    own: parts(world.ownLook.gear), other: parts(other?.object.gear), open: dyeing?.open.value !== undefined, news: dyeing?.news.value,
    items: inventory!.carried().map(({ item, thing }) => ({ name: item.name, count: item.count, worn: item.worn !== 0, dyes: [...item.dyes], pot: item.dye?.colour, picture: window.atrinik.app.library.value?.faces[thing.face ?? 0]?.name })),
  };
});
type State = Awaited<ReturnType<typeof state>>;
async function until(page: Page, what: string, holds: (now: State) => boolean, seconds = 15): Promise<State> {
  for (const end = Date.now() + seconds * 1000; ;) {
    const now = await state(page);
    if (holds(now)) return now;
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(now)}`);
    await page.waitForTimeout(50);
  }
}
const pots = ({ items }: State, dye: string) => items.find(({ name }) => name.includes(dye))?.count ?? 0;
const dyed = ({ items }: State, dye: string) => items.filter(({ dyes }) => dyes.includes(dye));
/** How many colours a picture in the window has. One that nobody has drawn yet has none. */
const colours = (page: Page) => page.locator('.mirror canvas:not(.lit)').evaluateAll((all) => all.map((each) => {
  const { data } = (each as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, (each as HTMLCanvasElement).width, (each as HTMLCanvasElement).height);
  return new Set(new Uint32Array(data.buffer)).size;
}));
const pictures = (page: Page) => page.locator('.mirror canvas:not(.lit)').evaluateAll((all) => all.map((each) => (each as HTMLCanvasElement).toDataURL()));
async function drawn(page: Page, count: number): Promise<string[]> {
  for (let tries = 0; ; tries += 1) {
    const now = await colours(page);
    if (now.length === count && now.every((each) => each > 5)) return pictures(page);
    assert.ok(tries < 100, `${count} pictures of the character: ${now.join()}`);
    await page.waitForTimeout(100);
  }
}
async function enter(page: Page): Promise<void> {
  await page.getByRole('listitem').getByRole('button').first().click();
  await inWorld(page);
}

try {
  await Promise.all(PEOPLE.map(async (who) => {
    const phone = who === 'Bo';
    const page = await (await browser.newContext({ viewport: phone ? { width: 390, height: 800 } : { width: 1280, height: 720 }, hasTouch: phone, ...(phone && { reducedMotion: 'reduce' as const }) })).newPage();
    pages.set(who, page);
    page.setDefaultTimeout(20_000);
    page.on('pageerror', (error) => errors.push(error.message));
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
  const began = await until(ada, 'three pots', (now) => pots(now, 'woad') === 3 && pots(now, 'madder') === 1 && now.other !== undefined, 30);
  assert.deepEqual(began.items.filter(({ pot }) => pot).map(({ picture }) => picture).sort(), ['dye_pot_madder', 'dye_pot_woad'], 'the pots have their pictures');
  const woad = began.items.find(({ name }) => name.includes('woad'))!.pot!;

  // Ada begins at the pot.
  const inventory = ada.getByRole('region', { name: 'Inventory' });
  const dyeing = ada.getByRole('region', { name: 'Dyeing' });
  await ada.keyboard.press('i');
  await inventory.getByRole('button', { name: /pots of woad/ }).dblclick();
  await dyeing.waitFor();
  assert.equal(await inventory.count(), 0, 'the window for dyeing takes the place of the inventory');
  await dyeing.getByRole('group', { name: 'What to dye' }).getByRole('button', { name: /^3 cloaks/ }).click();
  const cannot = dyeing.getByText(/^What cannot be dyed/);
  await cannot.click();
  await dyeing.getByRole('group', { name: 'What cannot be dyed' }).getByRole('button', { name: /ring/ }).click();
  await dyeing.getByText('Nobody can see it on you, so it cannot be dyed.').waitFor();
  assert.ok(await dyeing.getByRole('button', { name: 'Dye it with woad' }).isDisabled());
  await dyeing.getByRole('group', { name: 'What to dye' }).getByRole('button', { name: /^3 cloaks/ }).click();
  await dyeing.getByRole('group', { name: 'Which part' }).getByRole('button', { name: /^Part 1/ }).click();
  const [now, then] = await drawn(ada, 2);
  assert.notEqual(now, then, 'the preview shows the dye');
  await dyeing.locator('canvas.lit').waitFor();
  await ada.waitForTimeout(3500);
  assert.equal(await dyeing.locator('canvas.lit').count(), 1, 'a part stands out for as long as the pointer is on it');
  await shot('Ada', 'preview');
  await dyeing.getByRole('button', { name: 'Turn left' }).click();
  for (let tries = 0; (await drawn(ada, 2))[1] === then; tries += 1) {
    assert.ok(tries < 50, 'it turns');
    await ada.waitForTimeout(100);
  }
  assert.equal(pots(await state(ada), 'woad'), 3, 'looking uses up nothing');
  ok('a look at the figure before anything is used up');

  await dyeing.getByRole('button', { name: 'Dye it with woad' }).dblclick();
  await dyeing.getByText('The cloak is dyed with woad.').waitFor();
  await ada.waitForTimeout(700);
  const after = await state(ada);
  assert.deepEqual([pots(after, 'woad'), dyed(after, 'woad').map(({ count }) => count)], [2, [1]], 'two clicks use up one pot, for one of the stack');
  assert.ok(await dyeing.getByRole('button', { name: 'Dye it with woad' }).isDisabled(), 'the dyed one is chosen now, and has this dye already');
  await dyeing.getByRole('button', { name: /^madder/ }).click();
  await dyeing.getByText(/The woad that is there now will be gone/).waitFor();
  await shot('Ada', 'dyed');
  await ada.keyboard.press('Escape');
  await dyeing.waitFor({ state: 'detached' });
  await ada.keyboard.press('i');
  const [one] = [inventory.getByRole('button', { name: /^cloak$/ })];
  for (let at = 0; ; at += 1) {
    await one.nth(at).click();
    if (await inventory.getByText(/dyed woad/).count() > 0) break;
    assert.ok(at < 4, 'the dyed cloak tells its dye');
  }
  await shot('Ada', 'told');
  await inventory.getByRole('button', { name: 'Wear' }).click();
  await until(bo, 'Bo sees the dye', ({ other }) => other?.some(({ slot, colours }) => slot === 'cloak' && colours.includes(woad)) === true);
  await until(ada, 'and Ada, too', ({ own }) => own?.some(({ slot, colours }) => slot === 'cloak' && colours.includes(woad)) === true);
  await ada.keyboard.press('i');
  ok('a dyed cloak, which everybody sees');

  // Bo begins at what he wears, with a finger, and goes on with keys.
  const [his, bag] = [bo.getByRole('region', { name: 'Dyeing' }), bo.getByRole('region', { name: 'Inventory' })];
  await bo.getByRole('button', { name: /^Inventory/ }).or(bo.getByRole('button', { name: 'Items' })).first().tap();
  await bag.getByRole('button', { name: 'Worn' }).tap();
  await bag.getByRole('button', { name: /^Cloak: / }).tap();
  await bag.getByRole('button', { name: 'Dye…' }).tap();
  await his.waitFor();
  const parts = his.getByRole('group', { name: 'Which part' }).getByRole('button');
  await parts.first().tap();
  await his.locator('canvas.lit').waitFor();
  assert.equal(await his.locator('canvas.lit').evaluate((each) => getComputedStyle(each).animationName), 'none', 'nothing blinks for those who do not want it');
  await his.getByRole('button', { name: /^madder/ }).tap();
  await drawn(bo, 2);
  await shot('Bo', 'preview');
  assert.ok(await bo.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sticks out');
  await his.getByRole('button', { name: /^woad/ }).focus();
  await bo.keyboard.press('Enter');
  await his.getByRole('button', { name: 'Dye it with woad' }).focus();
  await bo.keyboard.press('Enter');
  await his.getByText(/ is dyed with woad\.$/).waitFor();
  await until(ada, 'Ada sees it on him', ({ other }) => other?.some(({ colours }) => colours.includes(woad)) === true);
  await bo.waitForTimeout(700);
  await shot('Bo', 'dyed');
  ok('with a finger and with keys');

  await his.getByRole('button', { name: 'Close Dyeing' }).tap();
  await ada.waitForTimeout(1500);
  await Promise.all(PEOPLE.map((who) => shot(who, 'world')));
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
