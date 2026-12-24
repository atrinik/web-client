import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Others, type Shown } from '../../src/atrinik/others.ts';

const SPEED = 0.25;
const at = (x: number, y = 0, level = 0) => ({ level, x: x * 1024, y: y * 1024, aboveGround: 0 }) as never;
/** Somebody who walks east from tick 100 on, a quarter of a tile in each. */
const way = (tick: number) => (tick - 100) * SPEED;

/** Somebody at (0, 0) in tick 100, which came at once; the server's clock is that of the page. */
function start() {
  const others = new Others();
  others.speed = SPEED;
  others.heard(100, 5000);
  others.see(100, { id: 3, name: '', position: at(0), facing: 64 }, 5000);
  /** A message of a tick comes, late or in time. */
  const hear = (tick: number, x: number, now = tick * 50, level = 0) => {
    others.heard(tick, now);
    others.move(tick, { id: 3, position: at(x, 0, level), facing: 64 }, now);
  };
  const shown = (now: number): Shown & { readonly tile: number } => {
    const [one] = others.shown(now);
    return { ...one!, tile: one!.x / 1024 };
  };
  return { others, hear, shown };
}
/** Draws a frame every 10 ms, while messages come when `arrives` says, and gives every place on the way. */
function watch(arrives: (tick: number) => number | undefined, until = 140) {
  const { hear, shown } = start();
  const coming = Array.from({ length: until - 100 }, (_, index) => index + 101).flatMap((tick) => {
    const now = arrives(tick);
    return now === undefined ? [] : [{ tick, now }];
  }).sort((a, b) => a.now - b.now);
  const places: number[] = [];
  for (let now = 5000; now <= until * 50 + 1000; now += 10) {
    while (coming[0] && coming[0].now <= now) {
      const { tick } = coming.shift()!;
      hear(tick, way(tick), now);
    }
    places.push(shown(now).tile);
  }
  return places;
}
const largest = (places: readonly number[]) => Math.max(...places.slice(1).map((place, index) => place - places[index]!));
const back = (places: readonly number[]) => Math.min(...places.slice(1).map((place, index) => place - places[index]!));
/** How far one walks in a frame. */
const FRAME = SPEED / 5;

test('others glide evenly from position to position, a tenth of a second late', () => {
  const { hear, shown } = start();
  for (let tick = 101; tick <= 110; tick += 1) hear(tick, way(tick));
  assert.equal(shown(5500).tile, way(108));
  assert.equal(shown(5525).tile, way(108.5));
  assert.deepEqual([shown(5525).moving, shown(5525).facing], [true, 64]);
  assert.equal(shown(5600).tile, way(110));
  assert.ok(shown(5600 + 200).moving === false, 'and then they stand');
});

test('one lost position does not show', () => {
  const places = watch((tick) => (tick % 5 === 0 ? undefined : tick * 50), 139);
  assert.ok(largest(places) < FRAME * 1.01 && back(places) > -1e-9);
});

test('positions that come up to a tenth of a second late or out of order do not show either', () => {
  const places = watch((tick) => tick * 50 + (tick * 37) % 100);
  assert.ok(largest(places) < FRAME * 1.5 && back(places) > -1e-9, `${largest(places)} ${back(places)}`);
  assert.equal(places.at(-1), way(140));
});

test('positions that come all at once after a pause lead there quickly, but without a jump', () => {
  const places = watch((tick) => (tick > 105 && tick <= 116 ? 116 * 50 : tick * 50));
  assert.ok(largest(places) < 0.35 && back(places) > -1e-9, `${largest(places)} ${back(places)}`);
  assert.equal(places.at(-1), way(140));
});

test('a line that becomes slower or faster is followed without a jump', () => {
  for (const more of [60, 300, -60]) {
    const places = watch((tick) => tick * 50 + 100 + (tick > 120 ? more : 0), 200);
    assert.ok(largest(places) < 0.2 && back(places) > -1e-9, `${more}: ${largest(places)} ${back(places)}`);
    assert.equal(places.at(-1), way(200));
  }
});

test('whoever stood does not creep towards their first step', () => {
  const { hear, shown } = start();
  hear(140, SPEED, 7000);
  hear(141, 2 * SPEED, 7050);
  assert.deepEqual([shown(7049).tile, shown(7049).moving], [0, false]);
  assert.ok(Math.abs(shown(7075).tile - SPEED / 2) < 1e-9);
});

test('somebody who comes into sight walking goes on from there', () => {
  const { others } = start();
  others.heard(110, 5500);
  others.see(110, { id: 4, name: '', position: at(7), facing: 0 }, 5500);
  assert.equal(others.shown(5500)[1]!.x, 7 * 1024);
  others.heard(111, 5550);
  others.move(111, { id: 4, position: at(7 + SPEED), facing: 0 }, 5550);
  assert.equal(others.shown(5625)[1]!.x, (7 + SPEED / 2) * 1024);
});

test('stairs, portals and other ways to be taken elsewhere are no walk', () => {
  for (const [x, level] of [[0, 1], [20, 0]] as const) {
    const { hear, shown } = start();
    const { key } = shown(5000);
    hear(101, x, 5050, level);
    assert.deepEqual([shown(5140).tile, shown(5140).level, shown(5140).key === key], [0, 0, true], 'until then they are where they were');
    assert.deepEqual([shown(5150).tile, shown(5150).level, shown(5150).key === key, shown(5150).moving], [x, level, false, false]);
  }
});

test('whoever stood for long and is then taken elsewhere does not fly there', () => {
  // They may only be seen again a moment after they were put there.
  for (const put of [true, false]) {
    const { others, shown } = start();
    const { key } = shown(5000);
    others.heard(300, 15_000);
    others.move(300, { id: 3, position: at(16), facing: 64 }, 15_000, put);
    assert.deepEqual([shown(15_099).tile, shown(15_099).key], [0, key]);
    assert.equal(shown(15_100).tile, 16);
    assert.notEqual(shown(15_100).key, key);
  }
});

test('what is older than the newest, or of nobody in sight, is ignored', () => {
  const { others, hear, shown } = start();
  hear(105, 1);
  hear(104, 9, 5260);
  assert.equal(shown(6000).tile, 1);
  others.move(106, { id: 8, position: at(1), facing: 0 }, 5300);
  others.forget(3);
  others.move(107, { id: 3, position: at(2), facing: 0 }, 5350);
  assert.deepEqual([others.size, others.shown(6000)], [0, []]);
});

test('being pushed aside looks like any other movement', () => {
  const { hear, shown } = start();
  for (let tick = 101; tick <= 110; tick += 1) hear(tick, (tick - 100) * 0.04);
  assert.ok(Math.abs(shown(5525).tile - 8.5 * 0.04) < 1e-9);
  assert.ok(shown(5525).moving);
});

test('a page in the background keeps little and then shows where everybody is', () => {
  const { others, hear, shown } = start();
  shown(5000);
  for (let tick = 101; tick <= 70_000; tick += 1) hear(tick, (tick % 1000) * SPEED);
  hear(70_001, 5);
  assert.ok(others.kept < 6, `${others.kept} positions`);
  const last = shown(70_001 * 50 + 100);
  assert.equal(last.tile, 5, 'at once, without gliding there');
});
