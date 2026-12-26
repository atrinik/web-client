import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Slow, type Frame } from '../src/slow.ts';

/** Shows frames that take so long, one after the other, and tells what was given up. */
function start() {
  const slow = new Slow();
  let now = 0;
  const run = (milliseconds: number, every: number, own: number, rest: Partial<Frame> = {}) => {
    for (const end = now + milliseconds; now < end;) slow.frame({ now: now += every, own, away: false, loading: false, ...rest });
    return [...slow.given.value];
  };
  return { slow, run };
}

test('slow frames that the page does not cause itself turn smooth edges off, after some seconds', () => {
  const { run } = start();
  assert.deepEqual(run(3000, 60, 5), [], 'the first seconds do not count');
  assert.deepEqual(run(2800, 60, 5), []);
  assert.deepEqual(run(400, 60, 5), ['smooth']);
});

test('it does not come back by itself', () => {
  const { run } = start();
  run(10_000, 60, 5);
  assert.deepEqual(run(600_000, 16, 5), ['smooth']);
});

test('frames that the page itself makes slow change nothing', () => {
  const { run } = start();
  assert.deepEqual(run(60_000, 60, 35), []);
  assert.deepEqual(run(60_000, 300, 280), []);
});

test('30 and 24 frames a second are not slow: some devices and screens never show more', () => {
  const { run } = start();
  assert.deepEqual(run(60_000, 1000 / 24, 2), []);
  assert.deepEqual(run(60_000, 1000 / 30, 2), []);
  assert.deepEqual(run(60_000, 34.4, 2), []);
});

test('a jerk now and then changes nothing, however often', () => {
  const { run } = start();
  for (let i = 0; i < 100; i += 1) {
    run(1000, 16, 5);
    assert.deepEqual(run(1, 1500, 5), []);
  }
});

test('a few very long frames are not enough', () => {
  const { run } = start();
  run(3000, 16, 5);
  assert.deepEqual(run(6000, 1500, 5), []);
});

test('slow frames with quicker ones in between are still slow', () => {
  const { run } = start();
  for (let i = 0; i < 400; i += 1) {
    run(1, 50, 5);
    run(1, 33, 5);
  }
  assert.deepEqual(run(1, 50, 5), ['smooth']);
});

test('a long quick time before does not make up for slow frames', () => {
  const { run } = start();
  run(600_000, 16, 5);
  assert.deepEqual(run(3200, 60, 5), ['smooth']);
});

test('time in the background and in the dark between two places does not count, nor do the seconds after', () => {
  for (const pause of [(run: ReturnType<typeof start>['run']) => run(500, 100, 5, { away: true }), (run: ReturnType<typeof start>['run']) => run(1, 60_000, 5)]) {
    const { run } = start();
    run(5700, 60, 5);
    pause(run);
    assert.deepEqual(run(5800, 60, 5), []);
    assert.deepEqual(run(400, 60, 5), ['smooth']);
  }
});

test('frames while pictures load do not count, but do not hide the slow ones around them', () => {
  const { run } = start();
  run(3000, 60, 5);
  assert.deepEqual(run(60_000, 60, 5, { loading: true }), []);
  run(2000, 60, 5);
  run(2000, 60, 5, { loading: true });
  assert.deepEqual(run(1200, 60, 5), ['smooth']);
});

test('drawing that fails turns smooth edges off at once, until they are wanted by hand', () => {
  const { slow, run } = start();
  run(1000, 16, 5);
  slow.giveUp();
  assert.deepEqual(run(60_000, 16, 5), ['smooth']);
  slow.chosen('smooth');
  assert.deepEqual(run(60_000, 16, 5), []);
});

test('who turns smooth edges on by hand has them back, and the judging begins anew', () => {
  const { slow, run } = start();
  run(10_000, 60, 5);
  slow.chosen('smooth');
  assert.deepEqual(run(5800, 60, 5), []);
  assert.deepEqual(run(400, 60, 5), ['smooth']);
});

test('if drawing is still too slow without smooth edges, there are fewer effects, and nothing after that', () => {
  const { run } = start();
  assert.deepEqual(run(6300, 60, 5), ['smooth']);
  assert.deepEqual(run(6300, 60, 5), ['smooth', 'effects']);
  assert.deepEqual(run(60_000, 60, 5), ['smooth', 'effects']);
});
