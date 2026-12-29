import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Walker } from '@seraphinastudios/tilewright-pack/walk';
import { Steering, type Goal } from '../../src/atrinik/steering.ts';
import { UNITS_PER_TILE, type Spot } from '../../src/atrinik/walk.ts';
import { LayerKind } from '../../src/world/map.ts';

const RULE = { radius: 0.3, speed: 0.34, maxClimb: 12 };
/** Open ground with a wall along x = 8. */
function start(exits: readonly string[] = []) {
  const did: string[] = [];
  const goals = new Map<object, Goal>();
  const signs = new Map<number, Goal>();
  const around = { spot: { level: 0, x: 5.5 * UNITS_PER_TILE, y: 5.5 * UNITS_PER_TILE } as Spot, settled: true };
  const walker = new Walker(RULE);
  const ground = (x: number, y: number) => ({ height: 0, solid: x === 8, radius: x === 3 && y === 6 ? 358 : 0 });
  const steering = new Steering({
    get spot() { return around.spot; }, get settled() { return around.settled; }, walkable: { walker, ground, groundNow: ground, speed: RULE.speed, climb: RULE.maxClimb, takesAlong: (x, y) => exits.includes(`${x} ${y}`), exits: 0 },
    goal: ({ object }) => goals.get(object), meant: (who) => signs.get(who), someone: ({ who }) => who, choose: (who) => did.push(`choose ${who}`), changed: () => {}, use: () => did.push('use'), isLocked: ({ x, y }) => x === 8 && y === 6, stopped: ({ x, y }) => did.push(`stopped ${x} ${y}`),
  });
  /** Walks until there is nowhere to go. */
  const walk = () => {
    for (let left = 200; left > 0; left -= 1) {
      const direction = steering.want(around.spot);
      if (!direction) break;
      const { x, y } = walker.step(ground, around.spot, ...direction);
      around.spot = { level: 0, x, y };
    }
    return [Math.floor(around.spot.x / UNITS_PER_TILE), Math.floor(around.spot.y / UNITS_PER_TILE)];
  };
  return { steering, around, did, walk, goals, signs };
}
const thing = (x: number, y: number, kind: number = LayerKind.ITEM) => ({ placed: { id: 1, level: 0, x, y, object: { layer: kind, flags: 0, face: 1 } } });

test('keys push along the screen, where up is north-west', () => {
  const { steering, around } = start();
  const pushes = ([[0, -1], [1, 0], [1, 1], [0, 0]] as const).map(([right, down]) => {
    steering.push(right, down);
    return steering.want(around.spot);
  });
  assert.deepEqual(pushes, [[-1, -1], [1, -1], [2, 0], undefined]);
});

test('a pointer counts in any direction, along the tilted ground', () => {
  const { steering, around } = start();
  steering.aim(48, 24);
  assert.deepEqual(steering.want(around.spot), [127, 0], 'as far down as the tiles are tilted is straight east');
  steering.aim(48, 0);
  assert.deepEqual(steering.want(around.spot), [127, -127]);
  steering.aim(0, 0);
  assert.equal(steering.want(around.spot), undefined);
});

test('a click on the ground leads there, and a push of a key ends it', () => {
  const { steering, walk, did, around } = start();
  steering.click({ tile: [2, 7, 0] });
  assert.deepEqual([walk(), did, steering.active], [[2, 7], [], false]);
  steering.click({ tile: [6, 2, 0] });
  steering.push(0, 1);
  steering.push(0, 0);
  assert.equal(steering.want(around.spot), undefined);
});

test('what was clicked is used on arrival, and what is underfoot at once', () => {
  const { steering, walk, did } = start();
  steering.click(thing(3, 3));
  assert.deepEqual([did, walk(), did], [did, [3, 3], ['use']]);
  steering.click(thing(3, 3));
  assert.deepEqual(did, ['use', 'use']);
  steering.click(thing(4, 3, LayerKind.FLOOR));
  walk();
  assert.deepEqual(did, ['use', 'use'], 'ground is not used');
});

test('a locked door is walked to but not used', () => {
  const { steering, walk, did } = start();
  steering.click(thing(8, 6, LayerKind.WALL));
  assert.deepEqual([walk(), did], [[7, 6], ['stopped 8 6']]);
});

test('a click on a wall, a roof or the character means the ground behind', () => {
  for (const [x, kind] of [[8, LayerKind.WALL], [3, LayerKind.EFFECT], [5, LayerKind.LIVING]] as const) {
    const { steering, walk, did } = start();
    steering.click({ ...thing(x, 5, kind), tile: [2, 2, 0] });
    assert.deepEqual([walk(), did], [[2, 2], []]);
  }
});

test('a click on a tree means the ground behind', () => {
  const { steering, walk, did } = start();
  steering.click({ ...thing(3, 6, LayerKind.WALL), tile: [2, 2, 0] });
  assert.deepEqual([walk(), did], [[2, 2], []]);
});

test('stairs in the layer of walls are used', () => {
  const { steering, walk, did } = start();
  steering.click({ ...thing(3, 3, LayerKind.WALL), tile: [1, 1, 0] });
  assert.deepEqual([walk(), did], [[3, 3], ['use']]);
});

test('a click while a key is held is forgotten, and not walked when the key is let go', () => {
  const { steering, around, walk } = start();
  steering.push(0, 1);
  steering.click(thing(2, 2));
  assert.deepEqual(steering.want(around.spot), [1, 1]);
  steering.push(0, 0);
  assert.deepEqual([steering.active, walk()], [false, [5, 5]]);
});

test('a click on another level leads to what lies behind it on the screen', () => {
  const { steering, walk } = start();
  steering.click({ tile: [6, 6, 1] });
  assert.deepEqual(walk(), [4, 4]);
});

test('a page in the background goes nowhere', () => {
  const { steering } = start();
  steering.push(1, 0);
  steering.click({ tile: [2, 2, 0] });
  steering.rest();
  assert.equal(steering.active, false);
});

test('a click on an exit leads onto it, and one behind it leads around', () => {
  const { steering, walk, around } = start(['5 3']);
  const over: string[] = [];
  steering.click({ tile: [5, 1, 0] });
  const wanted = steering.want.bind(steering);
  steering.want = (at) => {
    over.push(`${Math.floor(at.x / UNITS_PER_TILE)} ${Math.floor(at.y / UNITS_PER_TILE)}`);
    return wanted(at);
  };
  assert.deepEqual(walk(), [5, 1]);
  assert.ok(!over.includes('5 3'));
  steering.click({ tile: [5, 3, 0] });
  assert.deepEqual(walk(), [5, 3]);
  // Whoever stands on one gets away from it.
  steering.click({ tile: [5, 5, 0] });
  assert.deepEqual(walk(), [5, 5]);
  assert.equal(around.spot.level, 0);
});

test('a click on something to take acts at once if it is near, and otherwise as soon as it is', () => {
  const { steering, walk, did, around, goals } = start();
  const click = (x: number, y: number, level = 0) => {
    const placed = { id: 1, level, x, y, object: { layer: 2, flags: 0, face: 1 } };
    goals.set(placed.object, { tile: { x, y }, level, near: (at) => Math.hypot(at.x / UNITS_PER_TILE - x - 0.5, at.y / UNITS_PER_TILE - y - 0.5) <= 1.5, meet: () => did.push(`meet ${x} ${y}`), fail: () => did.push(`fail ${x} ${y}`) });
    steering.click({ placed, tile: [x, y, level] });
  };
  click(5, 6);
  assert.deepEqual([did, steering.active], [['meet 5 6'], false]);
  click(1, 5);
  assert.equal(did.length, 1);
  assert.deepEqual([walk(), did.at(-1), steering.active], [[2, 5], 'meet 1 5', false]);
  // The server has yet to answer the last steps.
  around.settled = false;
  click(5, 5);
  walk();
  const near = around.spot;
  assert.deepEqual([did.at(-1), steering.active, steering.want(near)], ['meet 1 5', true, undefined]);
  around.settled = true;
  steering.want(near);
  assert.deepEqual([did.at(-1), steering.active], ['meet 5 5', false]);
  // Behind the wall, which is too thick to reach over from here.
  click(12, 5);
  walk();
  assert.deepEqual([did.at(-1), steering.active], ['fail 12 5', false]);
  click(5, 1);
  steering.click({ tile: [5, 8, 0] });
  walk();
  assert.equal(did.length, 4, 'another click forgets it');
  click(5, 1);
  steering.push(0, 1);
  steering.want(around.spot);
  steering.push(0, 0);
  assert.equal(steering.want(around.spot), undefined, 'and so does a key');
  click(4, 8, 1);
  assert.equal(did.length, 4, 'what lies on another level is only a place to go to');
});

test('a click on a sign means whoever it is above, whatever lies behind it, and they are met once', () => {
  const { steering, walk, did, around, signs } = start();
  const tile = { x: 2, y: 7 };
  signs.set(4, {
    follows: true, get tile() { return { ...tile }; }, level: 0, fail: () => did.push('fail'), meet: () => did.push('met'),
    near: ({ x, y }) => Math.hypot(x / UNITS_PER_TILE - tile.x - 0.5, y / UNITS_PER_TILE - tile.y - 0.5) < 2,
  });
  steering.click({ ...thing(6, 2), who: 4 });
  tile.x = 1;
  around.settled = false;
  walk();
  assert.deepEqual([did, steering.active], [[], true], 'only once the server knows that the player is there');
  around.settled = true;
  walk();
  assert.deepEqual([did, steering.active], [['met'], false]);
  steering.click({ tile: [6, 2, 0], who: 5 });
  assert.deepEqual(walk(), [6, 2], 'somebody who has nothing to say is no goal');
});

test('whoever sits down with something held stays there until it is pressed anew', () => {
  const { steering, around } = start();
  const want = () => steering.want(around.spot);
  steering.push(1, -1);
  steering.sit();
  assert.equal(want(), undefined);
  steering.push(1, 0);
  assert.equal(want(), undefined, 'one of two keys is let go of');
  steering.push(0, 0);
  steering.push(1, 0);
  assert.deepEqual(want(), [1, -1], 'a new press');
  steering.sit();
  steering.push(1, 1);
  assert.deepEqual(want(), [2, 0], 'another key, with the first one still held');
  steering.push(0, 0);
  steering.aim(48, 0);
  steering.sit();
  steering.aim(48, 1);
  assert.equal(want(), undefined, 'the pointer moves a little');
  steering.push(1, 0);
  assert.deepEqual(want(), [1, -1], 'a key counts, all the same');
  steering.push(0, 0);
  steering.aim(0, 0);
  steering.aim(48, 0);
  assert.deepEqual(want(), [127, -127]);
});
