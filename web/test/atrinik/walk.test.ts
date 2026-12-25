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
  const around = { now: 0, direction: undefined as Direction | undefined | ((at: Spot) => Direction | undefined), waits: false, cut: false, shove: undefined as Spot | undefined, speed: undefined as number | undefined };
  const locked: string[] = [];
  let opened: ReadonlyMap<string, unknown> = new Map();
  const mail: { at: number; run(): void }[] = [];
  let sent = 0;
  const post = (run: () => void) => {
    sent += 1;
    if (!loses(sent)) mail.push({ at: around.now + delay, run });
  };
  const messages: { last: number; count: number }[] = [];
  const server = { spot: from, last: 0, asked: false, tick: 1, queue: new Map<number, Direction>(), doors: new Map<string, number>(), said: 0 };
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
      post(() => {
        server.asked = true;
        steps.forEach((step, at) => {
          const number = last - steps.length + 1 + at;
          if (number > server.last) server.queue.set(number, step);
        });
      });
    },
  });
  walk.arrived(1, 1, RULE, self(0, from));
  walk.look();
  let walker = new Walker(RULE);
  const tick = () => {
    server.tick += 1;
    let moved = false;
    if (around.speed !== undefined) {
      const [{ tick }, from, speed] = [server, server.last + 1, around.speed];
      [walker, around.speed] = [new Walker({ ...RULE, speed }), undefined];
      server.said += 1;
      post(() => {
        walk.change(from, speed, around.now);
        walk.saw(tick, undefined, around.now);
      });
    }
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
    if (!moved && !server.asked) return;
    server.asked = false;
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

test('steps or answers that are lost for a while do not stop the character for good', () => {
  for (const seconds of [0.3, 1.2, 3]) for (const stops of [false, true]) {
    let isOut = false;
    const { around, walk, pass, server, messages } = start(new Drawing(...FIELD), middle(2, 4), { delay: 40, loses: () => isOut });
    around.direction = EAST;
    pass(1000);
    isOut = true;
    pass(300);
    if (stops) around.direction = undefined;
    const before = messages.length;
    pass(seconds * 1000);
    assert.ok(messages.length - before <= 20 + 5 * seconds, 'and it asks no more often than it walks');
    isOut = false;
    around.direction = [-127, 0];
    const { steps } = walk;
    pass(3000);
    assert.ok(walk.steps - steps > 45, `${seconds} s: ${walk.steps - steps}`);
    around.direction = undefined;
    pass(1000);
    same(walk, server);
    assert.ok(walk.idle);
  }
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
  const walkable = { walker: new Walker(RULE), ground: WINDING.ground(new Set(), true), groundNow: WINDING.ground(new Set()), speed: RULE.speed, climb: RULE.maxClimb, takesAlong: () => false, exits: 0 };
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
  const walkable = { walker: new Walker(RULE), ground: open.ground(new Set(), true), groundNow: open.ground(new Set()), speed: RULE.speed, climb: RULE.maxClimb, takesAlong: () => false, exits: 0 };
  const way = new Way(walk.spot, { x: 3, y: 1 }, walkable);
  around.direction = (at) => way.next(at, walkable);
  pass(3000);
  assert.deepEqual([way.arrived, walk.idle], [false, true]);
});

test('directions are whole numbers of the most that fits', () => {
  assert.deepEqual([towards({ x: 0, y: 0 }, { x: 3, y: -1 }), towards({ x: 1, y: 1 }, { x: 1, y: 1 })], [[127, -42], [0, 0]]);
});

test('a way leads around exits that take people along, unless one is the goal', () => {
  const drawing = new Drawing('#######', '#.....#', '#.....#', '#######');
  const way = (to: number, ...exits: string[]) => findWay(drawing.ground(new Set(), true), { x: 1, y: 1 }, { x: to, y: 1 }, RULE.maxClimb, (x, y) => exits.includes(`${x},${y}`)).map(({ x, y }) => `${x},${y}`);
  assert.deepEqual(way(5), ['2,1', '3,1', '4,1', '5,1']);
  assert.ok(!way(5, '3,1').includes('3,1') && way(5, '3,1').at(-1) === '5,1');
  assert.deepEqual(way(3, '3,1'), ['2,1', '3,1'], 'the exit itself');
  assert.equal(way(5, '3,1', '3,2').at(-1)![0], '2', 'no way but over one ends before it');
  assert.deepEqual(way(5, '1,1'), way(5), 'on one already');
});

test('whoever walks a way never sets foot on an exit, also where it cuts corners', () => {
  const exits = new Set(['10,4', '11,5', '20,3', '20,4', '20,5', '33,4']);
  for (const toY of [2, 3, 4, 5, 6]) {
    const { around, walk, pass } = start(new Drawing(...FIELD), { level: 0, x: Math.round(2.9 * UNITS_PER_TILE), y: Math.round(4.1 * UNITS_PER_TILE) }, { delay: 50 });
    const walkable = { walker: new Walker(RULE), ground: new Drawing(...FIELD).ground(new Set(), true), groundNow: new Drawing(...FIELD).ground(new Set()), speed: RULE.speed, climb: RULE.maxClimb, takesAlong: (x: number, y: number) => exits.has(`${x},${y}`), exits: 0 };
    const way = new Way(walk.spot, { x: 40, y: toY }, walkable);
    around.direction = (at) => {
      const { x, y } = tileOf(at);
      assert.ok(!walkable.takesAlong(x, y), `${x},${y}`);
      return way.next(at, walkable);
    };
    pass(9000);
    assert.ok(way.arrived);
  }
});

test('an exit that comes into sight on the way is walked around', () => {
  const drawing = new Drawing(...FIELD);
  const { around, walk, pass } = start(drawing, middle(2, 4));
  let walkable = { walker: new Walker(RULE), ground: drawing.ground(new Set(), true), groundNow: drawing.ground(new Set()), speed: RULE.speed, climb: RULE.maxClimb, takesAlong: (_x: number, _y: number) => false, exits: 0 };
  const way = new Way(walk.spot, { x: 20, y: 4 }, walkable);
  const over = new Set<string>();
  let beside = false;
  around.direction = (at) => {
    const { x, y } = tileOf(at);
    over.add(`${x},${y}`);
    if (walkable.exits === 1 && x < 9) beside ||= y !== 4 || at.y !== middle(2, 4).y;
    if (x === 5) walkable = { ...walkable, takesAlong: (x, y) => x === 10 && y === 4, exits: 1 };
    return way.next(at, walkable);
  };
  pass(6000);
  assert.ok(way.arrived && !over.has('10,4'));
  assert.ok(beside, 'not only in front of it');
});

test('whoever slides along a door does not end up on an exit beside it', () => {
  const drawing = new Drawing('##########', '#........#', '#........#', '#........#', '#........#', '#........#', '#....D...#', '#........#', '##########');
  for (let x = 5.1; x < 6; x += 0.06) for (const goal of [{ x: 1, y: 6 }, { x: 2, y: 7 }, { x: 1, y: 7 }, { x: 3, y: 6 }]) {
    const { around, walk, pass, floor } = start(drawing, { level: 0, x: Math.round(x * UNITS_PER_TILE), y: Math.round(5.67 * UNITS_PER_TILE) }, { delay: 50 });
    const walkable = { walker: new Walker(RULE), ground: drawing.ground(new Set(), true), groundNow: floor.ground(0), speed: RULE.speed, climb: RULE.maxClimb, takesAlong: (x: number, y: number) => x === 4 && y === 5, exits: 0 };
    const way = new Way(walk.spot, goal, walkable);
    around.direction = (at) => way.next(at, walkable);
    pass(4000, () => assert.notDeepEqual(tileOf(walk.spot), { x: 4, y: 5 }, `${x} ${JSON.stringify(goal)}`));
    assert.ok(way.arrived);
  }
});

test('no way through a maze of walls, trees and doors leads over an exit, or to and fro for ever', () => {
  const ended = { arrived: 0, other: 0 };
  for (let maze = 0; maze < 3000; maze += 1) {
    let seed = maze * 7919 + 13;
    const chance = () => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return (seed >>> 8) / 2 ** 23;
    };
    for (let i = 0; i < 5; i += 1) chance();
    const [walls, trees, doors, exits] = [0.25, 0.2, 0.25, 0.25].map((most) => chance() * most) as [number, number, number, number];
    const along = new Set<string>();
    const drawing = new Drawing(...Array.from({ length: 12 }, (_, y) => Array.from({ length: 14 }, (_, x) => {
      const what = chance();
      if (x === 0 || y === 0 || x === 13 || y === 11) return '#';
      if (chance() < exits) along.add(`${x},${y}`);
      return what < walls ? '#' : what < walls + trees ? 'T' : what < walls + trees + doors ? 'D' : '.';
    }).join('')));
    const free = Array.from({ length: 12 * 14 }, (_, at) => ({ x: at % 14, y: Math.floor(at / 14) })).filter(({ x, y }) => drawing.at(x, y) === '.' && !along.has(`${x},${y}`));
    if (free.length < 2) continue;
    const [from, goal] = [free[Math.floor(chance() * free.length)]!, free[Math.floor(chance() * free.length)]!];
    const [walker, opened] = [new Walker(RULE), new Set<string>()];
    const ground = drawing.ground(opened);
    const isExit = (x: number, y: number) => along.has(`${x},${y}`);
    let at = middle(from.x, from.y);
    // Nobody stands right in the middle.
    for (let i = 0; i < 4; i += 1) {
      const next = walker.step(ground, at, Math.round(chance() * 254 - 127), Math.round(chance() * 254 - 127));
      if (!isExit(tileOf(next).x, tileOf(next).y)) at = { level: 0, x: next.x, y: next.y };
    }
    const walkable = { walker, ground: drawing.ground(new Set(), true), groundNow: ground, speed: RULE.speed, climb: RULE.maxClimb, takesAlong: isExit, exits: 0 };
    const way = new Way(at, goal, walkable);
    for (let steps = 0; ; steps += 1) {
      const direction = way.next(at, walkable);
      if (!direction) break;
      const { x, y, touched } = walker.step(ground, at, ...direction);
      for (const door of touched) if (drawing.at(door.x, door.y) === 'D') opened.add(`0 ${door.x} ${door.y}`);
      at = { level: 0, x, y };
      const tile = tileOf(at);
      assert.ok(!isExit(tile.x, tile.y), `maze ${maze}: over ${tile.x},${tile.y}`);
      assert.ok(steps < 600, `maze ${maze}: no end`);
    }
    ended[way.arrived ? 'arrived' : 'other'] += 1;
  }
  assert.ok(ended.arrived > 1500, JSON.stringify(ended));
});

/** Somebody who has walked a few steps, all of them answered. From here on the test answers. */
function walked() {
  const { around, walk, pass, server } = start(new Drawing(...FIELD), middle(5, 4));
  around.direction = EAST;
  pass(500);
  around.direction = undefined;
  pass(500);
  assert.ok(walk.idle && walk.count() === undefined);
  around.cut = true;
  let tick = server.tick + 1;
  /** Makes one step, or stands for as long. */
  const step = (direction = EAST) => {
    const { steps } = walk;
    around.direction = direction;
    while (walk.steps === steps) pass(10);
    around.direction = undefined;
  };
  const shifted = (tiles: number, level = 0): Spot => ({ level, x: walk.spot.x + Math.round(tiles * UNITS_PER_TILE), y: walk.spot.y });
  /** The answer to all steps has the character so far from where it is. */
  const say = (tiles: number, level = 0, arrival = 1) => walk.told(tick += 1, arrival, 0, self(walk.steps, shifted(tiles, level)), around.now);
  const answer = (tiles: number, level = 0) => {
    step();
    say(tiles, level);
  };
  const sight = (tiles: number) => walk.saw(tick += 1, position(shifted(tiles)), around.now);
  return { walk, step, say, answer, sight, around };
}

test('corrections are counted by how far they go, until somebody asks', () => {
  const { walk, answer, step, say } = walked();
  for (const tiles of [0.1, 0, 0.125, 0.49, 0.5, 2, 2.1]) answer(tiles);
  assert.deepEqual(walk.count(), { tiny: 1, small: 2, large: 2, huge: 1 });
  assert.equal(walk.count(), undefined);
  for (let i = 0; i < 1300; i += 1) {
    step(i % 2 ? EAST : [-127, 0]);
    say(0.1 * (i % 2 ? -1 : 1));
  }
  assert.deepEqual(walk.count(), { tiny: 1200, small: 0, large: 0, huge: 0 }, 'no more than the protocol allows');
});

test('whoever is taken somewhere was not corrected', () => {
  const { walk, step, say, answer, sight } = walked();
  answer(0, 1);
  assert.equal(walk.count(), undefined, 'another level');
  answer(0);
  // Where a step on its way leads to is no surprise either.
  step();
  sight(0);
  say(0.2);
  assert.deepEqual(walk.count(), { tiny: 0, small: 1, large: 0, huge: 0 });
  sight(5);
  answer(0.2);
  assert.equal(walk.count(), undefined);
  answer(0.2);
  assert.deepEqual(walk.count(), { tiny: 0, small: 1, large: 0, huge: 0 }, 'only the first answer after it is left out');
  // A stop is told as well, but that is where the character was known to be.
  sight(0);
  answer(0.2);
  assert.deepEqual(walk.count(), { tiny: 0, small: 1, large: 0, huge: 0 });
  walk.arrived(5000, 2, RULE, self(walk.steps, middle(9, 4)));
  walk.look();
  step();
  walk.told(5001, 2, 0, self(walk.steps, middle(10, 4)), 0);
  assert.equal(walk.count(), undefined, 'the first after an arrival');
  step();
  walk.told(5002, 2, 0, self(walk.steps, middle(12, 4)), 0);
  assert.deepEqual(walk.count(), { tiny: 0, small: 0, large: 1, huge: 0 });
  say(0);
});

test('whoever is pushed while standing was not corrected, and goes on from there', () => {
  const { walk, step, say, answer } = walked();
  const { x } = walk.spot;
  for (const _ of [1, 2, 3]) say(0.04);
  assert.deepEqual([walk.count(), walk.spot.x], [undefined, x + 3 * 41]);
  answer(0);
  // The steps without a direction after a stop are still on their way when the first push comes.
  step();
  const [walking, { x: there, y }] = [walk.steps, walk.spot];
  step([0, 0]);
  step([0, 0]);
  walk.told(1000, 1, 0, self(walking, { level: 0, x: there, y }), 0);
  walk.told(1001, 1, 0, self(walking + 1, { level: 0, x: there + 41, y }), 0);
  walk.told(1002, 1, 0, self(walking + 2, { level: 0, x: there + 82, y }), 0);
  assert.deepEqual([walk.count(), walk.spot.x], [undefined, there + 82]);
});

test('steps with and without a direction are told apart when several are confirmed', () => {
  for (const [last, counted] of [[2, 1], [1, 0]] as const) {
    const { walk, step, around } = walked();
    const { steps } = walk;
    step();
    const first = walk.spot;
    step([0, 0]);
    step();
    const answer = (tick: number, number: number, x: number) => walk.told(tick, 1, 0, self(steps + number, { ...first, x }), around.now);
    answer(1000, last, first.x + (last === 2 ? 40 : 0));
    // Pushed at the step that led nowhere.
    if (last === 1) answer(1001, 2, first.x + 40);
    assert.equal(walk.count()?.tiny ?? 0, counted);
  }
});

test('where nothing could be foreseen, nothing is counted', () => {
  const { walk, step, around } = walked();
  walk.arrived(1000, 2, RULE, self(walk.steps, middle(9, 4)));
  walk.look();
  step();
  walk.told(1001, 2, 0, self(walk.steps, middle(10, 4)), 0);
  step();
  around.waits = true;
  walk.told(1002, 2, 0, self(walk.steps - 1, middle(10, 4)), 0);
  walk.told(1003, 2, 0, self(walk.steps, middle(11, 4)), 0);
  assert.equal(walk.count(), undefined);
});

test('of answers that came before what was in sight then, the newest known one counts', () => {
  const { walk, around } = walked();
  const { x } = walk.spot;
  const at = (tiles: number) => self(walk.steps, { level: 0, x: x + tiles * 256, y: walk.spot.y });
  for (const [tick, sights] of [[101, 1], [103, 3], [102, 2]] as const) walk.told(tick, 1, sights, at(sights), around.now);
  assert.equal(walk.spot.x, x);
  walk.saw(101, undefined, around.now);
  assert.equal(walk.spot.x, x + 256);
  walk.saw(102, undefined, around.now);
  assert.equal(walk.spot.x, x + 512);
  walk.saw(103, undefined, around.now);
  assert.equal(walk.spot.x, x + 768);
});

test('a clicked way ends where its steps lead to and fro over the middle of the tile', () => {
  const ground: Ground = () => ({ height: 0, solid: false, radius: 0 });
  const walkable = { walker: new Walker(RULE), ground, groundNow: ground, speed: RULE.speed, climb: RULE.maxClimb, takesAlong: () => false, exits: 0 };
  for (const [x, y] of [[0, 201], [0, 822], [15, 129], [15, 132]] as const) {
    let at: Spot = { level: 0, x: 5 * UNITS_PER_TILE + x, y: 5 * UNITS_PER_TILE + y };
    const way = new Way(at, { x: 6, y: 5 }, walkable);
    let steps = 0;
    for (let direction = way.next(at, walkable); direction && steps < 60; direction = way.next(at, walkable)) {
      at = { level: 0, ...walkable.walker.step(ground, at, ...direction) };
      steps += 1;
    }
    assert.ok(way.arrived && steps < 10);
  }
});

for (const delay of [0, 120, 400]) test(`a change of speed counts from the step that the server names, ${delay} ms away`, () => {
  const { around, walk, pass, server } = start(new Drawing(...FIELD), middle(2, 4), { delay });
  around.direction = EAST;
  pass(1000);
  let furthest = 0;
  let last = walk.shown(around.now).x;
  const steady = () => {
    const { x } = walk.shown(around.now);
    furthest = Math.max(furthest, Math.abs(x - last));
    last = x;
  };
  for (const speed of [RULE.speed / 2, RULE.speed * 0.75, RULE.speed]) {
    around.speed = speed;
    pass(1000 + delay, steady);
    assert.equal(walk.speed, speed);
  }
  around.direction = undefined;
  pass(2 * delay + 300, steady);
  same(walk, server);
  assert.deepEqual([walk.corrections, walk.count()], [0, undefined], 'the page has foreseen all of it');
  assert.ok(furthest < RULE.speed * UNITS_PER_TILE, 'and nothing jumps');
});

test('an arrival ends every change of speed', () => {
  const { walk } = start(new Drawing(...FIELD), middle(2, 4));
  walk.change(1, 0.1, 0);
  assert.equal(walk.speed, 0.1);
  walk.change(1, 0.2, 0);
  assert.equal(walk.speed, 0.2, 'the later one for the same step counts');
  walk.change(5, 0.05, 0);
  assert.equal(walk.speed, 0.2, 'its step is still to come');
  walk.arrived(9, 2, RULE, self(0, middle(5, 4)));
  assert.equal(walk.speed, RULE.speed);
});
