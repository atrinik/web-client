import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Veil } from '../src/veil.ts';

/** Asks for frames of 10 ms and puts the place in when that is allowed, as `Game` does. */
function start() {
  const veil = new Veil();
  let now = 0;
  const run = (milliseconds: number, hidden: boolean, pending = 0) => {
    for (const end = now + milliseconds; now < end;) {
      veil.frame(now += 10, hidden, pending);
      if (veil.fills && !hidden) veil.filled(now);
    }
    return veil.dark;
  };
  return { veil, run };
}

test('nothing is dark while the place is there', () => {
  const { veil, run } = start();
  assert.deepEqual([run(1000, false, 3), veil.fills], [0, true]);
});

test('a place that is there soon still waits until the old one is dark', () => {
  const { veil, run } = start();
  run(100, false);
  run(30, true);
  assert.equal(veil.fills, false);
  assert.ok(run(50, false) > 0.5);
  assert.equal(run(80, false), 1);
  assert.equal(run(400, false), 0);
});

test('it stays dark until the pictures are there, but not for ever', () => {
  const { run } = start();
  run(300, true);
  assert.equal(run(1000, false, 2), 1);
  assert.equal(run(400, false, 0), 0);
  run(300, true);
  assert.equal(run(4000, false, 1), 1);
  assert.equal(run(2000, false, 1), 0);
});
