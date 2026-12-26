/**
 * Two people on a local new server look at the goods of somebody on their own figures before they pay: one with the
 * mouse, and one on a small screen with a finger and then with keys alone. Nothing is bought until the end. The world
 * of the server needs looks and dyes, and the page the pictures of people and items (`npm run fetch-figures`, `npm run fetch-items`).
 *
 *   ATRINIK_INVITE_FILE=path ATRINIK_RESTART=command npm run e2e:fitting -- [chromium|firefox|webkit] [directory for screenshots]
 *
 * The command starts the server again with the same state, after putting everybody beside somebody who trades and sells
 * a splint mail, a ring and pots of madder and of woad. If they talk first, one of the answers begins with "Show me". They get money, and wear a cloak and armour that takes a dye.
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
const shot = (who: Who, what: string) => pages.get(who)!.screenshot({ path: `${out}/${name}-fitting-${what}-${who}.png` });

const enter = async (page: Page): Promise<void> => {
  await page.getByRole('listitem').getByRole('button').first().click();
  await page.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined && window.atrinik.app.stage.value === 'game' && !window.atrinik.app.lost.value && window.atrinik.app.play.value!.loading.value === '');
};
const state = (page: Page) => page.evaluate(() => {
  const { inventory, trade, world } = window.atrinik.app.play.value as unknown as Play;
  return { money: Number(inventory!.copper), items: inventory!.carried().map(({ item }) => `${item.count} ${item.name} ${item.dyes.join()}`).sort(), news: trade!.news.value?.text ?? '', gear: JSON.stringify(world.ownLook.gear), open: trade!.stall.value !== undefined };
});
/** The figures that stay, once both are drawn. */
async function drawn(page: Page): Promise<readonly [string, string]> {
  for (let tries = 0; ; tries += 1) {
    const all = await page.locator('.trade .mirror canvas:not(.lit)').evaluateAll((every) => every.map((each) => {
      const canvas = each as HTMLCanvasElement;
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      return { colours: new Set(new Uint32Array(data.buffer)).size, picture: canvas.toDataURL() };
    }));
    if (all.length === 2 && all.every(({ colours }) => colours > 5)) return [all[0]!.picture, all[1]!.picture];
    assert.ok(tries < 150, `two figures: ${all.map(({ colours }) => colours).join()}`);
    await page.waitForTimeout(100);
  }
}
/** Waits for figures of which something holds. */
async function until(page: Page, what: string, holds: (now: string, then: string) => boolean): Promise<readonly [string, string]> {
  for (let tries = 0; ; tries += 1) {
    const both = await drawn(page);
    if (holds(...both)) return both;
    assert.ok(tries < 100, what);
    await page.waitForTimeout(100);
  }
}
const window_ = (page: Page) => page.locator('.trade');
const ware = (page: Page, called: RegExp) => window_(page).locator('.ware').filter({ hasText: called }).first();
const see = (page: Page) => window_(page).getByRole('button', { name: 'See it on you' });
/** Everything in the window can be reached, and nothing is wider than it. */
const fits = async (page: Page) => assert.deepEqual(await window_(page).evaluate((all) => {
  const { left, right, bottom } = all.getBoundingClientRect();
  const deal = all.querySelector('.deal .primary')!.getBoundingClientRect();
  const edge = left + all.clientLeft + all.clientWidth;
  const out = [...all.querySelectorAll('*')].filter((each) => each.getBoundingClientRect().right > edge + 1).map((each) => `${each.tagName}.${each.getAttribute('class')} by ${Math.round(each.getBoundingClientRect().right - edge)}`);
  return { out, scrolls: all.scrollWidth - all.clientWidth, page: document.documentElement.scrollWidth <= innerWidth && left >= 0 && right <= innerWidth, deal: deal.bottom <= Math.min(bottom + 1, innerHeight) && deal.top >= 0 };
}), { out: [], scrolls: 0, page: true, deal: true }, 'all of it fits, and the button that buys stays in sight');

try {
  await Promise.all(PEOPLE.map(async (who) => {
    const phone = who === 'Bo';
    const page = await (await browser.newContext({ viewport: phone ? { width: 390, height: 800 } : { width: 1280, height: 720 }, hasTouch: phone })).newPage();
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
    await page.getByLabel('Character name').fill(`${who} ${letters}`);
    await page.getByRole('button', { name: 'Create character' }).click();
    await enter(page);
  }));
  await promisify(execFile)('bash', ['-c', restart]);
  await Promise.all([...pages].map(async ([who, page]) => {
    // The new server does not know the old login any more.
    await page.getByRole('button', { name: 'Log out' }).click();
    await page.fill('[name=account]', `${who} ${letters}`);
    await secret(page, 'password', password);
    await page.getByRole('button', { name: 'Log in' }).last().click();
    await enter(page);
  }));
  const [ada, bo] = PEOPLE.map((who) => pages.get(who)!) as [Page, Page];
  for (const page of [ada, bo]) {
    await page.waitForFunction(() => {
      const { world, talk } = window.atrinik.app.play.value as unknown as Play;
      const { x, y } = world.walk.spot;
      const one = [...world.beings()].filter(({ canTalk }) => canTalk).sort((a, b) => Math.hypot(a.at.x - x, a.at.y - y) - Math.hypot(b.at.x - x, b.at.y - y))[0];
      if (one) talk!.greet(one.id);
      return one !== undefined;
    }, undefined, { polling: 1000 });
    // Some trade at once, and others talk first.
    const goods = page.locator('.dialogue').getByRole('button', { name: /^\d? ?Show me/ });
    await window_(page).or(goods).first().waitFor();
    // An answer that comes right after the question does not count.
    for (let tries = 0; await window_(page).count() === 0 && tries < 10; tries += 1) {
      await page.waitForTimeout(600);
      if (await goods.count() > 0) await goods.first().click();
    }
    await window_(page).waitFor();
  }
  const before = [await state(ada), await state(bo)] as const;

  // Clothes, with the mouse.
  await ware(ada, /^splint mail/).click();
  assert.equal(await window_(ada).locator('.mirror').count(), 0, 'the figures wait for the button');
  await see(ada).click();
  const [now, then] = await until(ada, 'the armour on the second figure', (one, other) => one !== other);
  await fits(ada);
  await shot('Ada', 'clothes');
  await window_(ada).getByRole('button', { name: 'Turn right' }).click();
  await until(ada, 'both from another side', (one, other) => one !== now && other !== then && one !== other);
  ok('armour for sale shows on the own figure, from every side');

  await ware(ada, /^ring/).click();
  await window_(ada).locator('.details').filter({ hasText: /ring/ }).waitFor();
  assert.equal(await see(ada).count(), 0, 'a ring cannot be seen on anybody');
  ok('what nobody can see on somebody offers no look');

  // A dye, which stays open from before.
  await ware(ada, /pot of woad/).click();
  const [, woad] = await until(ada, 'the dye on the second figure', (one, other) => one !== other);
  await fits(ada);
  await shot('Ada', 'dye');
  await ware(ada, /pot of madder/).click();
  await window_(ada).getByText('With madder').waitFor();
  await until(ada, 'the other dye', (one, other) => one !== other && other !== woad);
  const things = window_(ada).getByRole('group', { name: 'On which of your things' });
  const [chosen] = await things.locator('[aria-pressed=true]').evaluateAll((all) => all.map((each) => each.getAttribute('aria-label')));
  assert.match(chosen ?? '', /in use/, 'it begins on something that is worn');
  const [, first] = await drawn(ada);
  await things.locator('[aria-pressed=false]').first().click();
  await until(ada, 'another thing', (one, other) => one !== other && other !== first);
  ok('a dye for sale shows on the own clothes, and on the thing that is chosen');

  // On a small screen, with a finger.
  await ware(bo, /^splint mail/).tap();
  await see(bo).tap();
  await until(bo, 'the armour on a small screen', (one, other) => one !== other);
  await fits(bo);
  await shot('Bo', 'clothes');
  await see(bo).tap();
  assert.equal(await window_(bo).locator('.mirror').count(), 0, 'the button folds it up again');
  // With the keys alone.
  await ware(bo, /pot of woad/).focus();
  await bo.keyboard.press('Enter');
  for (let steps = 0; !(await see(bo).evaluate((button) => button === document.activeElement)); steps += 1) {
    assert.ok(steps < 60, 'the keys reach the button');
    await bo.keyboard.press(name === 'webkit' ? 'Alt+Tab' : 'Tab');
  }
  await bo.keyboard.press('Enter');
  await until(bo, 'the dye by the keys', (one, other) => one !== other);
  assert.equal(await see(bo).getAttribute('aria-expanded'), 'true');
  await fits(bo);
  await shot('Bo', 'dye');
  // On to the button that buys, and nothing on the way is hidden by it.
  for (let steps = 0; ; steps += 1) {
    await bo.keyboard.press(name === 'webkit' ? 'Alt+Tab' : 'Tab');
    await bo.waitForTimeout(50);
    const at = await bo.evaluate(() => {
      const now = document.activeElement!;
      const { left, top, width, height } = now.getBoundingClientRect();
      const seen = document.elementFromPoint(left + width / 2, top + height / 2);
      return { isDeal: now.closest('.deal') !== null, isSeen: seen !== null && (now.contains(seen) || seen.contains(now)), what: now.getAttribute('aria-label') ?? now.textContent };
    });
    if (at.isDeal) break;
    assert.ok(at.isSeen, `${at.what} has the focus, but nobody sees it`);
    assert.ok(steps > 0 || at.what === 'Turn left', at.what ?? '');
    assert.ok(steps < 40, 'the keys reach the button that buys');
  }
  ok('it works on a small screen, with a finger and with the keys alone');

  for (const [at, page] of [ada, bo].entries()) assert.deepEqual(await state(page), before[at], 'a look costs nothing and changes nothing');
  ok('nothing was paid, used up or dyed');

  await ware(ada, /^splint mail/).click();
  await until(ada, 'the armour again', (one, other) => one !== other);
  await window_(ada).locator('.deal .primary').click();
  await ada.waitForFunction(() => (window.atrinik.app.play.value as unknown as Play).trade!.news.value?.text.startsWith('You buy'));
  assert.ok((await state(ada)).money < before[0].money);
  await ada.waitForFunction(() => {
    const [line, all] = ['.trade .outcome', '.trade'].map((each) => document.querySelector(each)!.getBoundingClientRect());
    return line!.bottom <= all!.bottom && line!.top >= all!.top;
  });
  ok('what was looked at can be bought right there');
  assert.deepEqual(errors, []);
} catch (error) {
  await Promise.all(PEOPLE.map((who) => shot(who, 'failed').catch(() => undefined)));
  throw error;
} finally {
  await browser.close();
}
