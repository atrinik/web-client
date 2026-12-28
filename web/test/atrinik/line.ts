/** A made-up server for tests of the connection, with an app that plays on it. */
import type { TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { decodeClient, encodeServer, Feature, Goodbye_Reason, LoginRefused_Reason } from '@atrinik/play-protocol';
import { App } from '../../src/app.ts';
import { atrinik, type Socket } from '../../src/atrinik/index.ts';
import { pack } from './town.ts';

export const SERVER = { id: 'new', name: 'Test', players: 0, version: '', comment: '', accessRequired: false, protocol: 'atrinik', address: 'ws://test/v1/play' } as const;
type Message = NonNullable<Parameters<typeof encodeServer>[0]['message']>;
export const LIMITS = { maxMessageBytes: 4096, loginSeconds: 60, silenceSeconds: 30, resumeSeconds: 60 };
export const TOKEN = new Uint8Array(32).fill(5);

/** The server's end of a connection. */
export class Line implements Socket {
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
export function normal(line: Line, features: Feature[] = [Feature.WORLD]): void {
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

export function start(t: TestContext, { prepare = normal as (line: Line) => void, info = {} as object | (() => Promise<Response>), release = 'v1.0.0', transport = undefined as ((line: Line) => void) | undefined } = {}) {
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
    world: () => ({ view: undefined as never, zoom: 1, smooth: false, effects: 'still', weather: { share: 'off', thinned: 1 }, stop() {} }), now: () => around.now,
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
