import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { App, RETRIES } from '../../src/app.ts';
import { complaint } from '../../src/assets/rules.ts';
import { change } from '../../src/settings.ts';
import { classic } from '../../src/classic/index.ts';
import { Receive } from '../../src/classic/protocol/commands.ts';
import { PacketWriter } from '../../src/classic/protocol/packet.ts';
import { parseRules } from '../../src/classic/rules.ts';
import { until } from '../until.ts';
import { FakeServer, SETTINGS } from './fake-server.ts';

const SERVER = { id: 'x', name: 'Test', players: 0, version: '', comment: '', accessRequired: false, protocol: 'classic', address: 'ws://test/' } as const;

/** A server that knows one account with these characters. */
function normal(server: FakeServer, names: string[]): void {
  server.answer = (command, body) => {
    if (command !== 7) return;
    const kind = body.u8();
    if (kind === 1 && body.string() === 'zeds') return server.characters(...names);
    if (kind === 1) { server.say('No such account.', 'ff3030'); return server.send(new PacketWriter(Receive.CHARACTERS)); }
    if (kind === 2) return server.say('That account name is already registered.', 'ff3030');
    if (kind === 3) return server.player(body.string());
    const name = body.string();
    if (name === 'Taken') return server.say('Character with that name already exists.', 'ff3030');
    names.push(name);
    server.characters(...names);
  };
}

function start(t: TestContext, names = ['Zed']) {
  const servers: FakeServer[] = [];
  const later: { run(): void; milliseconds: number }[] = [];
  const clock = { now: 0, refuse: false, missing: false, prepare: (_: FakeServer) => {} };
  const app = new App({
    servers: () => Promise.reject(new Error('offline')), extra: [SERVER], page: 'http://test/',
    part: async () => { if (clock.missing) throw new Error('a part of the game could not be loaded'); return classic(async () => {
      if (clock.refuse) throw new Error('could not reach the gateway');
      const server = new FakeServer();
      normal(server, names);
      clock.prepare(server);
      servers.push(server);
      return server;
    }); },
    world: () => ({ view: undefined as never, zoom: 1, smooth: false, effects: 'still', weather: { share: 'off', thinned: 1 }, stop() {} }),
    now: () => clock.now,
    later(run, milliseconds) {
      const entry = { run, milliseconds };
      later.push(entry);
      return () => void later.splice(later.indexOf(entry) >>> 0, 1);
    },
  });
  t.after(() => app.leave());
  app.choose(SERVER);
  const play = async () => {
    await app.logIn('zeds', 'secret');
    await until(() => app.stage.value === 'characters', 'the login');
    app.enter('Zed');
    await until(() => app.stage.value === 'game', 'entering');
  };
  return { app, servers, later, clock, play };
}

test('without the list, the official server is still offered', async (t) => {
  const { app } = start(t);
  await app.loadServers();
  assert.match(app.listError.value, /offline/);
  assert.deepEqual(app.servers.value.map(({ name }) => name), ['Test', 'Atrinik Official Server']);
});

test('a login that the server would leave unanswered is refused here', async (t) => {
  const { app, servers } = start(t);
  await app.logIn('z!', 'secret');
  await until(() => app.error.value !== '', 'the refusal');
  assert.match(app.error.value, /4 to 16 characters/);
  assert.equal(servers[0]!.commands.length, 0);
  assert.ok(servers[0]!.ended);
  assert.equal(app.busy.value, '');
});

test('the server’s own reason is shown for a refused login and account', async (t) => {
  const { app } = start(t);
  await app.logIn('nobody', 'secret');
  await until(() => app.error.value !== '', 'the refusal');
  assert.equal(app.error.value, 'No such account.');
  await app.logIn('zeds', 'secret', true);
  await until(() => app.error.value.includes('registered'), 'the refusal');
  assert.equal(app.stage.value, 'login');
});

test('a new character joins the list, and a taken name is reported', async (t) => {
  const { app } = start(t, []);
  await app.logIn('zeds', 'secret');
  await until(() => app.stage.value === 'characters', 'the login');
  app.create('Al', 'human_male');
  assert.match(app.error.value, /4 to 20/);
  app.create('Taken', 'human_male');
  await until(() => app.busy.value === '', 'the answer');
  assert.match(app.error.value, /already exists/);
  app.create('Alfred', 'human_male');
  await until(() => app.characters.value.length === 1, 'the character');
  assert.equal(app.error.value, '');
});

test('a lost connection leads back into the game, and keeps the messages', async (t) => {
  const { app, servers, later, clock, play } = start(t);
  await play();
  servers[0]!.say('Hello');
  await until(() => app.play.value!.lines.value.length === 1, 'the message');
  servers[0]!.lose('connection lost');
  await until(() => app.lost.value !== undefined, 'the loss');
  assert.equal(app.lost.value!.retrying, true);
  assert.deepEqual(later.map(({ milliseconds }) => milliseconds), [RETRIES[0]]);
  clock.refuse = true;
  later.shift()!.run();
  await until(() => later.length === 1, 'the second try');
  assert.equal(later[0]!.milliseconds, RETRIES[1]);
  clock.refuse = false;
  later.shift()!.run();
  await until(() => app.lost.value === undefined, 'coming back');
  assert.equal(app.stage.value, 'game');
  assert.equal(app.play.value!.lines.value[0]!.text, 'Hello');
  // Thrown out again at once: another device plays this character, so leave it alone.
  clock.now += 5000;
  servers.at(-1)!.lose('connection lost');
  await until(() => app.lost.value !== undefined, 'the second loss');
  assert.equal(app.lost.value!.retrying, false);
  assert.equal(later.length, 0);
});

test('it gives up after the last try, and does not fight the server or the setting', async (t) => {
  const { app, servers, later, clock, play } = start(t);
  await play();
  clock.refuse = true;
  servers[0]!.lose('connection lost');
  for (const wait of RETRIES) {
    await until(() => later.length === 1, 'a try');
    assert.equal(later[0]!.milliseconds, wait);
    later.shift()!.run();
  }
  await until(() => app.lost.value?.retrying === false, 'giving up');
  clock.refuse = false;
  await app.comeBack();
  await until(() => app.lost.value === undefined, 'coming back by hand');
  clock.now += 60_000;
  servers.at(-1)!.finish();
  servers.at(-1)!.lose('');
  await until(() => app.lost.value !== undefined, 'the end');
  assert.equal(app.lost.value!.retrying, false);
  await app.comeBack();
  await until(() => app.lost.value === undefined, 'coming back by hand');
  clock.now += 60_000;
  change({ reconnect: false });
  t.after(() => change({ reconnect: true }));
  servers.at(-1)!.lose('connection lost');
  await until(() => app.lost.value !== undefined, 'the loss');
  assert.equal(app.lost.value!.retrying, false);
});

test('a refusal while entering leads back with its reason, and an old one is forgotten', async (t) => {
  const { app, servers, later } = start(t);
  await app.logIn('zeds', 'secret');
  await until(() => app.stage.value === 'characters', 'the login');
  servers[0]!.answer = () => servers[0]!.say('No such character.', 'ff3030');
  app.enter('Zed');
  await until(() => later.length === 1, 'the refusal');
  later.shift()!.run();
  assert.deepEqual([app.error.value, app.busy.value, app.stage.value], ['No such character.', '', 'login']);
  await app.logIn('zeds', 'secret');
  await until(() => app.stage.value === 'characters', 'the login');
  app.create('Taken', 'human_male');
  await until(() => app.busy.value === '', 'the answer');
  servers.at(-1)!.lose('connection lost');
  await until(() => app.stage.value === 'login', 'the loss');
  assert.equal(app.error.value, 'Disconnected: connection lost');
});

test('coming back goes on after a passing refusal, and stops after a final one', async (t) => {
  const { app, servers, later, clock, play } = start(t);
  await play();
  let refusal = 'Authentication is temporarily busy; please retry shortly.';
  clock.prepare = (server) => { server.answer = () => { server.say(refusal, 'ff3030'); server.send(new PacketWriter(Receive.CHARACTERS)); }; };
  servers[0]!.lose('connection lost');
  await until(() => later.length === 1, 'the first try');
  later.shift()!.run();
  await until(() => later.length === 1, 'the next try');
  assert.deepEqual(app.lost.value, { reason: refusal, retrying: true });
  refusal = 'Invalid password.';
  later.shift()!.run();
  await until(() => app.lost.value?.reason === refusal, 'the end');
  assert.equal(app.lost.value!.retrying, false);
  assert.equal(later.length, 0);
});

test('a connection lost while logging in again keeps one try waiting', async (t) => {
  const { app, servers, later, clock, play } = start(t);
  await play();
  servers[0]!.lose('connection lost');
  await until(() => later.length === 1, 'the first try');
  clock.prepare = (server) => { server.silent = true; };
  later.shift()!.run();
  await until(() => servers.length === 2 && app.busy.value === 'Logging in…', 'the login');
  servers[1]!.lose('connection lost');
  await until(() => later.length === 1, 'the next try');
  await new Promise((done) => setTimeout(done, 30));
  assert.deepEqual([app.lost.value!.retrying, later.length], [true, 1]);
  change({ reconnect: false });
  t.after(() => change({ reconnect: true }));
  later.shift()!.run();
  assert.equal(app.lost.value!.retrying, false);
});

test('an access code is asked for, and used again to come back', async (t) => {
  const { app, servers, clock } = start(t);
  clock.prepare = (server) => { server.code = 'ABCDEFGHJKMNPQRS'; };
  await app.logIn('zeds', 'secret');
  await until(() => app.needsCode.value, 'the question');
  await app.logIn('zeds', 'secret', false, 'abcd-efgh-jkmn-pqrs');
  await until(() => app.stage.value === 'characters', 'the login');
  await app.changeCharacter();
  await until(() => app.characters.value.length === 1, 'the list');
  assert.equal(servers.length, 3);
});

test('a server that is lost or talks nonsense is told from one that ends the game', async (t) => {
  const { app, servers, clock, play } = start(t);
  await play();
  servers[0]!.finish(1);
  servers[0]!.lose('');
  await until(() => app.lost.value !== undefined, 'the loss');
  assert.equal(app.lost.value!.retrying, true);
  await app.comeBack();
  await until(() => app.lost.value === undefined, 'coming back');
  clock.now += 60_000;
  assert.throws(() => servers[1]!.raw(0, 0));
  servers[1]!.lose('invalid');
  await until(() => app.lost.value !== undefined, 'the end');
  assert.equal(app.lost.value!.retrying, false);
});

test('leaving while connecting ends the connection that arrives late', async (t) => {
  const { app, servers, clock } = start(t);
  clock.prepare = () => app.backToServers();
  await app.logIn('zeds', 'secret');
  await until(() => servers[0]?.ended === true, 'the end');
  assert.deepEqual([app.stage.value, app.busy.value, app.error.value], ['servers', '', '']);
});

test('without its part of the client, a server cannot be reached, and the next try asks for it again', async (t) => {
  const { app, clock } = start(t);
  clock.missing = true;
  await app.loadServers();
  assert.equal(app.error.value, '', 'nobody has asked for it yet');
  await app.logIn('zeds', 'secret');
  assert.deepEqual([app.stage.value, app.busy.value, app.error.value], ['login', '', 'Could not connect: a part of the game could not be loaded']);
  clock.missing = false;
  await app.logIn('zeds', 'secret');
  await until(() => app.stage.value === 'characters', 'the login');
});

test('changing the character goes through a new connection', async (t) => {
  const { app, servers, play } = start(t, ['Zed', 'Alfred']);
  await play();
  await app.changeCharacter();
  await until(() => app.characters.value.length === 2 && app.busy.value === '', 'the list');
  assert.ok(servers[0]!.ended);
  assert.equal(app.play.value, undefined);
  app.leave();
  assert.ok(servers[1]!.ended);
  assert.equal(app.stage.value, 'login');
  await app.changeCharacter();
  assert.equal(servers.length, 2, 'the password is forgotten');
});

test('reads the server’s rules', () => {
  const rules = parseRules(SETTINGS);
  assert.deepEqual(rules.races, [{ name: 'Human', description: 'Fit for any trade.', forms: [
    { gender: 'male', archetype: 'human_male', face: 'man.111' }, { gender: 'female', archetype: 'human_female', face: 'woman.111' }] }]);
  assert.deepEqual(rules.levels, [0, 0, 2000]);
  assert.deepEqual(rules.protections, ['Impact', 'Slash']);
  assert.equal(complaint('A password', 'two words', rules.password), '');
  assert.match(complaint('A password', 'Capitals', rules.password), /“C”/);
  assert.equal(parseRules(`${SETTINGS.replaceAll('\n', '\r\n')}\u2028`).races.length, 1);
  assert.throws(() => parseRules('level 5\n0\n'), /levels/);
  assert.throws(() => parseRules(''), /limits/);
});
