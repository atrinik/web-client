import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { decodeClient, encodeServer, Feature, Goodbye_Reason, LoginRefused_Reason } from '@atrinik/play-protocol';
import { App } from '../../src/app.ts';
import { addresses, atrinik, type Socket } from '../../src/atrinik/index.ts';
import { Play } from '../../src/atrinik/play.ts';
import type { Play as AnyPlay } from '../../src/play/play.ts';
import { change } from '../../src/settings.ts';
import { pack } from './town.ts';

const SERVER = { id: 'new', name: 'Test', players: 0, version: '', comment: '', accessRequired: false, protocol: 'atrinik', address: 'ws://test/v1/play' } as const;
type Message = NonNullable<Parameters<typeof encodeServer>[0]['message']>;
const LIMITS = { maxMessageBytes: 4096, loginSeconds: 60, silenceSeconds: 30, resumeSeconds: 60 };
const TOKEN = new Uint8Array(32).fill(5);

/** The server's end of a connection. */
class Line implements Socket {
  binaryType = '';
  readyState = 1;
  /** The messages that may be lost. */
  readonly late: string[] = [];
  onopen: Socket['onopen'] = null;
  onmessage: Socket['onmessage'] = null;
  onclose: Socket['onclose'] = null;
  /** What the page sent, in words. */
  readonly heard: string[] = [];
  answer: (what: string, value: Record<string, unknown>) => void = () => {};
  /** The features that the page named. */
  hello: readonly Feature[] = [];
  closed = false;
  send(data: Uint8Array<ArrayBuffer>, isLatest = false): void {
    const { message } = decodeClient(data);
    this.heard.push(message.case!);
    if (isLatest) this.late.push(message.case!);
    if (message.case === 'hello') this.hello = message.value.features;
    this.answer(message.case!, message.value as unknown as Record<string, unknown>);
  }
  close(): void {
    this.closed = true;
    this.readyState = 3;
  }
  say(message: Message): void { this.onmessage?.({ data: encodeServer({ message }).slice().buffer }); }
  cut(): void {
    this.readyState = 3;
    this.onclose?.(undefined as never);
  }
  bye(reason: Goodbye_Reason): void { this.say({ case: 'goodbye', value: { reason } }); }
  arrive(): void {
    this.say({ case: 'arrived', value: { tick: 1, arrival: 1, plane: 'town', chunkTiles: 32, ownId: 7, self: { position: { level: 0, x: 512, y: 512, aboveGround: 0 } }, walking: { speed: 4, radius: 0.25 } } });
    this.say({ case: 'place', value: { name: 'Brynknot', music: 'town.ogg' } });
  }
}

/** A server with one account, whose character waits for a minute after a cut. */
function normal(line: Line, features: Feature[] = [Feature.WORLD]): void {
  const enter = () => {
    line.say({ case: 'loggedIn', value: { token: TOKEN } });
    line.arrive();
  };
  line.answer = (what, value) => {
    if (what === 'hello') line.say({ case: 'hello', value: { features, limits: LIMITS } });
    if (what === 'login') value['password'] === 'secret' ? enter() : line.say({ case: 'loginRefused', value: { reason: LoginRefused_Reason.WRONG_NAME_OR_PASSWORD } });
    if (what === 'resume') enter();
  };
}

function start(t: TestContext, { prepare = normal as (line: Line) => void, info = {} as object | (() => Promise<Response>), release = 'v1.0.0', transport = undefined as ((line: Line) => void) | undefined } = {}) {
  const lines: Line[] = [];
  /** What the page tried, in order. */
  const tried: string[] = [];
  const later: { run(): void; at: number }[] = [];
  const around = { now: 0, prepare };
  const part = atrinik({
    dialTransport: transport && ((url, certificates) => {
      tried.push(`${url} ${certificates.length}`);
      const line = new Line();
      around.prepare(line);
      lines.push(line);
      queueMicrotask(() => transport(line));
      return line;
    }),
    dial: (url) => {
      tried.push(url);
      const line = new Line();
      around.prepare(line);
      lines.push(line);
      queueMicrotask(() => { if (line.readyState === 1) line.onopen?.(undefined as never); });
      return line;
    },
    get: async () => (typeof info === 'function' ? info() : new Response(JSON.stringify(info))), pack: async () => pack(release), now: () => around.now,
  });
  const app = new App({
    servers: async () => [], extra: [SERVER], page: 'http://test/',
    part: async () => part,
    world: () => ({ view: undefined as never, zoom: 1, stop() {} }), now: () => around.now,
    later(run, milliseconds) {
      const entry = { run, at: around.now + milliseconds };
      later.push(entry);
      return () => void later.splice(later.indexOf(entry) >>> 0, 1);
    },
  });
  t.after(() => app.leave());
  app.choose(SERVER);
  const settle = async () => { for (let i = 0; i < 10; i += 1) await setImmediate(); };
  /** Lets time go by, with all that was put off until then. */
  const pass = async (milliseconds: number) => {
    const until = around.now + milliseconds;
    for (;;) {
      const next = later.filter(({ at }) => at <= until).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      later.splice(later.indexOf(next), 1);
      around.now = Math.max(around.now, next.at);
      next.run();
      await settle();
    }
    around.now = until;
    await settle();
  };
  const logIn = async (password = 'secret') => {
    await app.logIn('walker', password);
    await settle();
  };
  return { app, lines, around, settle, pass, logIn, tried };
}

test('a login leads straight into the game', async (t) => {
  const { app, lines, logIn } = start(t);
  await logIn();
  assert.deepEqual([app.stage.value, app.busy.value, app.error.value], ['game', '', '']);
  const play: AnyPlay = app.play.value!;
  assert.deepEqual([play.self.value!.name, play.self.value!.id, play.place.value, play.music.value], ['walker', 7, 'Brynknot', 'town.ogg']);
  assert.deepEqual(lines[0]!.heard, ['hello', 'login', 'tokenReceived']);
  assert.equal(play.stats ?? play.items ?? play.party, undefined, 'windows for what the server cannot do have nothing to show');
});

test('every sign of life is answered, and a silent server is given up', async (t) => {
  const { app, lines, logIn, pass } = start(t);
  await logIn();
  await pass(20_000);
  lines[0]!.say({ case: 'aliveCheck', value: { number: 3 } });
  assert.equal(lines[0]!.heard.at(-1), 'alive');
  await pass(29_000);
  assert.equal(app.lost.value, undefined);
  await pass(1000);
  assert.ok(lines[0]!.closed);
  assert.equal(lines.length, 2, 'and the page comes back');
});

test('a wrong password and too many attempts are told clearly', async (t) => {
  const { app, logIn, lines, around } = start(t);
  await logIn('wrong');
  assert.deepEqual([app.stage.value, app.error.value], ['login', 'The name or the password is wrong.']);
  assert.ok(lines[0]!.closed);
  around.prepare = (line) => {
    normal(line);
    const { answer } = line;
    line.answer = (what, value) => (what === 'login' ? line.say({ case: 'loginRefused', value: { reason: LoginRefused_Reason.TOO_MANY_ATTEMPTS, retrySeconds: 40 } }) : answer(what, value));
  };
  await logIn();
  assert.equal(app.error.value, 'Too many attempts. Try again in 40 seconds.');
  await app.logIn('w'.repeat(65), 'secret');
  await logIn('');
  assert.match(app.error.value, /64 characters/);
});

test('after a cut the page comes back at once, without the password, and keeps the messages', async (t) => {
  const { app, lines, logIn, pass } = start(t);
  await logIn();
  (app.play.value as Play).note('Hello');
  lines[0]!.cut();
  assert.deepEqual(app.lost.value, { reason: 'the connection was cut', retrying: true });
  await pass(0);
  assert.deepEqual(lines[1]!.heard, ['hello', 'resume', 'tokenReceived']);
  assert.equal(app.lost.value, undefined);
  assert.deepEqual(app.play.value!.lines.value.map(({ text }) => text), ['Hello']);
});

test('one cut soon after another waits longer, until a connection has lasted', async (t) => {
  const { lines, logIn, pass } = start(t);
  await logIn();
  const waits = async () => {
    const before = lines.length;
    lines.at(-1)!.cut();
    let waited = 0;
    for (; lines.length === before; waited += 500) await pass(waited === 0 ? 0 : 500);
    return waited - 500;
  };
  assert.deepEqual([await waits(), await waits(), await waits()], [0, 2000, 4000]);
  for (let i = 0; i < 4; i += 1) {
    await pass(20_000);
    lines.at(-1)!.say({ case: 'aliveCheck', value: { number: 1 } });
  }
  assert.equal(await waits(), 0);
});

test('whoever was away too long logs in again', async (t) => {
  const { app, lines, around, logIn, pass } = start(t);
  await logIn();
  around.prepare = (line) => { line.answer = () => line.cut(); };
  lines[0]!.cut();
  await pass(90_000);
  assert.deepEqual(app.lost.value, { reason: 'the server cannot be reached', retrying: false });
  await app.comeBack();
  await pass(0);
  assert.deepEqual(app.lost.value, { reason: 'You were away for too long. Please log in again.', retrying: false });
  around.prepare = normal;
  await app.comeBack();
  await pass(0);
  assert.deepEqual(lines.at(-1)!.heard.slice(0, 2), ['hello', 'login']);
  assert.equal(app.lost.value, undefined);
});

test('a token that the server does not know is not used again', async (t) => {
  const { app, lines, around, logIn, pass } = start(t);
  await logIn();
  around.prepare = (line) => {
    normal(line);
    const { answer } = line;
    line.answer = (what, value) => (what === 'resume' ? line.say({ case: 'loginRefused', value: { reason: LoginRefused_Reason.TOKEN_ENDED } }) : answer(what, value));
  };
  lines[0]!.cut();
  await pass(0);
  assert.equal(app.lost.value!.retrying, false);
  assert.match(app.lost.value!.reason, /log in again/);
  await app.comeBack();
  await pass(0);
  assert.ok(lines.at(-1)!.heard.includes('login'));
});

for (const [name, words, again] of [
  ['TAKEN_OVER', /somewhere else/, false], ['FEATURE_MISSING', /reload/, false], ['BAD_MESSAGE', /did not understand/, false],
  ['SHUTTING_DOWN', /shutting down/, true], ['SERVER_FULL', /full/, true],
] as const) test(`the server says goodbye: ${name}`, async (t) => {
  const { app, lines, logIn, pass } = start(t);
  await logIn();
  lines[0]!.bye(Goodbye_Reason[name]);
  assert.match(app.lost.value!.reason, words);
  assert.equal(app.lost.value!.retrying, again);
  await pass(0);
  assert.equal(lines.length, 1, 'never at once');
  await pass(5000);
  assert.equal(lines.length, again ? 2 : 1);
});

test('what the page cannot read ends the game with the reason', async (t) => {
  const { app, lines, logIn } = start(t);
  await logIn();
  lines[0]!.onmessage!({ data: 'text' });
  assert.match(app.lost.value!.reason, /cannot read/);
  assert.equal(app.lost.value!.retrying, false);
});

test('without automatic reconnecting the player decides', async (t) => {
  const { app, lines, logIn, pass } = start(t);
  change({ reconnect: false });
  t.after(() => change({ reconnect: true }));
  await logIn();
  lines[0]!.cut();
  assert.equal(app.lost.value!.retrying, false);
  await app.comeBack();
  await pass(0);
  assert.ok(lines[1]!.heard.includes('resume'));
});

test('a login after leaving never uses the old token', async (t) => {
  const { app, lines, logIn } = start(t);
  await logIn();
  app.leave();
  assert.ok(lines[0]!.closed);
  await logIn('wrong');
  assert.deepEqual(lines[1]!.heard, ['hello', 'login']);
});

test('leaving from the notice of a lost connection forgets the token as well', async (t) => {
  const { app, lines, around, logIn, pass } = start(t);
  await logIn();
  around.prepare = (line) => { line.answer = () => line.cut(); };
  lines[0]!.cut();
  await pass(1000);
  app.leave();
  around.prepare = normal;
  await pass(90_000);
  await logIn();
  assert.deepEqual([app.stage.value, app.error.value], ['game', '']);
  assert.deepEqual(lines.at(-1)!.heard.slice(0, 2), ['hello', 'login']);
});

test('messages about the world before the character is in it are ignored', async (t) => {
  const { app, lines, logIn } = start(t);
  await logIn();
  const chunk = (x: number) => ({ level: 0, x, y: 0, names: [new Uint8Array(16)] });
  const { arrive } = lines[0]!;
  assert.ok(arrive);
  app.leave();
  Line.prototype.arrive = function early(this: Line) {
    this.say({ case: 'pieces', value: { chunks: [chunk(0), chunk(1)] } });
    arrive.call(this);
  };
  t.after(() => { Line.prototype.arrive = arrive; });
  await logIn();
  assert.equal(app.stage.value, 'game');
});

test('nobody walks where no piece is here yet, and using something names the tile', async (t) => {
  const { app, lines, logIn, pass } = start(t, { prepare: (line) => normal(line, [Feature.WORLD, Feature.WALKING]) });
  await logIn();
  const line = lines[0]!;
  let used: Record<string, unknown> = {};
  line.answer = (what, value) => { if (what === 'useExit') used = value; };
  app.play.value!.moving.push(1, 0);
  await pass(200);
  app.play.value!.moving.push(0, 0);
  await pass(200);
  assert.equal(line.heard.includes('steps'), false);
  (app.play.value as Play).use();
  assert.deepEqual([used['arrival'], used['level'], used['x'], used['y']], [1, 0, 0, 0]);
});

test('a connection that ends stops the walk', async (t) => {
  const { app, lines, logIn } = start(t, { prepare: (line) => normal(line, [Feature.WORLD, Feature.WALKING]) });
  await logIn();
  const { world } = app.play.value as Play;
  let asked = 0;
  world.walk.advance = () => void (asked += 1);
  world.own(0);
  lines[0]!.bye(Goodbye_Reason.TAKEN_OVER);
  world.own(100);
  assert.equal(asked, 1);
});

test('steps may be lost on the way, and nothing else', async (t) => {
  const { app, lines, logIn, pass, settle } = start(t, { prepare: (line) => normal(line, [Feature.WORLD, Feature.WALKING]) });
  await logIn();
  const [line, play] = [lines[0]!, app.play.value as Play];
  // The only piece is far away, so there is nothing to wait for.
  line.say({ case: 'pieces', value: { chunks: [{ level: 0, x: 50, y: 50, names: [new Uint8Array(16).fill(1)] }] } });
  await settle();
  play.moving.push(1, 0);
  await pass(300);
  play.use();
  line.say({ case: 'aliveCheck', value: { number: 1 } });
  assert.ok(line.late.length > 3 && line.late.every((what) => what === 'steps'));
  assert.equal(line.heard.filter((what) => what === 'steps').length, line.late.length);
});

test('the server hears which features the page has', async (t) => {
  const { lines, logIn } = start(t);
  await logIn();
  assert.deepEqual(lines[0]!.hello, [Feature.WORLD, Feature.WALKING, Feature.CORRECTIONS]);
});

test('a server without a world, or without an answer, is refused with the reason', async (t) => {
  const { app, logIn, around, pass } = start(t, { prepare: (line) => normal(line, []) });
  await logIn();
  assert.match(app.error.value, /no world/);
  around.prepare = () => {};
  await logIn();
  await pass(15_000);
  assert.match(app.error.value, /does not answer/);
  around.prepare = (line) => queueMicrotask(() => line.cut());
  await logIn();
  assert.match(app.error.value, /cannot be reached/);
});

test('the player is told when the server has the pictures of another release', async (t) => {
  const { app, logIn, settle } = start(t, { info: { art_release: 'v2.0.0' } });
  await logIn();
  await settle();
  assert.match(app.play.value!.announcement.value!.text, /v2\.0\.0, but this page has those of v1\.0\.0/);
  assert.equal(app.play.value!.lines.value.length, 1);
});

test('the player is not told so again after a lost connection', async (t) => {
  const { app, lines, logIn, pass } = start(t, { info: { art_release: 'v2.0.0' } });
  await logIn();
  lines[0]!.cut();
  await pass(2000);
  assert.equal(lines.length, 2);
  assert.equal(app.play.value!.lines.value.length, 1);
});

test('nothing is said when the pictures match or the server does not tell', async (t) => {
  for (const info of [{ art_release: 'v1.0.0' }, {}, { art_release: 5 }]) {
    const { app, logIn } = start(t, { info });
    await logIn();
    assert.equal(app.play.value!.announcement.value, undefined);
  }
});

test('the addresses of a server come from the one given', () => {
  assert.deepEqual(addresses('ws://127.0.0.1:1/v1/play', 'http://x/'), { play: 'ws://127.0.0.1:1/v1/play', transport: 'https://127.0.0.1:1/v1/play', files: 'http://127.0.0.1:1/v1/' });
  assert.deepEqual(addresses('/v1/play', 'https://x/a?b#c'), { play: 'wss://x/v1/play', transport: 'https://x/v1/play', files: 'https://x/v1/' });
  assert.equal(addresses('ws://x/v1/play', 'http://x/').transport, 'https://x:80/v1/play', 'on the same port');
  for (const wrong of ['ftp://x/v1/play', 'ws://x/v1/connect', 'ws://a:b@x/v1/play']) assert.throws(() => addresses(wrong, 'http://x/'));
});

const OFFER = { webtransport: { certificate_sha256: ['ab'.repeat(32), 'cd'.repeat(32)] } };
const [BETTER, PLAIN] = ['https://test:80/v1/play 2', 'ws://test/v1/play'];
const opens = (line: Line) => line.onopen?.(undefined as never);

test('WebTransport comes first where the server offers it', async (t) => {
  const { app, lines, logIn, tried, pass } = start(t, { info: OFFER, transport: opens });
  await logIn();
  assert.deepEqual([app.stage.value, tried], ['game', [BETTER]]);
  assert.deepEqual([lines[0]!.heard, lines[0]!.late], [['hello', 'login', 'tokenReceived'], []]);
  lines[0]!.cut();
  await pass(0);
  assert.deepEqual([tried, lines[1]!.heard], [[BETTER, BETTER], ['hello', 'resume', 'tokenReceived']]);
  await pass(5000);
  assert.equal(tried.length, 2, 'the time to wait for it is over');
});

test('without an offer, or without an answer to the question, it is a WebSocket', async (t) => {
  for (const info of [{}, { webtransport: { certificate_sha256: ['x'] } }, async () => new Response('', { status: 404 }), async () => { throw new Error('no line'); }]) {
    const { app, logIn, tried } = start(t, { info, transport: opens });
    await logIn();
    assert.deepEqual([app.stage.value, tried], ['game', [PLAIN]]);
  }
  const { app, logIn, tried, pass, lines } = start(t, { info: () => new Promise(() => {}), transport: opens });
  await logIn();
  await pass(2900);
  assert.deepEqual(tried, []);
  await pass(100);
  assert.deepEqual([app.stage.value, tried], ['game', [PLAIN]]);
  lines[0]!.cut();
  await pass(0);
  assert.equal(tried.length, 1, 'WebTransport has not failed, so it is looked for again');
});

test('a WebSocket takes over after three seconds, and for the rest of the visit', async (t) => {
  const { app, lines, logIn, tried, pass, settle } = start(t, { info: OFFER, transport: () => {} });
  await logIn();
  await pass(2900);
  assert.deepEqual([tried, lines[0]!.closed], [[BETTER], false]);
  await pass(100);
  assert.deepEqual([app.stage.value, tried, lines[0]!.closed, lines[0]!.heard], ['game', [BETTER, PLAIN], true, []]);
  // It is too late now.
  opens(lines[0]!);
  lines[0]!.cut();
  assert.equal(app.lost.value, undefined);
  lines[1]!.cut();
  await pass(0);
  assert.deepEqual(tried, [BETTER, PLAIN, PLAIN]);
  assert.deepEqual(lines[2]!.heard, ['hello', 'resume', 'tokenReceived']);
  app.leave();
  await settle();
});

test('a slow answer about the server takes nothing from the time for WebTransport', async (t) => {
  const around: { answer?: (response: Response) => void; line?: Line } = {};
  const { app, logIn, tried, pass, settle } = start(t, { info: () => new Promise((done) => (around.answer = done)), transport: (line) => (around.line = line) });
  await logIn();
  await pass(2900);
  around.answer!(new Response(JSON.stringify(OFFER)));
  await settle();
  await pass(2900);
  assert.deepEqual(tried, [BETTER]);
  opens(around.line!);
  await settle();
  assert.equal(app.stage.value, 'game');
});

test('a refusal needs no waiting', async (t) => {
  const { app, logIn, tried } = start(t, { info: OFFER, transport: (line) => line.cut() });
  await logIn();
  assert.deepEqual([app.stage.value, tried], ['game', [BETTER, PLAIN]]);
});

test('coming back works over the other way', async (t) => {
  let works = true;
  const { app, lines, logIn, tried, pass } = start(t, { info: OFFER, transport: (line) => (works ? opens(line) : line.cut()) });
  await logIn();
  works = false;
  lines[0]!.cut();
  await pass(0);
  assert.deepEqual([app.stage.value, app.lost.value, tried], ['game', undefined, [BETTER, BETTER, PLAIN]]);
  assert.deepEqual(lines[2]!.heard, ['hello', 'resume', 'tokenReceived']);
});

test('a server that cannot be reached at all says nothing about WebTransport', async (t) => {
  let there = false;
  const { lines, logIn, tried, around } = start(t, { info: OFFER, transport: (line) => (there ? opens(line) : line.cut()), prepare: (line) => {
    normal(line);
    if (!there) queueMicrotask(() => line.cut());
  } });
  await logIn();
  assert.ok(tried.includes(PLAIN) && lines.length >= 2);
  there = true;
  around.prepare = normal;
  tried.length = 0;
  await logIn();
  assert.deepEqual(tried, [BETTER]);
});

test('a line that opens and lets nothing through is not taken again', async (t) => {
  const { app, logIn, tried, pass, around } = start(t, { info: OFFER, transport: opens, prepare: () => {} });
  await logIn();
  await pass(15_000);
  assert.deepEqual([app.stage.value === 'game', tried], [false, [BETTER]]);
  around.prepare = normal;
  await logIn();
  assert.deepEqual([app.stage.value, tried], ['game', [BETTER, PLAIN]]);
});

test('leaving while WebTransport is tried ends that as well', async (t) => {
  const { app, lines, logIn, tried, pass } = start(t, { info: OFFER, transport: () => {} });
  await logIn();
  app.leave();
  await pass(5000);
  assert.deepEqual([tried, lines[0]!.closed], [[BETTER], true]);
});

test('the server hears once a minute of corrections, if there were any and it wants to know', async (t) => {
  for (const wants of [true, false]) {
    const reports: unknown[] = [];
    const { app, lines, logIn, pass } = start(t, { prepare: (line) => {
      normal(line, [Feature.WORLD, Feature.WALKING, ...(wants ? [Feature.CORRECTIONS] : [])]);
      const { answer } = line;
      line.answer = (what, value) => (what === 'corrections' ? reports.push([value['tiny'], value['small'], value['large'], value['huge']]) : answer(what, value));
    } });
    await logIn();
    const { walk } = (app.play.value as Play).world;
    const count = walk.count.bind(walk);
    let next: ReturnType<typeof count>;
    let asked = 0;
    walk.count = () => {
      asked += 1;
      return [next, next = undefined][0];
    };
    /** The server is heard often enough. */
    const minute = async () => {
      for (let i = 0; i < 6; i += 1) {
        await pass(10_000);
        lines[0]!.say({ case: 'aliveCheck', value: { number: i + 1 } });
      }
    };
    await minute();
    assert.deepEqual(reports, []);
    next = { tiny: 1, small: 0, large: 2, huge: 0 };
    await minute();
    await minute();
    assert.deepEqual([reports, asked], wants ? [[[1, 0, 2, 0]], 3] : [[], 0]);
    app.leave();
    await pass(200_000);
    assert.equal(asked, wants ? 3 : 0, 'and nothing goes on after leaving');
  }
});
