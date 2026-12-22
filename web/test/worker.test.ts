import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

// Outside Cloudflare there is no such module; the class only keeps what it is given.
registerHooks({
  resolve: (name, context, next) => (name === 'cloudflare:workers'
    ? { url: 'data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }', shortCircuit: true }
    : next(name, context)),
});
let now = 0;
Object.assign(globalThis, { scheduler: { wait: async (ms: number) => { now += ms; await new Promise(setImmediate); } } });
Date.now = () => now;
console.error = () => undefined;

interface Gateway { fetch(request: Request): Promise<Response> }
interface Worker {
  default: { fetch(request: Request, env: object): Promise<Response> };
  Gateway: new (ctx: object, env: object) => Gateway;
}
const path = '../deploy/worker.ts'; // not checked here: it has Cloudflare's types, not a browser's
const worker = (await import(path)) as Worker;

const ENV = { ORIGIN: 'https://play.example', SERVER: '192.0.2.1:1730', SERVER_ID: 'ab' };

function machine() {
  const stored = new Map<string, unknown>();
  const container = {
    images: { gateway: 'image-1' } as Record<string, string>,
    running: false, healthy: true, sessions: 0, asked: 0, during: undefined as (() => Promise<unknown>) | undefined, starts: [] as { image: string; entrypoint: string[] }[], destroyed: 0, forwarded: [] as Request[],
    start(options: { image: string; entrypoint: string[] }) {
      if (container.running) throw new Error('already running');
      container.running = true;
      container.starts.push(options);
    },
    async destroy() { container.running = false; container.destroyed += 1; },
    async setInactivityTimeout() {},
    getTcpPort: () => ({
      async fetch(request: Request | string) {
        if (!container.running || !container.healthy) throw new Error('nothing listens');
        if (typeof request !== 'string') container.forwarded.push(request);
        else container.asked += 1;
        const answer = new Response('ok', { headers: { 'Atrinik-Sessions': String(container.sessions) } });
        const during = container.during;
        container.during = undefined;
        await during?.();
        return answer;
      },
    }),
  };
  const storage = { get: async (key: string) => stored.get(key), put: async (key: string, value: unknown) => void stored.set(key, value) };
  /** A new object, as after a deployment, finds the same container and storage. */
  const background: Promise<void>[] = [];
  const waitUntil = (promise: Promise<void>) => void background.push(promise);
  const object = (env: object = ENV) => new worker.Gateway({ container, storage, waitUntil }, env);
  return { container, object, background };
}
/** A Request drops these headers here; one that reaches Cloudflare has them. */
function asked(url: string, headers: Record<string, string>): Request {
  const request = new Request(url, { headers });
  const get = request.headers.get.bind(request.headers);
  request.headers.get = (name) => headers[name] ?? get(name);
  return request;
}
const visit = () => new Request('https://play.example/v1/connect', { headers: { 'CF-Connecting-IP': '192.0.2.7' } });

test('only WebSockets of the own page reach the gateway', async () => {
  const names: string[] = [];
  const env = { ...ENV, GATEWAY: { getByName: (name: string) => { names.push(name); return { fetch: async () => new Response('passed') }; } } };
  const status = async (url: string, headers: Record<string, string>) => (await worker.default.fetch(asked(url, headers), env)).status;
  const connect = 'https://play.example/v1/connect';
  assert.equal(await status('https://play.example/other', { Upgrade: 'websocket', Origin: ENV.ORIGIN }), 404);
  assert.equal(await status(connect, { Origin: ENV.ORIGIN }), 426);
  assert.equal(await status(connect, { Upgrade: 'websocket' }), 403);
  assert.equal(await status(connect, { Upgrade: 'websocket', Origin: 'https://evil.example' }), 403);
  assert.deepEqual(names, []);
  assert.equal(await status(connect, { Upgrade: 'WebSocket', Origin: ENV.ORIGIN }), 200);
  assert.deepEqual(names, ['official']);
});

test('a preview takes its own page only, and passes the visitor's address on', async () => {
  const passed: Request[] = [];
  const env = { ...ENV, PREVIEW: 'yes', GATEWAY: { getByName: () => ({ fetch: async (request: Request) => { passed.push(request); return new Response('passed'); } }) } };
  const ask = (origin: string) => worker.default.fetch(
    asked('https://branch-web.example/v1/connect', { Upgrade: 'websocket', Origin: origin, 'CF-Connecting-IP': '192.0.2.7' }), env);
  for (const origin of [ENV.ORIGIN, 'http://branch-web.example', '']) assert.equal((await ask(origin)).status, 403);
  assert.equal((await ask('https://branch-web.example')).status, 200);
  assert.equal(passed.length, 1);
  assert.equal(passed[0]!.headers.get('CF-Connecting-IP'), '192.0.2.7');
});

test('the page comes over HTTPS only', async () => {
  const env = { ...ENV, ASSETS: { fetch: async () => new Response('page') } };
  const plain = await worker.default.fetch(new Request('http://play.example/?hour=22'), env);
  assert.deepEqual([plain.status, plain.headers.get('Location')], [301, 'https://play.example/?hour=22']);
  assert.equal(await (await worker.default.fetch(new Request('https://play.example/'), env)).text(), 'page');
});

test('visitors who come together share one container, which gets plain HTTP and their address', async () => {
  const { container, object } = machine();
  const gateway = object();
  const answers = await Promise.all([visit(), visit(), visit()].map((request) => gateway.fetch(request)));
  assert.deepEqual(answers.map(({ status }) => status), [200, 200, 200]);
  assert.equal(container.starts.length, 1);
  assert.ok(container.starts[0]!.entrypoint.join(' ').includes('-server 192.0.2.1:1730 -server-id ab -client-ip-header CF-Connecting-IP'));
  assert.equal(container.forwarded[0]!.url, 'http://gateway/v1/connect');
  assert.equal(container.forwarded[0]!.headers.get('CF-Connecting-IP'), '192.0.2.7');
});

test('after a stop the next visitor starts it again', async () => {
  const { container, object } = machine();
  const gateway = object();
  await gateway.fetch(visit());
  container.running = false;
  const answers = await Promise.all([visit(), visit(), visit()].map((request) => gateway.fetch(request)));
  assert.deepEqual(answers.map(({ status }) => status), [200, 200, 200]);
  assert.equal(container.starts.length, 2);
});

test('a deployment keeps a container with the same settings and replaces another', async () => {
  const { container, object } = machine();
  await object().fetch(visit());
  await object().fetch(visit());
  assert.deepEqual([container.starts.length, container.destroyed], [1, 0]);
  container.images['gateway'] = 'image-2';
  assert.equal((await object().fetch(visit())).status, 200);
  assert.deepEqual([container.starts.map(({ image }) => image), container.destroyed], [['image-1', 'image-2'], 1]);
  await object({ ...ENV, SERVER_ID: 'cd' }).fetch(visit());
  assert.equal(container.destroyed, 2);
});

test('a container that does not answer is replaced after the second try', async () => {
  const { container, object } = machine();
  const gateway = object();
  container.healthy = false;
  assert.equal((await gateway.fetch(visit())).status, 503);
  assert.equal((await gateway.fetch(visit())).status, 503);
  assert.deepEqual([container.starts.length, container.destroyed], [1, 0]);
  const third = gateway.fetch(visit());
  container.healthy = true;
  assert.equal((await third).status, 200);
  assert.deepEqual([container.starts.length, container.destroyed], [2, 1]);
});

test('a container that stops at once fails at once', async () => {
  const { container, object } = machine();
  const start = container.start;
  container.start = (options) => { start(options); container.running = false; };
  const began = now;
  assert.equal((await object().fetch(visit())).status, 503);
  assert.ok(now - began < 1000);
});

test('the object stays awake while anybody is connected, and no longer', async () => {
  const { container, object, background } = machine();
  const gateway = object();
  container.sessions = 2;
  await gateway.fetch(visit());
  await gateway.fetch(visit());
  assert.equal(background.length, 1);
  let awake = true;
  void background[0]!.then(() => (awake = false));
  const [asked, began] = [container.asked, now];
  while (container.asked < asked + 200) await new Promise(setImmediate);
  assert.ok(awake && now - began > 60 * 60_000, 'over an hour later');
  container.sessions = 0;
  await background[0];
  container.sessions = 1;
  await gateway.fetch(visit());
  assert.equal(background.length, 2);
  container.running = false;
  await background[1];
});

test('the watch outlasts missed answers, gives up on a dead gateway, and minds a newcomer', async () => {
  const { container, object, background } = machine();
  const gateway = object();
  const until = async (reached: () => boolean) => {
    for (let turns = 0; !reached(); turns += 1) {
      assert.ok(turns < 10_000, 'nothing happens');
      await new Promise(setImmediate);
    }
  };
  let awake = true;
  container.sessions = 1;
  await gateway.fetch(visit());
  void background[0]!.then(() => (awake = false));
  // Many misses, but never many in a row.
  for (let round = 0; round < 10; round += 1) {
    container.healthy = false;
    const began = now;
    await until(() => now - began >= 100_000);
    container.healthy = true;
    const asked = container.asked;
    await until(() => container.asked > asked);
  }
  assert.ok(awake);
  // Somebody comes while the answer, still without them, is on its way.
  container.sessions = 0;
  container.during = async () => {
    await gateway.fetch(visit());
    container.sessions = 1;
  };
  const asked = container.asked;
  await until(() => container.asked > asked + 3);
  assert.ok(awake);
  container.healthy = false;
  const began = now;
  await background[0];
  assert.ok(now - began <= 6 * 60_000);
});
