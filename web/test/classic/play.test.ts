import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shows } from '../../src/play/chat.ts';
import { parseLink, parseMarkup, plain, type Tag } from '../../src/play/markup.ts';
import { progress } from '../../src/play/stats.ts';
import { around } from '../../src/world/around.ts';
import { tileKey, type MapState, type Tile } from '../../src/world/map.ts';
import { commandOf, tellTo } from '../../src/classic/play/chat.ts';
import { Combat } from '../../src/classic/play/combat.ts';
import { blank } from '../../src/classic/play/items.ts';
import { Play } from '../../src/classic/play/play.ts';
import { readStats } from '../../src/classic/play/stats.ts';
import { Receive, Send } from '../../src/classic/protocol/commands.ts';
import { PacketWriter } from '../../src/classic/protocol/packet.ts';
import type { Session } from '../../src/classic/session.ts';

const body = (packet: PacketWriter) => packet.frame().subarray(3);

test('markup becomes a tree, and no mistake loses text', () => {
  assert.deepEqual(parseMarkup('a [b]bold [i]both[/i][/b] z'), ['a ', { name: 'b', value: '', children: ['bold ', { name: 'i', value: '', children: ['both'] }] }, ' z']);
  assert.deepEqual(parseMarkup('[c=#ff0000]red'), [{ name: 'c', value: '#ff0000', children: ['red'] }]);
  assert.equal(plain('[b]a[/i]b[/b][/b]c'), 'abc');
  assert.equal(plain('x [what=5]y[/what] [no'), 'x y [no');
  assert.equal(plain(' []done] &lsqb;b&rsqb; [x=10]'), '[done] [b]');
  assert.equal(plain('[b]'.repeat(5000) + 'deep'), 'deep');
  assert.equal(plain('[constructor]a[/constructor]'), 'a');
});

test('links say what they do, and only web addresses open', () => {
  const link = (text: string) => parseLink(parseMarkup(text)[0] as Tag);
  assert.deepEqual(link('[a]Hello[/a]'), { kind: 'say', text: 'Hello' });
  assert.deepEqual(link('[a=:buy 5 x]Five[/a]'), { kind: 'say', text: 'buy 5 x' });
  assert.deepEqual(link('[a=:/talk 1 a:b]Five[/a]'), { kind: 'say', text: '/talk 1 a:b' });
  assert.deepEqual(link('[a=close:]Bye[/a]'), { kind: 'close', text: '' });
  assert.deepEqual(link('[a=help]say[/a]'), { kind: 'help', topic: 'say' });
  assert.deepEqual(link('[a=#charname]Zed[/a]'), { kind: 'player', name: 'Zed' });
  assert.deepEqual(link('[a=url]https://atrinik.org[/a]'), { kind: 'web', url: 'https://atrinik.org/' });
  assert.equal(link('[a=url:javascript:alert(1)]x[/a]'), undefined);
  assert.equal(link('[a=launch:x]x[/a]'), undefined);
});

test('typed text becomes commands the server knows', () => {
  assert.deepEqual(commandOf(' hello   there '), { send: '/say hello there' });
  assert.deepEqual(commandOf('/shout hi'), { send: '/chat hi' });
  assert.deepEqual(commandOf('/who'), { send: '/who' });
  assert.deepEqual(commandOf('/constructor'), { send: '/constructor' });
  assert.equal(commandOf(' / '), undefined);
  assert.ok('refuse' in commandOf('é'.repeat(130))!);
  assert.equal(tellTo('Zed'), '/tell Zed ');
  assert.equal(tellTo('Two Words'), '/tell "Two Words" ');
  assert.deepEqual([0, 2, 3, 7].map((kind) => [shows('chat', kind), shows('game', kind)]), [[true, true], [false, true], [true, false], [true, false]]);
});

test('stats add up, and an unknown one ends the reading', () => {
  const first = readStats(body(new PacketWriter(Receive.STATS).u8(1).u32(0xffff_fffe).u8(11).u32(1).u32(0).u8(130).u8(0xf6)), new Map());
  assert.deepEqual([...first], [[1, -2], [11, 2 ** 32], [130, -10]]);
  const second = readStats(body(new PacketWriter(Receive.STATS).u8(1).u32(7).u8(99).u8(1).u8(12).u8(9)), first);
  assert.deepEqual([second.get(1), second.get(12), first.get(1)], [7, undefined, -2]);
  assert.throws(() => readStats(Uint8Array.of(1, 0), new Map()), /ends early/);
  assert.deepEqual(progress(1, 500, [0, 0, 2000]), { gained: 500, needed: 2000 });
  assert.deepEqual(progress(2, 5000, [0, 0, 2000]), { gained: 0, needed: 0 });
});

type Creature = [id: number, x: number, y: number, friend?: boolean];
function world(creatures: Creature[], x = 100, y = 50): MapState {
  const level = new Map<number, Tile>();
  for (const [id, cx, cy, friend = false] of creatures) {
    level.set(tileKey(cx, cy), { objects: new Map([[5, { layer: 5, face: 1, flags: 0, target: { id, friend } }]]) } as unknown as Tile);
  }
  return {
    generation: 1, info: { name: '', music: '', weather: '', region: '', regionId: '', path: '' }, width: 17, height: 17,
    player: { x, y, level: 0, subLayer: 0 }, position: [0, 0], levels: new Map([[0, level]]),
  };
}

function fight(state: MapState) {
  const sent: number[][] = [];
  const session = { phase: 'playing', command: (packet: PacketWriter) => sent.push([...packet.frame().subarray(2)]) };
  const now = { state };
  const combat = new Combat(session as unknown as Session, () => now.state);
  const answer = (type: number, id: number, fighting = 0) => combat.receive(body(new PacketWriter(Receive.TARGET).u8(type).string('ff0000').string('Rat').u8(3).u32(id).u8(0).u8(fighting).u8(0)));
  return { combat, now, answer, take: () => sent.splice(0) };
}

test('the nearest come first, and asking again goes round', () => {
  const state = world([[1, 104, 50], [2, 101, 50], [3, 102, 50, true], [4, 200, 50]]);
  assert.deepEqual(around(state).map(({ id }) => id), [2, 3, 1]);
  const { combat, take, answer } = fight(state);
  const asked = () => take().map((packet) => packet.at(-1));
  combat.next(false);
  answer(1, 2);
  combat.next(false);
  answer(1, 1);
  combat.next(false);
  combat.next(true);
  assert.deepEqual(asked(), [2, 1, 2, 3]);
});

test('being hit starts no fight, and the player\u2019s own goes on', () => {
  const { combat, take, answer } = fight(world([[1, 101, 50]]));
  answer(1, 1, 1);
  assert.deepEqual([take(), combat.fighting.value], [[[Send.COMBAT, 0, 0]], false]);
  answer(1, 1, 1);
  assert.deepEqual(take(), [], 'asked for already');
  answer(1, 1, 0);
  answer(1, 1, 1);
  assert.deepEqual([take(), combat.fighting.value], [[[Send.COMBAT, 0, 0]], false], 'and with the next one');
  combat.fight(true);
  answer(1, 1, 0); // The answer to what was asked before.
  answer(1, 1, 1);
  assert.deepEqual([take(), combat.fighting.value], [[[Send.COMBAT, 1, 0]], true]);
  answer(0, 9, 1);
  answer(1, 1, 1);
  assert.deepEqual([take(), combat.fighting.value], [[], true], 'the next enemy is fought, too');
  answer(1, 1, 0); // A guard ends it.
  answer(1, 1, 1);
  assert.deepEqual([take(), combat.fighting.value], [[[Send.COMBAT, 0, 0]], false]);
});

test('the player’s fight goes on after the connection was lost', () => {
  const [before, after] = [fight(world([[1, 101, 50]])), fight(world([[1, 101, 50]]))];
  before.combat.fight(true);
  before.answer(1, 1, 1);
  after.combat.resume(before.combat);
  after.answer(1, 1, 1);
  assert.deepEqual([after.take(), after.combat.fighting.value], [[], true]);
});

test('a target that is put aside for a shot comes back, and to the player it was never gone', () => {
  const { combat, now, take, answer } = fight(world([[1, 101, 50], [2, 99, 50]]));
  const did: number[] = [];
  const run = () => did.push(take().length);
  combat.aside(run);
  assert.deepEqual([did.splice(0), take()], [[0], []], 'there is none');
  answer(1, 1);
  combat.aside(run);
  assert.deepEqual([did.splice(0), take()], [[1], [[Send.TARGET, 1, 9, 8, 0, 0, 0, 0, 1]]]);
  answer(0, 9);
  assert.deepEqual([combat.target.value?.id, combat.aim], [1, 1]);
  answer(1, 1);
  answer(0, 9);
  assert.equal(combat.target.value, undefined, 'only for that shot');
  answer(1, 1);
  now.state = world([[2, 99, 50]]);
  take();
  combat.aside(run);
  assert.deepEqual([did, take()], [[1], []], 'nobody is chosen who is out of sight');
  answer(0, 9);
  assert.equal(combat.target.value, undefined);
});

test('a shot or spell ends the fight and the walk after the enemy, until the player attacks again', () => {
  const { combat, now, take, answer } = fight(world([[1, 104, 50], [2, 99, 50, true]] as never));
  const one = around(now.state).find(({ id }) => id === 1)!;
  combat.rest();
  assert.deepEqual(take(), [], 'nothing goes on');
  combat.attack(one);
  take();
  combat.rest(); // The server has not even answered.
  assert.deepEqual([take(), combat.chasing], [[[Send.MOVE, 0, 0, 0, 0, 0, 0], [Send.COMBAT, 0, 0]], false]);
  answer(1, 1, 1);
  answer(1, 1, 0);
  assert.deepEqual([take(), combat.fighting.value], [[], false]);
  answer(1, 1, 1);
  assert.deepEqual([take(), combat.fighting.value], [[[Send.COMBAT, 0, 0]], false], 'being hit does not start it again');
  answer(1, 1, 0);
  combat.attack(one);
  answer(1, 1, 1);
  assert.equal(combat.fighting.value, true);
});

test('whoever attacks right after a shot fights on, before any answer', () => {
  const { combat, now, take, answer } = fight(world([[1, 101, 50], [2, 99, 50, true]] as never));
  const [one, two] = [1, 2].map((id) => around(now.state).find((each) => each.id === id)!);
  combat.attack(one!);
  answer(1, 1, 1);
  combat.rest();
  assert.equal(combat.fighting.value, false, 'the button and its key go by that');
  take();
  combat.attack(one!);
  assert.deepEqual(take().filter(([command]) => command === Send.COMBAT), [[Send.COMBAT, 1, 0]]);
  answer(1, 1, 0); // The answer to the shot.
  answer(1, 1, 1);
  assert.equal(combat.fighting.value, true);
  now.state = world([[1, 101, 50], [2, 93, 50, true]] as never);
  combat.approach({ ...two!, x: 93 }, () => {});
  take();
  combat.rest();
  assert.deepEqual([take(), combat.chasing], [[[Send.COMBAT, 0, 0]], true], 'the way to a friend goes on');
});

test('a fight that the server refuses is not wanted for ever', (context) => {
  let time = 1000;
  context.mock.method(performance, 'now', () => time);
  const { combat, take, answer } = fight(world([[1, 101, 50]]));
  combat.fight(true);
  answer(1, 1, 0);
  assert.equal(combat.fighting.value, true, 'it has not heard of it yet');
  take();
  time += 1500;
  answer(1, 1, 0);
  assert.equal(combat.fighting.value, false);
  answer(1, 1, 1);
  assert.deepEqual([take(), combat.fighting.value], [[[Send.COMBAT, 0, 0]], false]);
  combat.fight(true);
  take();
  time += 10_000;
  answer(1, 1, 0);
  answer(1, 1, 1);
  assert.deepEqual([take(), combat.fighting.value], [[], true], 'answers may be late');
});

test('the loss of a target shows, however the server answers a shot past it', (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const start = () => {
    const all = fight(world([[1, 101, 50]]));
    all.answer(1, 1);
    all.combat.aside(() => {});
    return all;
  };
  const died = start();
  died.answer(1, 1);
  died.answer(0, 9);
  assert.equal(died.combat.target.value, undefined, 'one answer for both, and then it died');
  const dropped = start();
  dropped.combat.clear();
  dropped.answer(0, 9);
  assert.equal(dropped.combat.target.value, undefined);
  const refused = start();
  refused.answer(0, 9);
  assert.equal(refused.combat.target.value?.id, 1);
  context.mock.timers.tick(1500);
  assert.equal(refused.combat.target.value, undefined);
});

test('keys send what the pointer means, and right-clicks only choose', () => {
  const sent: number[][] = [];
  const session = { phase: 'playing', command: (packet: PacketWriter) => sent.push([...packet.frame().subarray(2)]) };
  const play = new Play(session as unknown as Session, 'Zed');
  Object.defineProperty(play.world, 'state', { get: () => world([[1, 103, 50]]) });
  const { x, y, level, ...target } = around(play.world.state!)[0]!;
  const rat = { placed: { id: 1, level, x, y, object: { layer: 4, face: 1, flags: 0, target } } };
  const take = () => sent.splice(0).filter(([command]) => [Send.FIRE, Send.TARGET, Send.COMBAT].includes(command as never)).map(([command, first]) => [command, first]);
  play.shooting.shoot({ towards: [200, -100] });
  assert.deepEqual(take(), [[Send.FIRE, 1]]);
  play.shooting.shoot({ ...rat, towards: [200, 0] });
  assert.deepEqual(take(), [[Send.TARGET, 1], [Send.FIRE, 0]]);
  play.moving.choose!(rat);
  assert.deepEqual(take(), [[Send.TARGET, 1]]);
  play.combat.target.value = { id: 1, kind: 'enemy', name: 'rat', about: '', color: 'ffffff' };
  play.combat.clear();
  take();
  play.shooting.shoot({ ...rat, towards: [200, 0] });
  assert.deepEqual(take(), [[Send.TARGET, 1], [Send.FIRE, 0]], 'the server has dropped it by now');
  play.shooting.shoot({ ...rat, towards: [200, 0] });
  assert.deepEqual(take(), [[Send.FIRE, 0]], 'it is the target');
  play.moving.choose!({ placed: { ...rat.placed, id: 5, level: level + 1, object: { ...rat.placed.object, target: { ...target, id: 5 } } } } as never);
  assert.deepEqual(take(), [[Send.TARGET, 1]], 'on another level');
  play.combat.attack({ ...target, x, y, level });
  take();
  play.shooting.shoot({ towards: [200, -100] });
  assert.deepEqual(take(), [[Send.COMBAT, 0], [Send.TARGET, 2], [Send.FIRE, 1], [Send.TARGET, 1]]);
  play.shooting.shoot();
  assert.deepEqual(take(), [[Send.FIRE, 0]]);
});

test('choosing somebody ends the walk after another, and starts no fight', () => {
  const { combat, now, take, answer } = fight(world([[1, 104, 50], [2, 96, 50]]));
  const [one, two] = [1, 2].map((wanted) => around(now.state).find(({ id }) => id === wanted)!);
  combat.choose(one!);
  assert.deepEqual([take(), combat.chasing], [[[Send.TARGET, 1, 12, 8, 0, 0, 0, 0, 1]], false]);
  combat.attack(one!);
  answer(1, 1, 1);
  take();
  combat.choose(two!);
  assert.deepEqual([take(), combat.chasing], [[[Send.MOVE, 0, 0, 0, 0, 0, 0], [Send.TARGET, 1, 4, 8, 0, 0, 0, 0, 2]], false]);
});

test('an attack walks after the enemy until it is beside the player', () => {
  const { combat, now, take, answer } = fight(world([[1, 104, 50]]));
  combat.attack(around(now.state)[0]!);
  assert.deepEqual(take(), [[Send.TARGET, 1, 12, 8, 0, 0, 0, 0, 1], [Send.COMBAT, 1, 0], [Send.MOVE_PATH, 12, 8]]);
  answer(1, 1, 1);
  assert.deepEqual(combat.target.value, { id: 1, kind: 'enemy', name: 'Rat', about: 'Level 3 · enemy', color: 'ff0000' });
  combat.moved();
  assert.deepEqual(take(), [], 'the way is known');
  now.state = world([[1, 105, 50]]);
  combat.moved();
  assert.deepEqual(take(), [[Send.MOVE_PATH, 13, 8]]);
  now.state = world([[1, 105, 50]], 104);
  combat.moved();
  assert.deepEqual(take(), []);
  now.state = world([[1, 106, 50]], 104);
  combat.moved();
  assert.equal(take().length, 1);
  combat.stop();
  assert.deepEqual(take(), [[Send.MOVE, 0, 0, 0, 0, 0, 0]], 'the way already asked for ends too');
  combat.stop();
  now.state = world([[1, 108, 50]], 104);
  combat.moved();
  assert.deepEqual(take(), []);
});

test('an enemy lost from sight for a moment is chosen again, a refusing one not forever', () => {
  const { combat, now, take, answer } = fight(world([[1, 101, 50]]));
  const enemy = around(now.state)[0]!;
  combat.attack(enemy, 0);
  answer(1, 1, 1);
  take();
  answer(0, 0, 1);
  now.state = world([]);
  combat.moved(1000);
  assert.deepEqual(take(), []);
  now.state = world([[1, 101, 51]]);
  combat.moved(1100);
  assert.deepEqual(take(), [[Send.TARGET, 1, 9, 9, 0, 0, 0, 0, 1]]);
  answer(1, 1, 1);
  now.state = world([]);
  answer(0, 0, 1);
  combat.moved(5000);
  now.state = world([[1, 101, 51]]);
  combat.moved(9000);
  assert.deepEqual(take(), [[Send.MOVE, 0, 0, 0, 0, 0, 0]], 'gone too long');
  combat.attack(enemy, 10_000);
  take();
  answer(0, 0, 1);
  for (let time = 10_000; time < 30_000; time += 100) combat.moved(time);
  assert.equal(take().filter(([command]) => command === Send.TARGET).length, 6);
});

test('a late answer about an earlier choice does not end the attack', () => {
  const { combat, now, take, answer } = fight(world([[1, 104, 50], [2, 96, 50]]));
  const [one, two] = around(now.state);
  combat.attack(one!, 0);
  combat.attack(two!, 10);
  take();
  answer(1, 1, 1);
  assert.equal(combat.chasing, true);
  combat.moved(600);
  assert.deepEqual(take(), [[Send.TARGET, 1, 4, 8, 0, 0, 0, 0, 2]], 'chosen again if the first choice stays');
  answer(1, 2, 1);
  combat.moved(1200);
  assert.deepEqual(take().filter(([command]) => command === Send.TARGET), []);
});

test('the choice begins with the nearest once the target is let go, and passes over the present one', () => {
  const { combat, take, answer } = fight(world([[1, 101, 50], [2, 107, 50]]));
  const asked = () => take().filter(([command, kind]) => command === Send.TARGET && kind === 1).map((packet) => packet.at(-1));
  combat.next(false);
  answer(1, 1);
  combat.clear();
  answer(0, 0);
  combat.next(false);
  answer(1, 1);
  assert.deepEqual(asked(), [1, 1]);
  for (const id of [2, 1, 2]) {
    combat.next(false);
    answer(1, id);
  }
  assert.deepEqual(asked(), [2, 1, 2]);
});

test('an enemy that cannot be chosen does not hide the others', () => {
  const { combat, take, answer } = fight(world([[1, 101, 50], [2, 102, 50], [3, 103, 50]]));
  const asked = [1000, 1500, 2000, 9000].map((time) => {
    combat.next(false, time);
    const id = take()[0]!.at(-1)!;
    if (id === 2) answer(0, 0);
    else answer(1, id);
    if (time === 2000) answer(0, 0); // It died.
    return id;
  });
  assert.deepEqual(asked, [1, 2, 3, 1]);
});

test('messages are kept short and few, and a party name is shown as it is', () => {
  const play = new Play({ phase: 'playing' } as Session, 'Zed');
  for (let i = 0; i < 400; i += 1) play.message({ kind: 2, color: 'ffffff', text: 'x'.repeat(20_000) });
  assert.deepEqual([play.lines.value.length, play.lines.value[0]!.text.length], [300, 8000]);
  play.message({ kind: 7, color: 'ffff33', text: '[a=#charname]Bob[/a]: [b] Bob says: hi' });
  assert.equal(plain(play.lines.value.at(-1)!.text), 'Bob: [b] Bob says: hi');
});

test('the name of a place within a map stays until the map changes', () => {
  const play = new Play({ phase: 'playing' } as Session, 'Zed');
  const map = (name: string) => ({ name, music: '', weather: '', region: '', regionId: '', path: '' });
  const town = map('Town');
  play.entered(town);
  play.receive({ command: Receive.MAPSTATS, body: body(new PacketWriter(Receive.MAPSTATS).u8(1).string('Market')) });
  play.entered(town);
  assert.equal(play.place.value, 'Market');
  play.entered(map('Cave'));
  assert.equal(play.place.value, 'Cave');
});

test('the time the server tells goes on by itself', () => {
  const play = new Play({ phase: 'playing' } as Session, 'Zed');
  const before = performance.now();
  play.receive({ command: Receive.MAPSTATS, body: body(new PacketWriter(Receive.MAPSTATS).u8(2).string('x').u8(5).u32(0).u32(7200).u32(3125)) });
  assert.equal(play.music.value, 'x');
  play.entered({ name: 'Peak', music: '', weather: 'snow_light', region: '', regionId: '', path: '' });
  assert.equal(play.world.weather, 'snow_light');
  play.receive({ command: Receive.MAPSTATS, body: body(new PacketWriter(Receive.MAPSTATS).u8(3).string('none').u8(2).string('y')) });
  assert.deepEqual([play.world.weather, play.music.value], ['none', 'y'], 'a place within the map has its own');
  const after = performance.now();
  assert.ok(play.clock.read(after)! >= 7200 && play.clock.read(before)! === 7200);
  assert.ok(Math.abs(play.clock.read(after + 3125)! - 7260) < 5);
});

test('a long text full of open brackets is read quickly', () => {
  const start = performance.now();
  parseMarkup('[a='.repeat(100_000));
  assert.ok(performance.now() - start < 1000);
});

test('a friend, or another target, is not walked after', () => {
  const { combat, now, take, answer } = fight(world([[1, 104, 50]]));
  for (const [type, id] of [[1, 2], [3, 1]] as const) {
    combat.attack(around(now.state)[0]!);
    answer(1, 1);
    answer(type, id);
    take();
    now.state = world([[1, 107, 50]]);
    combat.moved();
    assert.deepEqual(take(), []);
    now.state = world([[1, 104, 50]]);
  }
  assert.equal(combat.target.value?.kind, 'friend');
});

test('no word of a press that came too early, and slots make a wand ready once', () => {
  const sent: number[][] = [];
  const session = { phase: 'playing', command: (packet: PacketWriter) => sent.push([...packet.frame().subarray(2)]) };
  const play = new Play(session as unknown as Session, 'Zed');
  const stats = (write: (packet: PacketWriter) => PacketWriter) => play.receive({ command: Receive.STATS, body: body(write(new PacketWriter(Receive.STATS))) });
  const take = () => sent.splice(0).map(([command, ...rest]) => [command, command === Send.FIRE ? rest[4] : rest[0]]);
  for (const text of ['You are still recovering.', 'You have no arrows left.']) play.message({ kind: 2, color: 'ffffff', text } as Parameters<Play['message']>[0]);
  assert.deepEqual(play.lines.value.map(({ text }) => text), ['You have no arrows left.']);
  play.firing.press(5);
  stats((packet) => packet.u8(36).u8(0x3f).u8(0x80).u8(0).u8(0)); // 1 s
  play.firing.press(5);
  assert.deepEqual(take(), [[Send.FIRE, 5]]);
  stats((packet) => packet.u8(36).u32(0));

  const wand = { ...blank(4, 1), type: 109, name: 'wand' };
  play.quick(wand);
  play.quick(wand);
  assert.deepEqual(take().length, 1, 'a double click makes it ready and does not put it away');
  assert.equal(play.fires(wand), false);
  stats((packet) => packet.u8(113).u32(4));
  assert.equal(play.fires(wand), true);
  assert.equal(play.world.shot, undefined, 'spells are no shots');
  play.firing.press(4);
  assert.ok(Math.abs(play.world.shot! - performance.now()) < 1000, 'using it is');
});
