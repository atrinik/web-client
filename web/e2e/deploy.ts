/**
 * Plays through a deployment, in one browser: serves the built page as
 * play.atrinik.com does, replaces it by another version and cuts connections.
 * Needs the local server and gateway of `world.ts`, and a page built before
 * with `npm run build:site`, which has the art.
 *
 *   npm run e2e:deploy -- chromium|firefox|webkit [directory for screenshots]
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect, type Socket } from 'node:net';
import { extname } from 'node:path';
import type { Page } from 'playwright-core';
import { atMost, BROWSERS, local, pageWith, screenshots } from './local.ts';

const name = (process.argv[2] ?? 'chromium') as keyof typeof BROWSERS;
assert.ok(Object.hasOwn(BROWSERS, name), `no such browser: ${name}`);
const out = screenshots(process.argv[3] ?? 'e2e/screenshots');
atMost(100_000, name);

const development = new URL(pageWith({}));
const gateway = new URL(development.searchParams.get('gateway') ?? 'ws://127.0.0.1:8730/');
local(gateway.href);
const root = new URL('../dist', import.meta.url).pathname;
const policy = /Content-Security-Policy: (.*)/.exec(readFileSync(new URL('../public/_headers', import.meta.url), 'utf8'))![1]!;
const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.wasm': 'application/wasm',
};

/** After a deployment the page names another script, and the files of the old renderer, of Classic's part and the art are gone. */
let deployed = false;
const site = createServer((request, response) => {
  const path = new URL(request.url!, 'http://site').pathname;
  const file = path === '/' ? '/index.html' : path;
  try {
    if (deployed && /tilewright|\/classic-|\.png$/.test(path)) throw new Error('gone');
    const data = readFileSync(root + file);
    response.setHeader('Content-Security-Policy', policy);
    response.setHeader('Content-Type', TYPES[extname(file)] ?? 'text/plain');
    response.setHeader('Cache-Control', /^\/assets\/|\.png$/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
    response.end(path === '/' && deployed ? data.toString().replace(/\/assets\/index-[\w-]+\.js/, '/assets/index-another.js') : data);
  } catch {
    response.writeHead(404).end();
  }
});
const connections = new Set<Socket>();
site.on('upgrade', (request, socket: Socket, head) => {
  const server = connect(Number(gateway.port), gateway.hostname);
  const headers = { ...request.headers, origin: development.origin };
  server.write(`GET ${request.url} HTTP/1.1\r\n${Object.entries(headers).map(([key, value]) => `${key}: ${value}\r\n`).join('')}\r\n`);
  server.write(head);
  socket.pipe(server).pipe(socket);
  connections.add(socket);
  for (const one of [socket, server]) {
    one.on('error', () => {});
    one.on('close', () => { socket.destroy(); server.destroy(); connections.delete(socket); });
  }
});
await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
const address = `http://127.0.0.1:${(site.address() as { port: number }).port}/`;

const letters = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => String.fromCharCode(97 + (byte % 26))).join('');
const [account, password, character] = [`e2e${letters}`, crypto.randomUUID().slice(0, 18), `E${letters}`];
const started = performance.now();
const ok = (what: string) => console.log(`${name.padEnd(8)} ok ${((performance.now() - started) / 1000).toFixed(1).padStart(5)} s  ${what}`);
const browser = await BROWSERS[name]();
let page: Page | undefined;

async function open(): Promise<Page> {
  page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  page.setDefaultTimeout(15_000);
  // The list of real servers stays out of this; without it the page offers the site's own gateway.
  // Not by a route, which would turn off the browser's cache.
  await page.addInitScript(() => {
    const get = window.fetch;
    window.fetch = (to, options) => (String(to).startsWith('https:') ? Promise.reject(new TypeError('left out')) : get(to, options));
  });
  await page.goto(address);
  await page.getByRole('button', { name: 'Atrinik Official Server' }).click();
  await page.waitForLoadState('networkidle'); // the renderer loads meanwhile
  return page;
}
async function logIn(page: Page, fresh = false): Promise<void> {
  if (fresh) await page.getByRole('button', { name: 'New account' }).click();
  await page.fill('[name=account]', account);
  await page.fill('[name=password]', password);
  if (fresh) {
    await page.fill('[name=again]', password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByRole('button', { name: 'Half-elf' }).click();
    await page.getByLabel('Character name').fill(character);
    await page.getByRole('button', { name: 'Create character' }).click();
  } else await page.locator('form').getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('button', { name: character }).waitFor();
}
const enter = async (page: Page) => {
  await page.getByRole('button', { name: character }).click();
  await page.getByRole('button', { name: 'Inventory' }).waitFor();
  await page.getByText(/^Loading/).waitFor({ state: 'detached' });
};
/** Waits until every icon has a picture that loads, and one more picture besides. */
async function icons(page: Page, when: string, besides?: string): Promise<void> {
  const missing = () => page.evaluate(async (besides) => {
    const all = [...document.querySelectorAll<HTMLElement>('.windows .icon')];
    const urls = all.map((icon) => icon.firstElementChild && /url\("(.*?)"\)/.exec(getComputedStyle(icon.firstElementChild).backgroundImage)?.[1]);
    if (besides) urls.push(besides);
    const loaded = await Promise.all(urls.map((url) => {
      if (!url) return false;
      const image = new Image();
      image.src = url;
      return image.decode().then(() => true, () => false);
    }));
    return all.length < 10 ? -1 : loaded.filter((one) => !one).length;
  }, besides);
  let left = await missing();
  for (const until = Date.now() + 8000; left !== 0 && Date.now() < until; left = await missing()) await page.waitForTimeout(200);
  assert.equal(left, 0, `icons without a picture ${when}`);
}
const notice = (page: Page) => page.getByRole('status').locator('.update').filter({ hasText: 'A new version of the game is ready.' });

try {
  const first = await open();
  await logIn(first, true);
  // Shown before the deployment, so the page counts on it afterwards too.
  const portrait = await first.locator('.icon i').first().evaluate((icon) => /url\("(.*?)"\)/.exec(getComputedStyle(icon).backgroundImage)![1]!);
  assert.match(portrait, /^blob:/, 'art of the site; build with npm run build:site');
  deployed = true;
  await enter(first);
  await first.waitForTimeout(1500);
  await first.screenshot({ path: `${out}/${name}-deployed.png` });
  ok('a page from before a deployment still enters the game');

  await first.getByRole('button', { name: 'Skills', exact: true }).click();
  await first.waitForTimeout(1500);
  await first.screenshot({ path: `${out}/${name}-deployed-icons.png` });
  await icons(first, 'after the deployment', portrait);
  assert.equal(await notice(first).count(), 0);

  // The renderer for the other way to draw is no longer to be had.
  await first.getByRole('button', { name: 'Settings', exact: true }).click();
  await first.getByLabel(/^Drawing/).selectOption(name === 'chromium' ? 'webgl2' : 'webgpu');
  await first.getByRole('button', { name: 'Skills', exact: true }).click();
  for (const one of connections) one.destroy();
  const lost = first.getByRole('alertdialog', { name: 'Connection lost' });
  await lost.waitFor();
  await lost.getByRole('button', { name: 'Reload' }).waitFor();
  await first.screenshot({ path: `${out}/${name}-lost-new-version.png` });
  await lost.waitFor({ state: 'detached' });
  await notice(first).waitFor();
  await first.screenshot({ path: `${out}/${name}-new-version.png` });
  await icons(first, 'after coming back');
  await notice(first).getByRole('button', { name: 'Later' }).click();
  await notice(first).waitFor({ state: 'detached' });
  ok('after a cut the game comes back, and tells of the new version until it is put off');
  await first.context().close();

  deployed = false;
  const second = await open();
  await logIn(second);
  await enter(second);
  deployed = true;
  // As when the player comes back to the page.
  await second.waitForTimeout(500);
  await second.evaluate(() => {
    const later = performance.now() + 100_000;
    performance.now = () => later;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await notice(second).waitFor();
  deployed = false; // the files of what is there now
  await notice(second).getByRole('button', { name: 'Reload' }).click();
  await second.getByRole('button', { name: 'Atrinik Official Server' }).waitFor();
  ok('the notice reloads the page');
} catch (error) {
  await page?.screenshot({ path: `${out}/${name}-deploy-failed.png` }).catch(() => {});
  throw new Error(`${name}: ${String((error as Error).stack ?? error).replaceAll(password, '(password)')}`);
} finally {
  await browser.close();
  site.closeAllConnections();
  site.close();
}
