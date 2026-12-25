/** What the browser runs share: they play on a local server only. */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium, firefox, webkit, type Browser, type Page } from 'playwright-core';
import type { App } from '../src/app.ts';
import type { Play } from '../src/classic/play/play.ts';
import type { Game } from '../src/game.ts';

/** These runs play on Classic's server, so they may look inside its part. */
type ClassicApp = Omit<App, 'play'> & { readonly play: { readonly value: Play | undefined } };
declare global {
  interface Window { atrinik: { app: ClassicApp; game: Game; command(text: string): void } }
}

/** May carry a query of its own, such as the address of another gateway. */
const PAGE = process.env['ATRINIK_PAGE'] ?? 'http://127.0.0.1:5173/';
/** Refuses an address that is not on this machine. */
export function local(address: string): void {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(address).hostname)) throw new Error('this test plays on a local server only');
}
local(PAGE);
export function pageWith(query: Readonly<Record<string, string>>): string {
  const url = new URL(PAGE);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  return url.href;
}

/** Chrome as installed; the others come from `npx playwright-core install firefox webkit`. */
export const BROWSERS = {
  chromium: () => chromium.launch({ channel: 'chrome', args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'] }),
  firefox: () => firefox.launch({ firefoxUserPrefs: { 'webgl.force-enabled': true } }),
  webkit: () => webkit.launch(),
} as const satisfies Record<string, () => Promise<Browser>>;

export function screenshots(directory: string): string {
  mkdirSync(directory, { recursive: true });
  return directory;
}

/** Fills in a password or a code, which the message of a failure must not show. */
export async function secret(page: Page, field: string, value: string): Promise<void> {
  await page.fill(`[name=${field}]`, value).catch(() => { throw new Error(`the field ${field} cannot be filled in`); });
}

/** Nothing takes long; a page that never answers must not hold the run. */
export const atMost = (ms: number, what = 'the run') => setTimeout(() => { console.error(`${what} took too long`); process.exit(1); }, ms).unref();

export const command = (page: Page, text: string) => page.evaluate((sent) => window.atrinik.command(sent), text);
export const where = (page: Page) => page.evaluate(() => {
  const { info, position, player } = window.atrinik.game.state!;
  return { path: info.path.split('/').at(-1)!, x: position[0], y: position[1], level: player.level };
});

export async function go(page: Page, path: string, x: number, y: number, shot?: string): Promise<void> {
  await command(page, `/tpto /shattered_islands/${path} ${x} ${y}`);
  await page.waitForFunction((name) => window.atrinik.game.state!.info.path.endsWith(`/${name}`), path.split('/').at(-1)!);
  await page.waitForTimeout(1500); // for the art, the light and the creatures that appear
  if (shot) await page.screenshot({ path: shot });
}

/** Waits until the player and the view have stood still for longer than a step takes; a way to a friend goes on after the click. */
export async function still(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { game } = window.atrinik;
    const now = () => [...game.scene!.frame(performance.now()), game.state!.player.x, game.state!.player.y].join();
    const until = performance.now() + 15_000;
    for (let [last, since] = [now(), performance.now()]; performance.now() - since < 700;) {
      if (performance.now() > until) throw new Error('the player does not stand still');
      await new Promise((done) => setTimeout(done, 50));
      if (now() !== last) [last, since] = [now(), performance.now()];
    }
  });
}

/**
 * A point of the page that shows the nearest of what is wanted, but no nearer than so many squares, or an error.
 * It is well inside what it shows, and no window covers it. What walks must be clicked at once.
 */
export async function point(page: Page, wanted: 'door' | 'creature' | 'item' | 'exit', least = 1): Promise<{ x: number; y: number; at: [number, number]; face: number }> {
  const found = await page.evaluate(([kind, near]) => {
    const { game } = window.atrinik;
    const { player } = game.state!;
    let best: { at: [number, number]; face: number; far: number; object: number; shown: [number, number][] } | undefined;
    for (let y = 100; y < 640; y += 6) for (let x = 20; x < 1260; x += 6) {
      const { object } = game.renderer!.pick(x, y);
      const placed = object === undefined ? undefined : game.scene!.find(object);
      if (!placed || placed.level !== player.level) continue;
      const { door, exit, target, layer, face } = placed.object;
      const is = { door, exit, creature: target, item: [2, 3].includes(layer % 7) && !exit }[kind];
      const far = Math.max(Math.abs(placed.x - player.x), Math.abs(placed.y - player.y));
      if (!is || far < near || document.elementFromPoint(x, y) !== game.canvas) continue;
      if (best?.object === object) best!.shown.push([x, y]);
      else if (!best || far < best.far) best = { at: [placed.x, placed.y], face, far, object: object!, shown: [[x, y]] };
    }
    if (!best) return undefined;
    const { at, face, shown } = best;
    const [midX, midY] = [0, 1].map((axis) => shown.reduce((sum, one) => sum + one[axis]!, 0) / shown.length) as [number, number];
    const off = ([x, y]: [number, number]) => Math.hypot(x - midX, y - midY);
    const [x, y] = shown.reduce((one, other) => (off(other) < off(one) ? other : one));
    return { x, y, at, face };
  }, [wanted, least] as const);
  assert.ok(found, `no ${wanted} in view`);
  return found;
}

/** Makes an account and a character, and enters the world. */
export async function begin(player: Page, its: string, password: string, called: string): Promise<void> {
  await player.goto(pageWith({ backend: 'webgl2' }));
  await player.getByRole('button', { name: 'Local test server' }).click();
  await player.getByRole('button', { name: 'New account' }).click();
  await player.fill('[name=account]', its);
  await player.fill('[name=password]', password);
  await player.fill('[name=again]', password);
  // The server lets only a few log in at once.
  for (const race = player.getByRole('button', { name: 'Half-elf' }); !(await race.isVisible());) {
    await player.getByRole('button', { name: 'Create account' }).click();
    await race.or(player.getByText('temporarily busy')).waitFor();
    if (!(await race.isVisible())) await player.waitForTimeout(1000);
  }
  await player.getByRole('button', { name: 'Half-elf' }).click();
  await player.getByLabel('Character name').fill(called);
  await player.getByRole('button', { name: 'Create character' }).click();
  await player.getByRole('button', { name: called }).click();
  await player.waitForFunction(() => window.atrinik?.game?.scene?.state !== undefined);
}
