import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Act_Kind, ItemGroup, ItemLook_Takes, ItemUse, WeatherCalled_Call, Slot, Feature, Goodbye_Reason, Line_Kind, Look_Gender, LoginRefused_Reason, Refused_Reason, Thing_Danger, Thing_Kind } from '@atrinik/play-protocol';
import type { Play } from '../../src/atrinik/play.ts';
import { refusal } from '../../src/atrinik/words.ts';
import { change } from '../../src/settings.ts';
import { LIMITS, Line, start, TOKEN } from './line.ts';

const man = (number: number) => ({ number, race: 'human', gender: Look_Gender.MALE, image: 'man.1', animation: 'human_male' });
const LOOKS = [{ number: 1, race: 'half-elf', gender: Look_Gender.FEMALE, image: 'rat.1', animation: '' }, man(2), { ...man(3), gender: Look_Gender.FEMALE }];
interface Entry { number: number; name: string; look: ReturnType<typeof man>; level: number; place: string; inWorld: boolean }
const entry = (number: number, name: string, more: Partial<Entry> = {}): Entry => ({ number, name, look: man(0), level: 0, place: 'Brynknot', inWorld: false, ...more });

/** A server with a list. What it does with a request can be put off or refused. */
class Server {
  characters = [entry(1, 'Mira'), entry(2, '')];
  line!: Line;
  /** The answer to the next request, instead of what was asked for. */
  instead: ((request: number) => void) | undefined;
  /** Who is in the world. */
  inside: string | undefined;
  arrivals = 0;
  features: Feature[] = [Feature.WORLD, Feature.WALKING, Feature.CHARACTERS];
  offers = [{ people: 1, options: [{ option: 2, values: [3, 1] }] }];
  accounts = new Map([['walker', 'secret']]);
  /** The numbers of the steps that came, and what each request asked for. */
  readonly steps: number[] = [];
  readonly asked: [string, Record<string, unknown>][] = [];
  readonly prepare = (line: Line): void => {
    this.line = line;
    // As from afar: never before the page has done what it was about to do.
    line.answer = (what, value) => queueMicrotask(() => this.#answer(what, value));
  };
  list(request = 0): void { this.line.say({ case: 'characters', value: { request, characters: this.characters, looks: LOOKS, ...(this.features.includes(Feature.CHOICES) && { looks: LOOKS.map((look) => ({ ...look, people: 1 })), offers: this.offers }) } }); }
  arrive(name = this.inside): void {
    this.inside = name;
    this.line.say({ case: 'arrived', value: { tick: 1, arrival: this.arrivals += 1, plane: 'town', chunkTiles: 32, ownId: 7, self: { position: { level: 0, x: 512, y: 512, aboveGround: 0 } }, walking: { speed: 4, radius: 0.25 } } });
  }
  refuse(request: number, reason: Refused_Reason, retrySeconds = 0): void { this.line.say({ case: 'refused', value: { request, reason, retrySeconds } }); }
  let(): void { this.line.say({ case: 'loggedIn', value: { token: TOKEN } }); }
  no(reason: LoginRefused_Reason): void { this.line.say({ case: 'loginRefused', value: { reason } }); }
  #answer(what: string, value: Record<string, unknown>): void {
    const { name, password } = value as { name: string; password: string };
    if (what === 'steps') this.steps.push(value['last'] as number);
    if (this.line.readyState !== 1) return;
    if (what === 'hello') this.line.say({ case: 'hello', value: { features: this.features, limits: LIMITS } });
    if (what === 'login') {
      if (this.accounts.get(name) !== password) return this.no(LoginRefused_Reason.WRONG_NAME_OR_PASSWORD);
      this.let();
      this.list();
    }
    if (what === 'register') {
      if (value['invite'] !== 'GOOD') return this.no(LoginRefused_Reason.WRONG_INVITE);
      this.accounts.set(name, password);
      this.characters = [];
      this.let();
      this.list();
    }
    if (what === 'resume') {
      this.let();
      if (this.inside) this.arrive();
      else this.list();
    }
    if (!('request' in value)) return;
    const request = value['request'] as number;
    this.asked.push([what, value]);
    const { instead } = this;
    this.instead = undefined;
    if (instead) return instead(request);
    const { character } = value as { character: number };
    if (what === 'enter') return this.arrive(this.characters.find(({ number }) => number === character)!.name);
    if (what === 'leave') this.inside = undefined;
    if (what === 'makeCharacter') this.characters = [...this.characters, entry(this.characters.length + 1, name)];
    if (what === 'nameCharacter') this.characters = this.characters.map((one) => (one.number === character ? { ...one, name } : one));
    if (['leave', 'makeCharacter', 'nameCharacter'].includes(what)) this.list(request);
  }
}

async function atList(t: TestContext, prepare = (_: Server): unknown => undefined) {
  const server = new Server();
  prepare(server);
  const all = start(t, { prepare: server.prepare });
  await all.logIn();
  const { app, settle } = all;
  /** What the page shows. */
  const shows = () => [app.stage.value, app.busy.value, app.error.value];
  const enter = async (id = '1') => {
    app.enter(id);
    await settle();
  };
  return { ...all, server, shows, enter };
}

test('a login leads to the list', async (t) => {
  const { app, lines, shows } = await atList(t);
  assert.deepEqual(shows(), ['characters', '', '']);
  assert.deepEqual(app.characters.value.map(({ id, name, region, level }) => [id, name, region, level]), [['1', 'Mira', 'Brynknot', 0], ['2', '', 'Brynknot', 0]]);
  assert.ok(app.characters.value[0]!.animation > 0, 'it has a picture');
  const { races, most, hint } = app.making.value!;
  assert.deepEqual(races.map(({ name, forms }) => [name, ...forms.map(({ gender, archetype, face }) => [gender, archetype, face])]), [
    ['Half-elf', ['female', '1', 'rat.1']], ['Human', ['male', '2', 'man.1'], ['female', '3', 'man.1']],
  ]);
  assert.deepEqual([most, hint !== ''], [16, true]);
  assert.deepEqual(lines[0]!.heard, ['hello', 'login', 'tokenReceived']);
});

test('a character enters, leaves for the list on the same connection, and another one enters', async (t) => {
  const { app, lines, server, shows, enter, settle } = await atList(t);
  server.characters[1]!.name = 'Tom';
  server.list();
  await settle();
  await enter();
  assert.deepEqual(shows(), ['game', '', '']);
  const first = app.play.value as unknown as Play;
  assert.deepEqual([first.self.value!.name, first.character], ['Mira', 'Mira']);
  await app.changeCharacter();
  await settle();
  assert.deepEqual([...shows(), app.play.value, first.closed], ['characters', '', '', undefined, true]);
  // What was on its way comes too late.
  server.line.say({ case: 'positions', value: { tick: 9, arrival: 1, sights: 0, self: { lastStep: 0, position: { level: 0, x: 1, y: 1, aboveGround: 0 } }, moved: [] } });
  server.line.say({ case: 'place', value: { name: 'Nowhere', music: '' } });
  await enter('2');
  assert.deepEqual([...shows(), app.play.value!.character, app.play.value!.place.value], ['game', '', '', 'Tom', '']);
  assert.notEqual(app.play.value, first);
  assert.equal(lines.length, 1);
  assert.deepEqual(server.asked.map(([what, { request, character }]) => [what, request, character]), [['enter', 1, 1], ['leave', 2, undefined], ['enter', 3, 2]]);
});

test('the numbers of the steps go on after the list', async (t) => {
  const { app, server, enter, settle, pass } = await atList(t);
  const walk = async () => {
    // The only piece is far away, so there is nothing to wait for.
    server.line.say({ case: 'pieces', value: { chunks: [{ level: 0, x: 50, y: 50, names: [new Uint8Array(16).fill(1)] }] } });
    await settle();
    const { world, moving } = app.play.value as unknown as Play;
    moving.push(1, 0);
    await pass(300);
    moving.push(0, 0);
    await pass(300);
    return world.walk.steps;
  };
  await enter();
  const first = await walk();
  assert.ok(first >= 4 && server.steps.length > 0, `${first} steps`);
  await app.changeCharacter();
  await settle();
  const sent = server.steps.length;
  await pass(1000);
  assert.equal(server.steps.length, sent, 'nobody walks at the list');
  await enter();
  assert.ok(await walk() > first);
  assert.ok(server.steps.slice(sent).every((last) => last > first), 'no number is used again');
});

test('a new character shows in the list', async (t) => {
  const { app, server, shows, settle } = await atList(t);
  app.create("Ann-Marie O'Neil", '3');
  assert.equal(app.busy.value, 'Creating the character…');
  await settle();
  assert.deepEqual([...shows(), app.characters.value.length], ['characters', '', '', 3]);
  const [[what, { name, look }]] = server.asked as [[string, Record<string, unknown>]];
  assert.deepEqual([what, name, look], ['makeCharacter', "Ann-Marie O'Neil", 3]);
});

test('what each people can choose is told, and what was chosen is sent', async (t) => {
  const { app, server, settle } = await atList(t, (one) => { one.features = [...one.features, Feature.FIGURES, Feature.CHOICES]; });
  const { races, offers } = app.making.value!;
  assert.deepEqual([offers, races.map(({ people, forms }) => [people, forms.at(-1)!.animation])], [server.offers, [[1, ''], [1, 'human_male']]]);
  app.create('Annie', '3', [2, 3]);
  await settle();
  server.instead = (request) => server.refuse(request, Refused_Reason.LOOK_NOT_OFFERED);
  app.create('Bella', '3');
  await settle();
  assert.deepEqual(server.asked.map(([, { choices }]) => choices), [[2, 3], []]);
  assert.match(app.error.value, /cannot be chosen any more/);
});

test('a server that knows no choosing offers none', async (t) => {
  const { app } = await atList(t);
  assert.equal(app.making.value!.offers, undefined);
});

test('a name that cannot be is not sent', async (t) => {
  const { app, server, shows, settle } = await atList(t);
  for (const name of ['Bob', ' Mira', 'Mi  ra', 'Mirä', 'A'.repeat(21), '-Mira', 'x'.repeat(200)]) {
    app.create(name, '3');
    await settle();
    assert.match(app.error.value, /4 to 20 letters/, name);
    assert.equal(app.busy.value, '');
  }
  app.name('2', 'no');
  await settle();
  assert.match(app.error.value, /4 to 20 letters/);
  assert.equal(server.asked.length, 0);
  app.create('Good Name', '3');
  await settle();
  assert.deepEqual(shows(), ['characters', '', '']);
});

test('a character without a name gets one', async (t) => {
  const { app, server, shows, settle } = await atList(t);
  app.name('2', 'Tom Tailor');
  await settle();
  assert.deepEqual([...shows(), app.characters.value[1]!.name], ['characters', '', '', 'Tom Tailor']);
  assert.deepEqual([server.asked[0]![0], server.asked[0]![1]['character']], ['nameCharacter', 2]);
});

test('every refusal at the list is told in words, and the player can go on', async (t) => {
  const { app, server, shows, settle, enter } = await atList(t);
  const expected: [Refused_Reason, RegExp][] = [
    [Refused_Reason.UNSPECIFIED, /could not be made/], [Refused_Reason.TOO_MANY_ATTEMPTS, /Try again in 30 seconds/], [Refused_Reason.CANNOT_SAVE, /cannot save/],
    [Refused_Reason.NAME_TAKEN, /already has this name/], [Refused_Reason.NAME_NOT_ALLOWED, /cannot be used/], [Refused_Reason.NAME_MISSING, /needs a name/],
    [Refused_Reason.TOO_MANY_CHARACTERS, /as many characters/],
  ];
  for (const [reason, words] of expected) {
    server.instead = (request) => server.refuse(request, reason, 30);
    app.create('Good Name', '1');
    await settle();
    assert.match(app.error.value, words);
    assert.equal(app.busy.value, '');
  }
  for (const reason of [Refused_Reason.CANNOT_SAVE, 77 as Refused_Reason]) {
    server.instead = (request) => server.refuse(request, reason);
    await enter();
    assert.deepEqual([app.stage.value, app.busy.value, app.play.value], ['characters', '', undefined]);
    assert.notEqual(app.error.value, '');
  }
  await enter();
  assert.deepEqual(shows(), ['game', '', '']);
});

test('no reason that belongs to the list is without words', () => {
  for (const [name, reason] of Object.entries(Refused_Reason)) if (typeof reason === 'number' && reason < 20 && reason !== Refused_Reason.STAYED && reason !== Refused_Reason.SAME_LOOK) {
    assert.ok(reason === Refused_Reason.UNSPECIFIED || refusal('make', reason, 1) !== refusal('make', Refused_Reason.UNSPECIFIED, 1), name);
  }
  assert.match(refusal('make', Refused_Reason.TOO_MANY_ATTEMPTS, 1), /in a second\./);
  assert.match(refusal('make', Refused_Reason.TOO_MANY_ATTEMPTS, 601), /in 11 minutes\./);
});

test('leaving can take a while, and the player can stay after all', async (t) => {
  const { app, server, enter, settle, around } = await atList(t);
  await enter();
  const { play } = app;
  const [before, wait] = [play.value, (request: number) => server.line.say({ case: 'leaving', value: { request, seconds: 30 } })];
  server.instead = wait;
  await app.changeCharacter();
  await settle();
  assert.deepEqual(app.waiting.value, { until: around.now + 30_000, entering: false });
  // The player is still in the world, and may even get to another plane.
  server.arrive();
  await app.changeCharacter();
  await settle();
  assert.deepEqual([app.stage.value, play.value, app.waiting.value !== undefined, server.asked.length], ['game', before, true, 2]);
  server.instead = () => server.refuse(2, Refused_Reason.STAYED);
  app.stay();
  await settle();
  assert.deepEqual([server.asked.at(-1)![0], server.asked.at(-1)![1]['request']], ['stay', 2]);
  assert.deepEqual([app.stage.value, app.waiting.value, app.error.value, play.value!.lines.value.length], ['game', undefined, '', 0]);
  app.stay();
  assert.equal(server.asked.length, 3, 'nothing waits any more');
  server.instead = wait;
  await app.changeCharacter();
  await settle();
  server.list(3);
  await settle();
  assert.deepEqual([app.stage.value, app.waiting.value], ['characters', undefined]);
});

test('another refusal to leave is a message in the game', async (t) => {
  const { app, server, enter, settle } = await atList(t);
  await enter();
  server.instead = (request) => server.refuse(request, Refused_Reason.UNSPECIFIED);
  await app.changeCharacter();
  await settle();
  assert.deepEqual([app.stage.value, app.play.value!.lines.value.map(({ text }) => text)], ['game', ['You cannot leave right now.']]);
});

test('entering can wait for another character to leave', async (t) => {
  const { app, server, shows, enter, settle } = await atList(t);
  const wait = (request: number) => server.line.say({ case: 'leaving', value: { request, seconds: 5 } });
  server.instead = wait;
  await enter();
  assert.deepEqual([app.waiting.value?.entering, app.stage.value, app.busy.value], [true, 'characters', 'Entering the game…']);
  // The list changes meanwhile, which ends nothing.
  server.characters = [entry(1, 'Mira'), entry(2, '', { place: 'Tavern' })];
  server.list();
  await settle();
  assert.deepEqual([app.characters.value[1]!.region, app.waiting.value?.entering, app.busy.value, app.play.value !== undefined], ['Tavern', true, 'Entering the game…', true]);
  server.instead = () => server.refuse(1, Refused_Reason.STAYED);
  app.stay();
  await settle();
  assert.deepEqual([...shows(), app.waiting.value, app.play.value], ['characters', '', '', undefined, undefined]);
  server.instead = wait;
  await enter();
  server.arrive('Mira');
  await settle();
  assert.deepEqual([...shows(), app.waiting.value], ['game', '', '', undefined]);
});

test('after a cut in the game the character goes on, and the list is still there later', async (t) => {
  const { app, lines, server, shows, enter, settle, pass } = await atList(t);
  await enter();
  app.play.value!.note('before');
  lines[0]!.cut();
  await pass(0);
  assert.deepEqual([...shows(), app.lost.value, app.play.value!.character], ['game', '', '', undefined, 'Mira']);
  assert.deepEqual(lines[1]!.heard, ['hello', 'resume', 'tokenReceived']);
  assert.deepEqual(app.play.value!.lines.value.map(({ text }) => text), ['before']);
  await app.changeCharacter();
  await settle();
  assert.deepEqual([...shows(), app.characters.value.length], ['characters', '', '', 2]);
  await enter();
  assert.equal(app.stage.value, 'game');
  assert.equal(server.asked.at(-1)![1]['request'], 2, 'requests are counted on each connection');
});

test('if the character has left meanwhile, it enters again', async (t) => {
  const { app, lines, server, enter, pass } = await atList(t);
  await enter();
  server.inside = undefined;
  lines[0]!.cut();
  await pass(0);
  assert.deepEqual([app.stage.value, app.lost.value, app.play.value!.character, server.inside], ['game', undefined, 'Mira', 'Mira']);
});

test('if it cannot enter again, the list says why', async (t) => {
  const { app, lines, server, enter, pass } = await atList(t);
  await enter();
  server.inside = undefined;
  server.instead = (request) => server.refuse(request, Refused_Reason.CANNOT_SAVE);
  lines[0]!.cut();
  await pass(0);
  assert.deepEqual([app.stage.value, app.lost.value, app.play.value], ['characters', undefined, undefined]);
  assert.match(app.error.value, /cannot save/);
});

test('after a cut at the list the page comes back to it by itself', async (t) => {
  const { app, lines, around, server, shows, pass, enter } = await atList(t);
  lines[0]!.cut();
  assert.match(app.busy.value, /Trying again/);
  await pass(0);
  assert.deepEqual([...shows(), lines.length], ['characters', '', '', 2]);
  assert.deepEqual(lines[1]!.heard, ['hello', 'resume', 'tokenReceived']);
  // The server is away for a while.
  around.prepare = (line) => { line.readyState = 3; queueMicrotask(() => line.cut()); };
  lines[1]!.cut();
  await pass(3500);
  assert.deepEqual([app.stage.value, app.characters.value.length], ['characters', 2]);
  around.prepare = server.prepare;
  await pass(8000);
  assert.deepEqual(shows(), ['characters', '', '']);
  await enter();
  assert.deepEqual(shows(), ['game', '', '']);
});

test('the page gives up in the end, and whoever was away for too long logs in again', async (t) => {
  const one = await atList(t);
  one.around.prepare = (line) => { line.readyState = 3; queueMicrotask(() => line.cut()); };
  one.lines[0]!.cut();
  await one.pass(120_000);
  assert.deepEqual([one.app.stage.value, one.app.error.value], ['login', 'Disconnected: the server cannot be reached']);
  const two = await atList(t);
  two.lines[0]!.cut();
  // The computer slept.
  two.around.now += LIMITS.resumeSeconds * 1000 + 1;
  await two.pass(0);
  assert.equal(two.app.stage.value, 'login');
  assert.match(two.app.error.value, /away for too long/);
  assert.equal(two.lines.length, 1);
});

test('nobody comes back to the list who does not want that, or whom the server ended', async (t) => {
  change({ reconnect: false });
  t.after(() => change({ reconnect: true }));
  const one = await atList(t);
  one.lines[0]!.cut();
  assert.deepEqual([one.app.stage.value, one.app.error.value], ['login', 'Disconnected: the connection was cut']);
  change({ reconnect: true });
  const two = await atList(t);
  two.lines[0]!.bye(Goodbye_Reason.TAKEN_OVER);
  assert.equal(two.app.stage.value, 'login');
  assert.match(two.app.error.value, /this account/);
});

test('a cut on the way into the game leads into it or back to the list', async (t) => {
  const { app, lines, server, enter, pass, shows } = await atList(t);
  // The server let the character in, but nobody heard of it.
  server.instead = () => { server.inside = 'Mira'; };
  await enter();
  lines[0]!.cut();
  await pass(0);
  assert.deepEqual([...shows(), app.play.value!.character], ['game', '', '', 'Mira']);
  await app.changeCharacter();
  await pass(0);
  server.instead = () => {};
  await enter();
  server.line.cut();
  await pass(5000);
  assert.deepEqual([...shows(), app.play.value], ['characters', '', '', undefined]);
});

test('the player hears when the server cannot save, and when it can again', async (t) => {
  const { app, server, lines, enter, pass } = await atList(t);
  await enter();
  server.line.say({ case: 'saving', value: { failing: true } });
  assert.equal(app.failing.value, true);
  server.line.say({ case: 'saving', value: { failing: false } });
  assert.equal(app.failing.value, false);
  server.line.say({ case: 'saving', value: { failing: true } });
  lines[0]!.cut();
  await pass(0);
  assert.deepEqual([app.stage.value, app.failing.value], ['game', false], 'on a new connection saving works until the server says otherwise');
});

test('an account is made with a code', async (t) => {
  const server = new Server();
  const { app, lines, settle } = start(t, { prepare: server.prepare });
  const register = async (code: string) => {
    await app.logIn('newcomer', 'long enough', true, code);
    await settle();
  };
  await register('BAD');
  assert.match(app.error.value, /invite code does not work/);
  await register('GOOD');
  assert.deepEqual([app.stage.value, app.characters.value.length, app.error.value], ['characters', 0, '']);
  assert.deepEqual(lines[1]!.heard, ['hello', 'register', 'tokenReceived']);
  assert.ok(!app.error.value.includes('GOOD'));
});

test('every refusal of a new account is told in words', async (t) => {
  const { app, around, settle } = start(t);
  const seen = new Set<string>();
  for (const [name, reason] of Object.entries(LoginRefused_Reason)) {
    if (typeof reason !== 'number') continue;
    around.prepare = (line) => {
      line.answer = (what) => {
        if (what === 'hello') line.say({ case: 'hello', value: { features: [Feature.WORLD, Feature.CHARACTERS], limits: LIMITS } });
        if (what === 'register') line.say({ case: 'loginRefused', value: { reason, retrySeconds: 60 } });
      };
    };
    await app.logIn('newcomer', 'x', true, 'BAD');
    await settle();
    assert.deepEqual([app.stage.value, app.busy.value], ['login', ''], name);
    assert.ok(app.error.value.length > 10, name);
    seen.add(app.error.value);
  }
  assert.ok(seen.size >= 8, [...seen].join('\n'));
});

test('if the answer to a new account is lost, the page first tries to log in', async (t) => {
  const server = new Server();
  const { app, around, lines, settle } = start(t, { prepare: server.prepare });
  const register = async (code = 'GOOD') => {
    await app.logIn('newcomer', 'long enough', true, code);
    await settle();
  };
  const lost = (exists: boolean) => {
    around.prepare = (line) => {
      server.prepare(line);
      const { answer } = line;
      line.answer = (what, value) => {
        if (what !== 'register') return answer(what, value);
        if (exists) server.accounts.set('newcomer', 'long enough');
        queueMicrotask(() => line.cut());
      };
    };
  };
  lost(false);
  await register();
  assert.match(app.error.value, /Try again/);
  around.prepare = server.prepare;
  await register();
  assert.deepEqual(lines.at(-1)!.heard, ['hello', 'login', 'register', 'tokenReceived'], 'it did not exist');
  app.leave();
  server.accounts.delete('newcomer');
  lost(true);
  await register();
  around.prepare = server.prepare;
  await register('USED UP');
  assert.deepEqual([lines.at(-1)!.heard, app.stage.value], [['hello', 'login', 'tokenReceived'], 'characters']);
  app.leave();
  await register();
  assert.deepEqual(lines.at(-1)!.heard, ['hello', 'register', 'tokenReceived'], 'the next one is made at once');
});

test('a server without the list lets the one character in, and makes no accounts', async (t) => {
  const { app, logIn, settle } = start(t);
  await app.logIn('newcomer', 'long enough', true, 'GOOD');
  await settle();
  assert.match(app.error.value, /makes no accounts/);
  await logIn();
  assert.deepEqual([app.stage.value, app.connection!.lists, app.play.value!.character], ['game', false, 'walker']);
});

test('what comes right after a list does not overtake it, as when WebTransport brings both at once', async (t) => {
  const { app, server, shows, settle, enter } = await atList(t);
  server.instead = () => {};
  await enter();
  queueMicrotask(() => server.list());
  queueMicrotask(() => server.arrive('Mira'));
  await settle();
  assert.deepEqual([...shows(), app.play.value!.character], ['game', '', '', 'Mira']);
  await app.changeCharacter();
  await settle();
  server.instead = () => {};
  await enter();
  queueMicrotask(() => server.list());
  queueMicrotask(() => server.refuse(3, Refused_Reason.CANNOT_SAVE));
  await settle();
  assert.equal(app.stage.value, 'characters');
  assert.match(app.error.value, /cannot save/);
});

test('a list that nobody asked for ends no waiting and takes no message away', async (t) => {
  const { app, server, shows, settle } = await atList(t);
  server.instead = (request) => server.refuse(request, Refused_Reason.NAME_TAKEN);
  app.create('Good Name', '1');
  await settle();
  server.characters[0]!.place = 'Tavern';
  server.list();
  await settle();
  assert.match(app.error.value, /already has this name/);
  assert.equal(app.characters.value[0]!.region, 'Tavern');
  server.instead = () => {};
  app.create('Good Name', '1');
  server.list();
  await settle();
  assert.deepEqual(shows(), ['characters', 'Creating the character…', '']);
  server.list(2);
  await settle();
  assert.equal(app.busy.value, '');
});

test('if the line breaks between the login and the list, a new account is not lost either', async (t) => {
  const server = new Server();
  const { app, around, lines, settle } = start(t, { prepare: server.prepare });
  around.prepare = (line) => {
    server.prepare(line);
    const { answer } = line;
    line.answer = (what, value) => {
      if (what !== 'register') return answer(what, value);
      server.accounts.set('newcomer', 'long enough');
      queueMicrotask(() => { server.let(); line.cut(); });
    };
  };
  await app.logIn('newcomer', 'long enough', true, 'GOOD');
  await settle();
  assert.match(app.error.value, /Try again/);
  around.prepare = server.prepare;
  await app.logIn('newcomer', 'long enough', true, 'USED UP');
  await settle();
  assert.deepEqual([lines.at(-1)!.heard, app.stage.value], [['hello', 'login', 'tokenReceived'], 'characters']);
});

test('an arrival or a list before the login is ignored', async (t) => {
  const server = new Server();
  const { app, settle } = start(t, { prepare: (line) => {
    server.prepare(line);
    const { answer } = line;
    line.answer = (what, value) => {
      if (what === 'login') { server.arrive('Mira'); server.list(); }
      answer(what, value);
    };
  } });
  await app.logIn('walker', 'secret');
  await settle();
  assert.deepEqual([app.stage.value, app.busy.value, app.play.value], ['characters', '', undefined]);
});

test('whoever was leaving when the line broke gets to the list', async (t) => {
  const { app, server, shows, enter, settle, pass } = await atList(t);
  await enter();
  server.instead = () => { server.inside = undefined; };
  await app.changeCharacter();
  await settle();
  server.line.cut();
  await pass(0);
  assert.deepEqual([...shows(), app.lost.value, app.play.value, server.inside], ['characters', '', '', undefined, undefined, undefined]);
  // The server never heard of it, so the character is still there.
  await enter();
  server.instead = () => {};
  await app.changeCharacter();
  server.line.cut();
  await pass(0);
  assert.deepEqual([app.stage.value, app.lost.value, app.play.value!.character], ['game', undefined, 'Mira']);
  // That was then: after the next cut nobody is leaving.
  server.inside = undefined;
  server.line.cut();
  await pass(5000);
  assert.deepEqual([app.stage.value, server.inside], ['game', 'Mira']);
});

test('whoever wanted to stay when the line broke stays, and enters again if need be', async (t) => {
  const { app, server, enter, settle, pass } = await atList(t);
  await enter();
  server.instead = (request) => server.line.say({ case: 'leaving', value: { request, seconds: 30 } });
  await app.changeCharacter();
  await settle();
  server.instead = () => { server.inside = undefined; };
  app.stay();
  await settle();
  server.line.cut();
  await pass(0);
  assert.deepEqual([app.stage.value, app.lost.value, server.inside], ['game', undefined, 'Mira']);
});

test('whoever enters from the list after a loss starts anew', async (t) => {
  const { app, server, enter, pass } = await atList(t);
  await enter();
  // Back at the list, since the character cannot enter again.
  server.inside = undefined;
  server.instead = (request) => server.refuse(request, Refused_Reason.CANNOT_SAVE);
  server.characters = [entry(3, 'Tom Tailor')];
  server.line.cut();
  await pass(0);
  assert.equal(app.stage.value, 'characters');
  server.instead = undefined;
  await enter('3');
  // As the first time, the page tries at once.
  server.line.cut();
  await pass(0);
  assert.deepEqual([app.stage.value, app.lost.value, app.play.value!.character], ['game', undefined, 'Tom Tailor']);
});

test('the way to the list is there while the connection is gone, and a code that is too long is named', async (t) => {
  const { app, server, enter } = await atList(t);
  await enter();
  assert.equal(app.lists, true);
  server.line.bye(Goodbye_Reason.TAKEN_OVER);
  assert.deepEqual([app.connection, app.lists], [undefined, true]);
  app.leave();
  await app.logIn('newcomer', 'long enough', true, 'X'.repeat(65));
  await new Promise((done) => setTimeout(done, 5));
  assert.match(app.error.value, /invite code has 16/);
});

test('things reach the game that they belong to, and refusals whoever asked', async (t) => {
  const { app, lines, server, enter, settle, pass } = await atList(t, (one) => (one.features = [...one.features, Feature.ITEMS, Feature.SPEED]));
  const bring = (name: string) => server.line.say({ case: 'inventory', value: { isStart: true, items: [{ id: 1, name, group: ItemGroup.FOOD, count: 1, grams: 100 }], money: { copper: 7n, grams: 1 }, load: { grams: 100, limitGrams: 1000 } } });
  // What comes in the same moment as the arrival waits for the page.
  server.instead = () => {
    server.arrive('Mira');
    bring('apple');
  };
  await enter();
  const own = () => (app.play.value as unknown as Play).inventory!;
  const food = () => own().shelves().flatMap(({ things }) => things.map(({ name }) => name));
  assert.deepEqual([food(), own().money!.text], [['apple'], '7 copper']);
  server.instead = (request) => server.refuse(request, Refused_Reason.CANNOT_DROP);
  own().shelves()[0]!.things[0]!.deeds()[0]!.run(0);
  await settle();
  assert.deepEqual([server.asked.at(-1)![0], server.asked.at(-1)![1]['request'], own().refused.value!.text], ['drop', 2, 'The apple cannot be dropped here.']);
  assert.equal(app.error.value, '');
  // After a cut all of it comes again.
  lines[0]!.cut();
  await pass(0);
  assert.deepEqual(own().shelves(), []);
  bring('pear');
  assert.deepEqual(food(), ['pear']);
  await app.changeCharacter();
  await settle();
  bring('ghost');
  server.instead = undefined;
  await enter();
  assert.deepEqual(food(), [], 'the next character has its own');
});

test('whoever calls the weather is told beside the inventory what came of it, and how long to wait', async (t) => {
  const { app, server, enter, settle } = await atList(t, (one) => (one.features = [...one.features, Feature.ITEMS]));
  const call = (by: string) => server.line.say({ case: 'weatherCalled', value: { area: 'here', by, call: WeatherCalled_Call.RAIN } });
  server.instead = () => {
    server.arrive('Mira');
    server.line.say({ case: 'inventory', value: { isStart: true, items: [{ id: 1, name: 'scroll', group: ItemGroup.BOOKS, count: 3, use: ItemUse.READ }], money: { copper: 0n, grams: 0 }, load: { grams: 1, limitGrams: 9 } } });
  };
  await enter();
  const { inventory, lines } = app.play.value as unknown as Play;
  const read = async (answer: (request: number) => void) => {
    server.instead = answer;
    inventory!.shelves()[0]!.things[0]!.deeds().find(({ label }) => label === 'Read')!.run(0);
    await settle();
    return inventory!.refused.value?.text;
  };
  call('Tom');
  assert.equal(inventory!.refused.value, undefined, 'others see it among the messages only');
  assert.equal(await read((request) => {
    call('Mira');
    server.line.say({ case: 'done', value: { request } });
  }), 'Mira has called the rain.');
  assert.equal(await read((request) => server.refuse(request, Refused_Reason.WEATHER_CALLED, 2520)), 'The sky needs rest. Try again in 42 minutes.');
  assert.deepEqual(lines.value.map(({ text }) => text), ['Tom has called the rain.', 'Mira has called the rain.', 'The sky needs rest. Try again in 42 minutes.']);
});

test('a dye reaches the window, and a server without dyes has no such window', async (t) => {
  const pot = { id: 1, name: 'pot', group: ItemGroup.MATERIALS, count: 1, grams: 100, identified: true, dye: { name: 'woad', colour: 0x01203060 } };
  const cloak = { id: 2, name: 'cloak', group: ItemGroup.CLOTHING, count: 1, grams: 100, identified: true, fits: Slot.CLOAK };
  const { app, lines, server, enter, settle, pass } = await atList(t, (one) => (one.features = [...one.features, Feature.ITEMS, Feature.FIGURES, Feature.DYES]));
  server.instead = () => {
    server.arrive('Mira');
    server.line.say({ case: 'inventory', value: { isStart: true, items: [pot, cloak], money: { copper: 0n, grams: 0 }, load: { grams: 1, limitGrams: 9 } } });
  };
  await enter();
  const play = () => app.play.value as unknown as Play;
  const dyeing = () => play().dyeing!;
  server.instead = (request) => server.line.say({ case: 'itemDetails', value: { request, item: 2, description: '', copper: 1n, look: { parts: [{ slot: Slot.CLOAK, name: 'cape', colours: [0x01808080], numbers: [1] }], takes: [ItemLook_Takes.DYE] } } });
  play().inventory!.shelves().flatMap(({ things }) => things).find(({ name }) => name === 'pot')!.deeds()[0]!.run(0);
  dyeing().useItem(2);
  dyeing().study();
  await settle();
  server.instead = (request) => server.line.say({ case: 'dyed', value: { request, item: 2 } });
  await pass(1000);
  dyeing().deal.run!();
  await settle();
  assert.deepEqual([dyeing().news.value, dyeing().item?.thing.name], [{ text: 'The cloak is dyed with woad.', isBad: false }, 'cloak']);

  const without = await atList(t, (one) => (one.features = [...one.features, Feature.ITEMS, Feature.FIGURES]));
  await without.enter();
  assert.equal((without.app.play.value as unknown as Play).dyeing, undefined);
  assert.equal(lines.length, 1);
});

test('a fight reaches the game that it belongs to, and only its own requests', async (t) => {
  const { app, lines, server, enter, settle, pass } = await atList(t, (one) => (one.features = [...one.features, Feature.ITEMS, Feature.FIGHTING]));
  const game = () => app.play.value as unknown as Play;
  const progress = (experience: bigint) => ({ level: 1, experience, levelFrom: 0n, nextLevel: 400n });
  const tell = (health: number, experience = 0n) => server.line.say({ case: 'own', value: { isStart: true, vitals: { health, maxHealth: 32, mana: 1, maxMana: 1 }, progress: progress(experience) } });
  const rat = () => server.line.say({ case: 'sight', value: { tick: 2, things: [{ id: 9, kind: Thing_Kind.CREATURE, name: 'rat', position: { level: 0, x: 1536, y: 512, aboveGround: 0 }, canBeAttacked: true, danger: Thing_Danger.GREEN, healthPercent: 100 }] } });
  server.instead = () => {
    server.arrive('Mira');
    rat();
    tell(20);
    server.line.say({ case: 'targeted', value: { thing: 9, attacks: false } });
  };
  await enter();
  assert.deepEqual([game().condition!.health, game().combat!.target.value!.name], [{ now: 20, most: 32 }, 'rat'], 'what came with the arrival is there');
  server.instead = (request) => {
    server.line.say({ case: 'targeted', value: { thing: 9, attacks: true } });
    server.line.say({ case: 'done', value: { request } });
  };
  game().combat!.fight(true);
  await settle();
  assert.deepEqual([server.asked.at(-1)![0], game().combat!.foe], ['target', 9]);
  server.line.say({ case: 'sight', value: { tick: 3, health: [{ id: 9, percent: 35 }, { id: 77, percent: 5 }] } });
  assert.equal(game().combat!.health, 35);
  server.instead = (request) => server.refuse(request, Refused_Reason.WRONG_TARGET);
  game().combat!.fight(false);
  await settle();
  assert.deepEqual([game().lines.value.at(-1)!.text, app.error.value], ['You cannot attack them.', '']);
  // Dying takes the character elsewhere, and all of it is told.
  server.line.say({ case: 'died', value: { by: 'rat' } });
  server.arrive('Mira');
  tell(32);
  assert.deepEqual([game().combat!.target.value, game().combat!.fighting.value, game().announcement.value!.text], [undefined, false, 'You have died']);
  assert.match(game().lines.value.at(-1)!.text, /killed by rat/);
  lines[0]!.cut();
  await pass(0);
  assert.deepEqual([game().condition!.level, game().combat!.target.value], [0, undefined], 'after a cut the server tells it anew');
  tell(7);
  assert.equal(game().condition!.health.now, 7);
});

test('sitting down names the last step, and whoever comes back after a cut may still sit', async (t) => {
  const { app, lines, server, enter, settle, pass } = await atList(t, (one) => (one.features = [...one.features, Feature.ITEMS, Feature.FIGHTING, Feature.RESTING]));
  const game = () => app.play.value as unknown as Play;
  const own = (tick: number, sitting?: { from: number; seated: number }) =>
    server.line.say({ case: 'sight', value: { tick, things: [{ id: 7, kind: Thing_Kind.PLAYER, name: 'Mira', position: { level: 0, x: 512, y: 512, aboveGround: 0 }, ...(sitting && { sitting }) }] } });
  await enter();
  own(2);
  server.instead = (request) => server.line.say({ case: 'done', value: { request } });
  game().resting!.toggle();
  await settle();
  const [what, value] = server.asked.at(-1)!;
  assert.deepEqual([what, value['down'], value['lastStep']], ['sit', true, game().world.walk.steps]);
  assert.equal(game().resting!.sits.value, false);
  own(3, { from: 3, seated: 33 });
  assert.equal(game().resting!.sits.value, true);
  // What is asked next for a fight stands up by itself, so nothing else is sent.
  game().combat!.fight(true);
  await settle();
  assert.deepEqual(server.asked.slice(-2).map(([name]) => name), ['sit', 'target']);
  lines[0]!.cut();
  await pass(0);
  assert.equal(game().resting!.sits.value, false, 'the server tells it anew');
  own(4, { from: 3, seated: 33 });
  assert.equal(game().resting!.sits.value, true);
  server.arrive('Mira');
  assert.equal(game().resting!.sits.value, false, 'elsewhere it stands');
});

test('nothing that was under way makes a character stand up again that sits down', async (t) => {
  const { app, server, enter, settle, pass } = await atList(t, (one) => (one.features = [...one.features, Feature.ITEMS, Feature.FIGHTING, Feature.RESTING]));
  const game = () => app.play.value as unknown as Play;
  const done = (request: number) => server.line.say({ case: 'done', value: { request } });
  await enter();
  server.line.say({ case: 'sight', value: { tick: 2, things: [{ id: 9, kind: Thing_Kind.CREATURE, name: 'rat', position: { level: 0, x: 5632, y: 512, aboveGround: 0 }, canBeAttacked: true, danger: Thing_Danger.GREEN, healthPercent: 100 }] } });
  // The only piece is far away, so there is ground to walk on at once.
  server.line.say({ case: 'pieces', value: { chunks: [{ level: 0, x: 50, y: 50, names: [new Uint8Array(16).fill(1)] }] } });
  const { combat, hands, moving, resting, world } = game();
  const wait = () => { server.instead = () => {}; };
  wait();
  combat!.next(false);
  await settle();
  for (const _ of [1, 2]) {
    wait();
    hands!.shoot();
    await settle();
  }
  const [target, shot] = server.asked.slice(-3).map(([, { request }]) => request as number) as [number, number];
  // All wait for their answers, and more waits behind them. The player walks, too.
  combat!.fight(true);
  hands!.shoot();
  moving.push(1, -1);
  // Without an answer to the shot it soon goes on.
  await pass(900);
  const before = server.asked.length;
  wait();
  resting!.toggle();
  await settle();
  const { steps } = world.walk;
  assert.ok(steps > 0);
  done(target);
  done(shot);
  moving.push(1, 0);
  await pass(1000);
  const later = server.asked.slice(before);
  assert.deepEqual(later.map(([what]) => what), ['sit', 'target']);
  assert.deepEqual([later[0]![1]['lastStep'], later[1]![1]['attack']], [steps, false]);
  assert.equal(moving.active, false, 'the key that is still held does not count');
  moving.push(0, 0);
  moving.push(1, 0);
  assert.equal(moving.active, true);
});

test('keys shoot where the player points, and turn the character there', async (t) => {
  const { app, server, around, enter, settle } = await atList(t, (one) => (one.features = [...one.features, Feature.ITEMS, Feature.FIGHTING]));
  await enter();
  const rat = (id: number, x: number) => ({ id, kind: Thing_Kind.CREATURE, name: 'rat', position: { level: 0, x, y: 512, aboveGround: 0 }, canBeAttacked: true, danger: Thing_Danger.GREEN, healthPercent: 100 });
  server.line.say({ case: 'sight', value: { tick: 2, things: [rat(9, 5632), rat(8, 6656)] } } as never);
  await settle();
  const { combat, hands, moving, world } = app.play.value as unknown as Play;
  server.instead = () => {};
  const press = async (at?: object) => {
    const from = server.asked.length;
    hands!.shoot(at);
    await settle();
    const all = server.asked.slice(from).map(([what, value]) => [what, (value['at'] as { value?: unknown } | undefined)?.value ?? value['thing']]);
    for (const [what, value] of server.asked.slice(from)) if (what === 'shoot') server.line.say({ case: 'done', value: { request: value['request'] } } as never);
    await settle();
    return all;
  };
  assert.deepEqual([await press({ towards: [200, 0] }), world.facing], [[['shoot', 32]], 32], 'right on the screen is north-east');
  assert.deepEqual(await press({ who: world.id, towards: [0, -100] }), [['shoot', 224]], 'nobody shoots at themselves');
  assert.deepEqual(await press({ who: 9 }), [['target', 9], ['shoot', undefined]], 'the server shoots at the target, which it is told of first');
  combat!.attack(8);
  await settle();
  assert.deepEqual(await press({ who: 9 }), [['shoot', 9]], 'the fight that was asked for a moment ago stays');
  assert.deepEqual([combat!.enemy?.id, combat!.chasing], [8, true]);
  // Whoever has shot stands until the server has said something, though the key is still held.
  combat!.fight(false);
  const stands = () => world.still.holds(around.now);
  assert.equal(stands(), false);
  hands!.shoot();
  await settle();
  assert.equal(stands(), true);
  server.line.say({ case: 'done', value: { request: server.asked.findLast(([what]) => what === 'shoot')![1]['request'] } } as never);
  await settle();
  assert.equal(stands(), false);
  hands!.shoot();
  await settle();
  server.line.say({ case: 'fight', value: { tick: 5, acts: [{ thing: world.id, kind: Act_Kind.DRAW, ticks: 8 }] } } as never);
  server.refuse(server.asked.findLast(([what]) => what === 'shoot')![1]['request'] as number, Refused_Reason.GONE);
  await settle();
  assert.equal(stands(), false, 'no arrow comes');
  assert.equal(world.knowsSpells(), false);
  server.line.say({ case: 'own', value: { spells: [{ id: 1, name: 'magic bullet', description: '', image: 'bullet.1', mana: 5, aim: 1, tiles: 10 }] } } as never);
  await settle();
  assert.equal(world.knowsSpells(), true);
  assert.equal(moving.isSomeone!({ who: 9 }), true);
  assert.equal(moving.isSomeone!({ who: 77 }), false);
});

test('a step, an attack, a shot and another place each end the wish to sit down', async (t) => {
  const { app, server, enter, settle, pass } = await atList(t, (one) => (one.features = [...one.features, Feature.ITEMS, Feature.FIGHTING, Feature.RESTING]));
  await enter();
  // The only piece is far away, so there is ground to walk on at once.
  server.line.say({ case: 'pieces', value: { chunks: [{ level: 0, x: 50, y: 50, names: [new Uint8Array(16).fill(1)] }] } });
  const { combat, hands, moving, resting } = app.play.value as unknown as Play;
  const endings: Record<string, () => void> = { nothing: () => {}, step: () => moving.push(1, 0), attack: () => combat!.fight(true), shot: () => hands!.shoot(), place: () => server.arrive('Mira') };
  for (const [what, end] of Object.entries(endings)) {
    const sits = () => server.asked.filter(([name, { down }]) => name === 'sit' && down === true).length;
    const before = sits();
    let request = 0;
    server.instead = (number) => (request = number);
    // Down, up, and down again as soon as the first is answered.
    for (const _ of [1, 2, 3]) resting!.toggle();
    await settle();
    server.instead = (number) => server.line.say({ case: 'done', value: { request: number } });
    end();
    await pass(200);
    server.instead = (number) => server.line.say({ case: 'done', value: { request: number } });
    server.line.say({ case: 'done', value: { request } });
    await settle();
    assert.equal(sits() - before, what === 'nothing' ? 2 : 1, what);
    moving.push(0, 0);
    await pass(2000);
  }
});

test('a server without items has no inventory', async (t) => {
  const { app, enter } = await atList(t);
  await enter();
  const { inventory, takeAll, combat, condition, effects, resting } = app.play.value!;
  assert.deepEqual([inventory, takeAll, combat, condition, effects, resting], Array(6).fill(undefined));
});

test('how cold the character is shows among what works on it', async (t) => {
  const { app, server, enter, settle } = await atList(t, (one) => (one.features = [...one.features, Feature.ITEMS, Feature.FIGHTING]));
  const vitals = { health: 20, maxHealth: 32, mana: 1, maxMana: 1 };
  server.instead = () => {
    server.arrive('Mira');
    server.line.say({ case: 'own', value: { isStart: true, vitals, progress: { level: 1, experience: 0n, levelFrom: 0n, nextLevel: 400n }, cold: { now: 12, goal: 40 } } });
  };
  await enter();
  const signs = () => app.play.value!.effects!.now.value.map(({ name, amount }) => [name, amount]);
  assert.deepEqual(signs(), [['Cold', '12']]);
  server.line.say({ case: 'own', value: { cold: { now: 0, goal: 0 } } });
  await settle();
  assert.deepEqual(signs(), []);
});

const speech = (number: number, text: string) => ({ number, thing: 9, title: 'Mira', parts: [{ text }], answers: [{ number: 4, text: 'Yes' }] });

test('what is said shows among the messages: aloud with the speaker, the rest as it is', async (t) => {
  const { app, server, enter } = await atList(t, (one) => (one.features = [...one.features, Feature.ITEMS, Feature.TALKING]));
  await enter();
  const play = app.play.value as Play;
  const say = (value: object) => server.line.say({ case: 'line', value: value as never });
  say({ kind: Line_Kind.ALOUD, thing: 9, name: 'Mira', text: 'Fresh [b]fish[/b]!', color: 'green' });
  say({ kind: Line_Kind.TOLD, text: 'It echoes.', color: 'url(x)' });
  say({ kind: Line_Kind.HINT, text: 'Press T.', seconds: 3 });
  say({ kind: Line_Kind.HINT, text: 'Tutorial Available: Weight', help: 'basics_weight', seconds: 60 });
  say({ kind: Line_Kind.TOLD, text: '  ' });
  say({ kind: 77, text: 'Later.' });
  assert.deepEqual(play.lines.value.map(({ kind, text }) => [kind, text]), [[4, 'Mira says: Fresh [b]fish[/b]!'], [2, 'It echoes.'], [2, 'Press T.'], [2, 'Later.']]);
  assert.match(play.lines.value[1]!.color, /^[0-9a-f]{6}$/, 'a wrong colour is none');
  assert.deepEqual([play.notice.value?.text, play.notice.value?.milliseconds], ['Press T.', 3000]);
  // What comes of using something also shows over the inventory.
  assert.equal(play.inventory!.refused.value, undefined);
  server.instead = () => {};
  server.line.say({ case: 'inventory', value: { isStart: true, items: [{ id: 5, name: 'saw', group: ItemGroup.KEYS, count: 1 }] } });
  play.inventory!.shelves().flatMap(({ things }) => things).find(({ name }) => name === 'saw')!.deeds().find(({ label }) => label === 'Use')!.run(0);
  say({ kind: Line_Kind.ALOUD, thing: 9, name: 'Mira', text: 'Hello!' });
  assert.equal(play.inventory!.refused.value, undefined);
  say({ kind: Line_Kind.TOLD, text: 'You cut [b]ten[/b] branches.' });
  assert.deepEqual(play.inventory!.refused.value, { text: 'You cut ten branches.' });
});

test('the server may begin a talk with the arrival, and a cut ends it without a word', async (t) => {
  const { app, lines, server, enter, pass } = await atList(t, (one) => (one.features = [...one.features, Feature.ITEMS, Feature.TALKING]));
  server.instead = () => {
    server.arrive('Mira');
    server.line.say({ case: 'speech', value: speech(3, 'Halt!') });
  };
  await enter();
  const talk = () => (app.play.value as Play).talk!;
  assert.equal(talk().dialogue.value?.title, 'Mira');
  await pass(1000);
  server.instead = (request) => server.refuse(request, Refused_Reason.NOT_POSSIBLE);
  talk().dialogue.value!.answers[0]!.give!();
  await pass(0);
  const [what, value] = server.asked.at(-1)!;
  assert.deepEqual([what, value['speech'], value['what']], ['answer', 3, { case: 'answer', value: 4 }]);
  assert.notEqual(talk().refused.value, '');
  lines[0]!.cut();
  await pass(5000);
  assert.deepEqual([lines.length, talk().dialogue.value], [2, undefined]);
});

const trade = { thing: 9, isStart: true, title: 'Mira', offers: [{ id: 1, price: 5000n, gets: { case: 'item' as const, value: { id: 70, name: 'sword', count: 1, image: 'sword' } } }] };

test('a trade opens with or without a talk, and ends with a trip and with the connection', async (t) => {
  const { app, lines, server, enter, pass, settle } = await atList(t, (one) => (one.features = [...one.features, Feature.ITEMS, Feature.TALKING, Feature.TRADE]));
  server.instead = () => {
    server.arrive('Mira');
    server.line.say({ case: 'trade', value: trade });
  };
  await enter();
  const play = () => app.play.value as Play;
  assert.deepEqual([play().trade!.stall.value?.title, play().talk!.dialogue.value], ['Mira', undefined]);
  await pass(1000);
  server.instead = (request) => server.refuse(request, Refused_Reason.TOO_LITTLE_MONEY);
  play().trade!.stall.value!.counters[0]!.wares[0]!.deal(1).run!();
  await pass(0);
  const [what, value] = server.asked.at(-1)!;
  assert.deepEqual([what, value['offer'], value['count'], value['price'], value['item']], ['accept', 1, 1, 5000n, 0]);
  assert.equal(play().trade!.news.value?.isBad, true);
  server.line.say({ case: 'tradeEnded', value: {} });
  assert.equal(play().trade!.stall.value, undefined);
  server.line.say({ case: 'trade', value: trade });
  await pass(1000);
  // The connection breaks before the answer.
  server.instead = () => undefined;
  play().trade!.stall.value!.counters[0]!.wares[0]!.deal(1).run!();
  await settle();
  lines[0]!.cut();
  await pass(5000);
  assert.deepEqual([lines.length, play().trade!.stall.value], [2, undefined]);
  assert.ok(play().lines.value.some(({ text }) => text.includes('lost before the server answered')));
});

test('a server without trade offers none, and what it says of it is ignored', async (t) => {
  const { app, server, enter } = await atList(t, (one) => (one.features = [...one.features, Feature.ITEMS, Feature.TALKING]));
  await enter();
  server.line.say({ case: 'trade', value: trade });
  assert.deepEqual([(app.play.value as Play).trade, app.stage.value], [undefined, 'game']);
});

test('a server without talks offers none, and what it says of them is ignored', async (t) => {
  const { app, server, enter } = await atList(t, (one) => (one.features = [...one.features, Feature.ITEMS]));
  await enter();
  const play = app.play.value as Play;
  server.line.say({ case: 'speech', value: speech(1, 'Hello') });
  assert.deepEqual([play.talk, play.journal, play.greet, app.stage.value], [undefined, undefined, undefined, 'game']);
});
