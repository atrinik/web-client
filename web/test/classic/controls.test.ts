import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Controls, type Target } from '../../src/controls.ts';
import type { MapObject, MapState } from '../../src/world/map.ts';
import { Send } from '../../src/classic/protocol/commands.ts';
import type { PacketWriter } from '../../src/classic/protocol/packet.ts';
import type { Session } from '../../src/classic/session.ts';
import { direction, pointedTo, Walker } from '../../src/classic/walker.ts';

const state = (x = 100, y = 50, generation = 1): MapState => ({
  generation, info: { name: '', music: '', weather: '', region: '', regionId: '', path: '' }, width: 17, height: 17,
  player: { x, y, level: 0, subLayer: 0 }, position: [0, 0], levels: new Map(),
});

function start(context: TestContext) {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const canvas = new EventTarget();
  const sent: number[][] = [];
  const session = { phase: 'playing', command: (packet: PacketWriter) => sent.push([...packet.frame().subarray(2)]) };
  let now = state();
  const stop = new AbortController();
  const calls: unknown[] = [];
  const actions = { creature: ({ x, y }: { x: number; y: number }) => calls.push([x, y]), choose: ({ x, y }: { x: number; y: number }) => calls.push(['choose', x, y]), walk: () => calls.push('walk') };
  const walker = new Walker(session as unknown as Session, () => now, actions);
  const controls = new Controls(canvas as HTMLElement, walker, () => ({}), stop.signal, canvas);
  const key = (type: string, code: string, more = {}) => canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code, ...more }));
  return {
    sent, calls, controls, walker, key, canvas, stop, session,
    move: (next: MapState) => { now = next; walker.moved(next); },
    tick: (ms: number) => context.mock.timers.tick(ms),
    take: () => sent.splice(0),
  };
}
const placed = (x: number, y: number, object: Partial<MapObject>, level = 0): Target => ({ placed: { id: 1, level, x, y, object: { layer: 4, face: 1, flags: 0, ...object } } });

test('keys point where they do on the screen', () => {
  assert.deepEqual([[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, 0]].map(([x, y]) => direction(x!, y!)), [8, 1, 2, 3, 4, 5, 6, 7, 0]);
});

test('a tap takes one step; holding walks until the key is let go', (context) => {
  const { key, take, tick } = start(context);
  key('keydown', 'ArrowUp');
  key('keyup', 'ArrowUp');
  tick(1000);
  assert.deepEqual(take(), [[Send.MOVE, 8, 0, 0, 0, 0, 0]]);
  key('keydown', 'KeyD');
  key('keydown', 'KeyD', { repeat: true });
  tick(119);
  assert.deepEqual(take(), [[Send.MOVE, 2, 0, 0, 0, 0, 0]]);
  tick(1);
  const [[, towards, run, ...epoch]] = take() as [number[]];
  assert.deepEqual([towards, run], [2, 1]);
  assert.notDeepEqual(epoch, [0, 0, 0, 0]);
  key('keyup', 'KeyD');
  assert.deepEqual(take(), [[Send.CLEAR, Send.MOVE, ...epoch]]);
});

test('turns without stopping, and stops when the page loses the keys', (context) => {
  const { key, take, tick, canvas } = start(context);
  key('keydown', 'ArrowUp');
  tick(200);
  take();
  key('keydown', 'ArrowRight');
  const [stop, go, ...rest] = take();
  assert.deepEqual([stop!.slice(0, 2), go!.slice(0, 3), rest], [[Send.CLEAR, Send.MOVE], [Send.MOVE, 1, 1], []]);
  canvas.dispatchEvent(new Event('blur'));
  assert.deepEqual(take().map(([command]) => command), [Send.CLEAR]);
});

test('a finger walks as the keys do, and together with them', (context) => {
  const { controls, key, take, tick, canvas, session, calls } = start(context);
  controls.steer(1, 0);
  assert.deepEqual(take(), [[Send.MOVE, 2, 0, 0, 0, 0, 0]]);
  tick(120);
  const [[, towards, run, ...epoch]] = take() as [number[]];
  assert.deepEqual([towards, run], [2, 1]);
  controls.steer(1, 0);
  assert.deepEqual(take(), [], 'the same again is nothing new');
  key('keydown', 'ArrowUp');
  assert.deepEqual(take().map(([command, to]) => [command, to]), [[Send.CLEAR, Send.MOVE], [Send.MOVE, 1]]);
  key('keyup', 'ArrowUp');
  const [, [, , , ...again]] = take() as [number[], number[]];
  controls.steer(0, 0);
  assert.deepEqual(take(), [[Send.CLEAR, Send.MOVE, ...again]]);
  assert.notDeepEqual(again, epoch);
  session.phase = 'closed';
  controls.steer(1, 0);
  session.phase = 'playing';
  calls.splice(0);
  // A tap is told apart from this elsewhere.
  canvas.dispatchEvent(Object.assign(new Event('pointerdown'), { button: 0, pointerType: 'touch' }));
  assert.deepEqual([take(), calls], [[], []]);
});

test('leaves other keys and shortcuts to the browser', (context) => {
  const { key, sent } = start(context);
  assert.equal(key('keydown', 'KeyR'), true);
  assert.equal(key('keydown', 'KeyD', { ctrlKey: true }), true);
  assert.equal(key('keydown', 'KeyD'), false);
  assert.equal(sent.length, 1);
});

test('clicks: creatures are left to the game, things and ground walked to', (context) => {
  const { walker, take, session, calls } = start(context);
  walker.click(placed(102, 49, { layer: 5, target: { id: 0x01020304, friend: false } }, 1));
  walker.click({ ...placed(103, 50, { layer: 2 }), tile: [104, 51, 0] });
  walker.click({ ...placed(103, 50, { layer: 4 }), tile: [104, 51, 0] });
  walker.click({ tile: [100, 50, 0] });
  assert.deepEqual(take().slice(0, 2), [[Send.MOVE_PATH, 11, 8], [Send.MOVE_PATH, 12, 9]]);
  assert.deepEqual(calls, [[102, 49], 'walk', 'walk', 'walk']);
  walker.click({ tile: [109, 50, 0] });
  walker.click({ tile: [101, 50, 1] });
  walker.click({});
  session.phase = 'closed';
  walker.click({ tile: [101, 50, 0] });
  assert.deepEqual(take(), []);
});

test('uses a way out on arrival, unless it already worked', (context) => {
  const apply = [Send.PLAYER_CMD, ...Buffer.from('/apply\0')];
  const { walker, take, tick, move } = start(context);
  const walk = () => { walker.click(placed(102, 50, { exit: true })); take(); };
  walk();
  move(state(101));
  tick(5000);
  assert.deepEqual(take(), []);
  move(state(102));
  tick(599);
  move(state(102));
  tick(1);
  assert.deepEqual(take(), [apply]);
  move(state(100));
  walk();
  move(state(102));
  move(state(102, 50, 2));
  tick(5000);
  assert.deepEqual(take(), []);
});

test('nothing goes out by itself once the game is over', (context) => {
  const { key, walker, take, tick, move } = start(context);
  key('keydown', 'ArrowUp');
  walker.stop();
  tick(1000);
  assert.deepEqual(take(), [[Send.MOVE, 8, 0, 0, 0, 0, 0]]);
  walker.click(placed(102, 50, { exit: true }));
  take();
  move(state(102));
  walker.stop();
  tick(1000);
  assert.deepEqual(take(), []);
});

test('somebody is chosen without a step, and nothing else is', (context) => {
  const { walker, calls, take, session } = start(context);
  const [rat, tree] = [placed(103, 50, { target: { id: 9, friend: false } }), placed(103, 50, {})];
  assert.deepEqual([walker.isSomeone(rat), walker.isSomeone(tree), walker.isSomeone({})], [true, false, false]);
  walker.choose(rat);
  walker.choose(tree);
  session.phase = 'closed';
  walker.choose(rat);
  assert.deepEqual([calls, take()], [[['choose', 103, 50]], []]);
});

test('the pointer means one of eight directions along the tilted ground', () => {
  const to = (right: number, down: number) => pointedTo({ towards: [right, down] });
  assert.deepEqual([to(0, -100), to(200, -100), to(200, 0), to(200, 100), to(0, 100), to(-200, 100), to(-200, 0), to(-200, -100)], [8, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(pointedTo({}), 0);
});
