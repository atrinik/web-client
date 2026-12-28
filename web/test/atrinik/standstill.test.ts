import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Standstill } from '../../src/atrinik/standstill.ts';

test('the character stops earlier for a shot that waits, the more steps are under way', () => {
  const stops = (steps: number) => {
    const still = new Standstill();
    still.draws(8, 0);
    still.shoots(0);
    still.asks(1000, 3000, true);
    let now = 1000;
    while (!still.holds(now, steps)) now += 10;
    // The steps are answered while it stands, and it does not go on because of that.
    assert.equal(still.holds(now + 10, 0), true);
    return now;
  };
  assert.deepEqual([stops(0), stops(4)], [2500, 2300]);
});

test('it waits only so long for an answer, and not in another place', () => {
  const still = new Standstill();
  still.asks(1000, 0, false);
  assert.deepEqual([still.holds(1000, 0), still.holds(1490, 0), still.holds(1500, 0), still.holds(1510, 9)], [true, true, false, false]);
  still.casts(2000);
  assert.deepEqual([still.holds(2290, 0), still.holds(2300, 0)], [true, false]);
  still.draws(8, 3000);
  assert.equal(still.holds(2500, 0), true);
  still.ends();
  assert.equal(still.holds(2500, 0), false);
});
