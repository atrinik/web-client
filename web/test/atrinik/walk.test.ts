import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Position, Self, Walking } from '@atrinik/play-protocol';
import { STEP_MS, tileOf, towards, UNITS_PER_TILE, Walk, type Direction, type Floor, type Ground, type Spot } from '../../src/atrinik/walk.ts';
import { findWay, Way } from '../../src/atrinik/way.ts';
import { Walker } from '@seraphinastudios/tilewright-pack/walk';

const RULE = { radius: 0.3, speed: 0.34, maxClimb: 12, thingRadius: 358 } as Walking;
const EAST: Direction = [127, 0];

/** A place drawn with letters: `#` wall, `T` tree, `D` door, `L` locked door, `1` to `9` that many times 8 higher. */
class Drawing {
  readonly rows: readonly string[];
  readonly open = new Set<string>();
  constructor(...rows: string[]) { this.rows = rows; }
  at(x: number, y: number): string { return this.rows[y]?.[x] ?? '#'; }
  ground(open: { has(name: string): boolean }, through = false): Ground {
    return (x, y) => {
      const what = this.at(x, y);
      const isShut = what === 'L' || (what === 'D' && !through && !this.open.has(`0 ${x} ${y}`) && !open.has(`0 ${x} ${y}`));
      return { height: Number(what) * 8 || 0, solid: what === '#' || isShut, radius: what === 'T' ? RULE.thingRadius : 0 };
    };
  }
}
const middle = (x: number, y: number, level = 0): Spot => ({ level, x: (x + 0.5) * UNITS_PER_TILE, y: (y + 0.5) * UNITS_PER_TILE });
const position = (spot: Spot) => ({ ...spot, aboveGround: 0 }) as Position;
const self = (lastStep: number, spot: Spot) => ({ lastStep, position: position(spot) }) as Self;

interface Conditions { readonly delay?: number; readonly loses?: (message: number) => boolean; readonly frame?: number; readonly doorTicks?: number }

/** A server and a line to it, by a clock that the test turns. It makes one step in each tick, or two if some wait, as the real one does. */
function start(drawing: Drawing, from: Spot, { delay = 0, loses = () => false, frame = 10 }: Conditions = {}) {
  const around = { now: 0, direction: undefined as Direction | undefined | ((at: Spot) => Direction | undefined), waits: false, cut: false, shove: undefined as Spot | undefined };
  const locked: string[] = [];
  let opened: ReadonlyMap<string, unknown> = new Map();
  const mail: { at: number; run(): void }[] = [];
  let sent = 0;
  const post = (run: () => void) => {
    sent += 1;
    if (!loses(sent)) mail.push({ at: around.now + delay, run });
  };
  const messages: { last: number; count: number }[] = [];
  const server = { spot: from, last: 0, tick: 1, queue: new Map<number, Direction>(), doors: new Map<string, number>(), said: 0 };
  const known = new Set<string>();
  const floor: Floor = {
    ground: () => drawing.ground({ has: (name) => opened.has(name) || known.has(name) }),
    waits: () => around.waits,
    door: (_, { x, y }) => (drawing.at(x, y) === 'L' ? 'locked' : drawing.at(x, y) === 'D' && !known.has(`0 ${x} ${y}`) ? 'opens' : undefined),
    open: (doors) => (opened = new Map(doors)),
  };
  const walk = new Walk({
    floor, want: (at) => (typeof around.direction === 'function' ? around.direction(at) : around.direction), locked: (_, { x, y }) => locked.push(`${x} ${y}`), jumped() {},
    send: (last, steps) => {
      messages.push({ last, count: steps.length });
      post(() => steps.forEach((step, at) => {
        const number = last - steps.length + 1 + at;
        if (number > server.last) server.queue.set(number, step);
      }));
    },
  });
  walk.arrived(1, 1, RULE, self(0, from));
  walk.look();
  const walker = new Walker(RULE);
  const tick = () => {
    server.tick += 1;
    let moved = false;
    for (let left = server.queue.size > 1 ? 2 : 1; left > 0 && server.queue.size > 0; left -= 1) {
      const next = Math.min(...server.queue.keys());
      const direction = server.queue.get(next)!;
      server.queue.delete(next);
      server.last = next;
      const { x, y, touched } = walker.step(drawing.ground(server.doors), server.spot, ...direction);
      server.spot = { ...server.spot, x, y };
      for (const at of touched) if (drawing.at(at.x, at.y) === 'D' && !server.doors.has(`0 ${at.x} ${at.y}`)) {
        const name = `0 ${at.x} ${at.y}`;
        server.doors.set(name, server.tick);
        const { tick } = server;
        server.said += 1;
        post(() => {
          known.add(name);
          walk.saw(tick, undefined, around.now);
        });
      }
      moved = true;
    }
    if (around.shove) {
      [server.spot, around.shove, moved] = [around.shove, undefined, true];
    }
    if (!moved) return;
    const { tick, said } = server;
    const told = self(server.last, server.spot);
    post(() => walk.told(tick, 1, said, told, around.now));
  };
  /** Lets time go by, with frames and ticks of the server. */
  const pass = (milliseconds: number, each?: () => void) => {
    for (const end = around.now + milliseconds; around.now < end;) {
      around.now += 1;
      if (!around.cut) while (mail[0] && mail[0].at <= around.now) mail.shift()!.run();
      if (around.now % STEP_MS === 25) tick();
      if (around.now % frame === 0) {
        walk.advance(around.now);
        each?.();
      }
    }
  };
  return { around, walk, server, pass, messages, locked, floor };
}
const FIELD = Array<string>(9).fill('.'.repeat(60));
const same = (walk: Walk, server: { spot: Spot }) => assert.deepEqual({ x: walk.spot.x, y: walk.spot.y }, { x: server.spot.x, y: server.spot.y });

test('a step is made at once and twenty times a second, with the last five in each message', () => {
  const { around, walk, pass, messages, server } = start(new Drawing(...FIELD), middle(2, 4));
  around.direction = EAST;
  walk.advance(0);
  assert.equal(walk.steps, 1);
  pass(1000);
  assert.ok(walk.steps >= 20 && walk.steps <= 21, `${walk.steps}`);
  assert.deepEqual([messages[0]!.count, messages.at(-1)!.count <= 5], [1, true]);
  around.direction = undefined;
  pass(300);
  same(walk, server);
  assert.ok(walk.idle);
  const { length } = messages;
  pass(1000);
  assert.equal(messages.length, length, 'who stands still says nothing');
  assert.equal(walk.corrections, 0);
});

const WINDING = new Drawing(
  '####################',
  '#.....T...#....12..#',
  '#..T......D....13..#',
  '#.....#...#....12..#',
  '#.T...#...#..T.....#',
  '####################',
);
/** Pushes about by a fixed list, against walls, trees, ledges and doors. */
const wander = (now: () => number): Direction => ([[127, 0], [127, 40], [90, -127], [127, 0], [-30, 127], [127, 10], [127, -20], [0, 127]] as const)[Math.floor(now() / 430) % 8]!;

for (const [name, conditions] of Object.entries({
  'a good line': {}, 'a slow one': { delay: 120 }, 'a very slow one': { delay: 400 },
  'one that loses every third message': { delay: 40, loses: (message: number) => message % 3 === 0 },
  'few frames': { delay: 40, frame: 200 },
} satisfies Record<string, Conditions>)) test(`the server never has to correct anybody who walks: ${name}`, () => {
  const { around, walk, pass, server } = start(WINDING, middle(1, 1), conditions);
  around.direction = () => wander(() => around.now);
  pass(9000);
  around.direction = undefined;
  pass(3000);
  assert.equal(walk.corrections, 0, `${walk.furthest}`);
  same(walk, server);
  assert.ok(tileOf(walk.spot).x > 10, 'through the door');
});

test('after a correction the character glides to its place, without a jump', () => {
  const { around, walk, pass, server } = start(new Drawing(...FIELD), middle(5, 4), { delay: 60 });
  around.direction = EAST;
  pass(500);
  around.shove = { ...server.spot, y: server.spot.y + 500 };
  let [last, furthest] = [walk.shown(around.now), 0];
  pass(600, () => {
    const shown = walk.shown(around.now);
    furthest = Math.max(furthest, Math.hypot(shown.x - last.x, shown.y - last.y));
    last = shown;
  });
  assert.equal(walk.corrections, 1);
  assert.ok(furthest < 200, `${furthest} units in a frame of 10 ms`);
  assert.equal(Math.round(last.y), server.spot.y);
});

test('somebody taken far away or to another level is there at once', () => {
  const { around, walk, pass } = start(new Drawing(...FIELD), middle(5, 4));
  around.shove = middle(30, 4);
  pass(100);
  assert.deepEqual([walk.shown(around.now), walk.jumps, walk.corrections], [middle(30, 4), 2, 0]);
  around.shove = middle(30, 4, 1);
  pass(100);
  assert.deepEqual([walk.shown(around.now).level, walk.jumps], [1, 3]);
});

test('what is drawn goes on evenly while the server confirms', () => {
  const { around, walk, pass } = start(new Drawing(...FIELD), middle(2, 4), { delay: 3, frame: 5 });
  around.direction = EAST;
  pass(400);
  let last = walk.shown(around.now).x;
  const moves: number[] = [];
  pass(1000, () => {
    const { x } = walk.shown(around.now);
    moves.push(x - last);
    last = x;
  });
  // 0.34 tiles in 50 ms are 35 units in 5 ms.
  assert.ok(Math.min(...moves) > 30 && Math.max(...moves) < 40, `${Math.min(...moves)} to ${Math.max(...moves)}`);
});

test('on a line that hangs the character stops after a while and goes on later', () => {
  const { around, walk, pass, server } = start(new Drawing(...FIELD), middle(2, 4));
  around.direction = EAST;
  pass(500);
  around.cut = true;
  pass(5000);
  const { steps } = walk;
  assert.ok(steps <= 10 + 21, `${steps}`);
  assert.equal(walk.moving, false);
  around.cut = false;
  pass(1000);
  assert.ok(walk.steps > steps);
  around.direction = undefined;
  pass(1000);
  same(walk, server);
});

test('time without frames is not made up for', () => {
  const { around, walk } = start(new Drawing(...FIELD), middle(2, 4));
  around.direction = EAST;
  walk.advance(0);
  walk.advance(10_000);
  assert.ok(walk.steps <= 6, `${walk.steps}`);
});

test('a locked door is a wall, and one is told', () => {
  const { around, walk, pass, locked, server } = start(new Drawing('#####', '#..L.', '#####'), middle(1, 1));
  around.direction = EAST;
  pass(1000);
  assert.equal(tileOf(walk.spot).x, 2);
  assert.equal(locked[0], '3 1');
  assert.equal(walk.moving, false, 'nobody walks on the spot');
  same(walk, server);
});

test('where pieces are missing the character waits for them', () => {
  const { around, walk, pass } = start(new Drawing(...FIELD), middle(2, 4));
  around.waits = true;
  around.direction = EAST;
  pass(500);
  assert.equal(walk.steps, 0);
  around.waits = false;
  pass(500);
  assert.ok(walk.steps > 8);
});

test('positions that came too early, too late or from another place do no harm', () => {
  const { around, walk, pass } = start(new Drawing(...FIELD), middle(2, 4), { delay: 1e6 });
  around.direction = EAST;
  pass(100);
  const { x } = walk.spot;
  walk.told(9, 2, 0, self(1, middle(9, 4)), around.now);
  assert.equal(walk.spot.x, x, 'another arrival');
  walk.told(9, 1, 1, self(1, middle(3, 4)), around.now);
  assert.equal(walk.spot.x, x, 'what was in sight then is not here yet');
  walk.saw(8, undefined, around.now);
  assert.notEqual(walk.spot.x, x);
  const now = walk.spot;
  walk.told(7, 1, 0, self(1, middle(2, 4)), around.now);
  assert.deepEqual(walk.spot, now, 'an older one');
});

test('where the server has put the character counts once no step waits', () => {
  const { around, walk, pass } = start(new Drawing(...FIELD), middle(2, 4), { delay: 1e6 });
  walk.saw(5, position(middle(3, 4)), 0);
  assert.equal(walk.spot.x, middle(3, 4).x);
  around.direction = EAST;
  pass(50);
  around.direction = undefined;
  walk.saw(20, position(middle(4, 4)), around.now);
  assert.ok(walk.spot.x < middle(4, 4).x, 'steps are on their way');
  walk.told(19, 1, 0, self(walk.steps, middle(3, 4)), around.now);
  assert.equal(walk.spot.x, middle(4, 4).x);
});

// The search for a way.
const from = (drawing: Drawing) => (x: number, y: number, toX: number, toY: number) => findWay(drawing.ground(new Set(), true), { x, y }, { x: toX, y: toY }, RULE.maxClimb).map((tile) => `${tile.x},${tile.y}`);

test('a way leads round walls and trees and through doors, and not over corners of walls', () => {
  const way = from(new Drawing('######', '#..#.#', '#..D.#', '#T.#.#', '######'));
  assert.deepEqual(way(1, 1, 4, 1), ['2,2', '3,2', '4,2', '4,1']);
  assert.deepEqual(way(1, 1, 1, 1), []);
  assert.deepEqual(way(1, 2, 2, 3), ['2,3'], 'beside a tree is room');
});

test('a way does not lead up a ledge, but down', () => {
  const way = from(new Drawing('######', '#..3.#', '#.123#', '######'));
  assert.deepEqual(way(3, 1, 2, 1), ['2,1']);
  assert.deepEqual(way(2, 1, 3, 1), ['2,2', '3,2', '3,1']);
});

test('where one cannot get to, the way ends nearby', () => {
  const way = from(new Drawing('#######', '#...#.#', '#...#.#', '#######'));
  assert.equal(way(1, 1, 5, 1).at(-1), '3,1');
  assert.equal(way(1, 1, 4, 2).at(-1), '3,2');
});

test('a search in a maze without an end does not cost a frame', () => {
  const ground: Ground = (x, y) => ({ height: 0, solid: x === 40 || (x * 7 + y * 13) % 5 === 0, radius: 0 });
  findWay(ground, { x: 0, y: 0 }, { x: 60, y: 0 }, 12);
  const before = performance.now();
  for (let i = 0; i < 10; i += 1) findWay(ground, { x: i, y: 1 }, { x: 60, y: 0 }, 12);
  assert.ok((performance.now() - before) / 10 < 25);
});

test('a way is walked to its end with ordinary steps', () => {
  const { around, walk, pass, server } = start(WINDING, middle(1, 4), { delay: 50 });
  const walkable = { walker: new Walker(RULE), ground: WINDING.ground(new Set(), true), speed: RULE.speed, climb: RULE.maxClimb };
  const way = new Way(walk.spot, { x: 18, y: 1 }, walkable);
  around.direction = (at) => way.next(at, walkable);
  pass(6000);
  assert.ok(way.arrived);
  assert.deepEqual(tileOf(walk.spot), { x: 18, y: 1 });
  assert.equal(walk.corrections, 0);
  same(walk, server);
});

test('who cannot get on gives up', () => {
  const drawing = new Drawing('#####', '#.L.#', '#####');
  const { around, walk, pass } = start(drawing, middle(1, 1));
  // The search believes that it opens.
  const open = new Drawing('#####', '#.D.#', '#####');
  const walkable = { walker: new Walker(RULE), ground: open.ground(new Set(), true), speed: RULE.speed, climb: RULE.maxClimb };
  const way = new Way(walk.spot, { x: 3, y: 1 }, walkable);
  around.direction = (at) => way.next(at, walkable);
  pass(3000);
  assert.deepEqual([way.arrived, walk.idle], [false, true]);
});

test('directions are whole numbers of the most that fits', () => {
  assert.deepEqual([towards({ x: 0, y: 0 }, { x: 3, y: -1 }), towards({ x: 1, y: 1 }, { x: 1, y: 1 })], [[127, -42], [0, 0]]);
});
