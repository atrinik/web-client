/** What the browser runs share: they play on a local server only. */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium, firefox, webkit, type Browser, type Page } from 'playwright-core';
import type { App } from '../src/app.ts';
import type { Game } from '../src/game.ts';
import type { Session } from '../src/session.ts';

declare global {
  interface Window { atrinik: { app: App; game: Game; session: Session; command(text: string): void } }
}

export const PAGE = process.env['ATRINIK_PAGE'] ?? 'http://127.0.0.1:5173/';
const { hostname } = new URL(PAGE);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) throw new Error('this test plays on a local server only');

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

/** Nothing takes long; a page that never answers must not hold the run. */
export const atMost = (ms: number) => setTimeout(() => { console.error('the run took too long'); process.exit(1); }, ms).unref();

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

/** A point of the page that shows the nearest of what is wanted, or an error. */
export async function point(page: Page, wanted: 'door' | 'creature' | 'item' | 'exit'): Promise<{ x: number; y: number; at: number[]; face: number }> {
  const found = await page.evaluate((kind) => {
    const { game } = window.atrinik;
    const { player } = game.state!;
    let best: { x: number; y: number; at: number[]; face: number; far: number } | undefined;
    for (let y = 100; y < 640; y += 6) for (let x = 20; x < 1260; x += 6) {
      const { object } = game.renderer!.pick(x, y);
      const placed = object === undefined ? undefined : game.scene!.find(object);
      if (!placed || placed.level !== player.level) continue;
      const { door, exit, target, layer, face } = placed.object;
      const is = { door, exit, creature: target, item: [2, 3].includes(layer % 7) && !exit }[kind];
      const far = Math.max(Math.abs(placed.x - player.x), Math.abs(placed.y - player.y));
      if (is && (!best || far < best.far)) best = { x, y, at: [placed.x, placed.y], face, far };
    }
    return best;
  }, wanted);
  assert.ok(found, `no ${wanted} in view`);
  return found;
}
