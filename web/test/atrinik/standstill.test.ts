import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Standstill, type Wanted } from '../../src/atrinik/standstill.ts';

/** `asks` says what is wanted from then on. */
function standstill() {
  let wanted: readonly Wanted[] = [];
  const still = new Standstill();
  still.wanted = () => wanted;
  return { still, asks: (since: number, recovered: number, shoots: boolean, ...more: Wanted[]) => { wanted = [{ since, recovered, shoots }, ...more]; } };
}

test('the character stops earlier for a shot that waits, the more steps are under way', () => {
  const stops = (steps: number) => {
    const { still, asks } = standstill();
    still.draws(8, 0);
    still.shoots(0);
    asks(1000, 3000, true);
    let now = 1000;
    while (!still.holds(now, steps)) now += 10;
    // The steps are answered while it stands, and it does not go on because of that.
    assert.equal(still.holds(now + 10, 0), true);
    return now;
  };
  assert.deepEqual([stops(0), stops(4)], [2500, 2300]);
});

test('it waits only so long for an answer, and not in another place', () => {
  const { still, asks } = standstill();
  asks(1000, 0, false);
  assert.deepEqual([still.holds(1000, 0), still.holds(1490, 0), still.holds(1500, 0), still.holds(1510, 9)], [true, true, false, false]);
  still.casts(2000);
  assert.deepEqual([still.holds(2590, 0), still.holds(2600, 0)], [true, false]);
  still.casts(2000);
  still.shoots(2100);
  assert.deepEqual([still.holds(2590, 0), still.holds(2600, 0)], [true, false], 'a shot does not shorten that');
  still.draws(8, 3000);
  assert.equal(still.holds(2500, 0), true);
  still.ends();
  assert.equal(still.holds(2500, 0), false);
});

test('what is wanted just before the last arrow flies has its own turn', () => {
  const { still, asks } = standstill();
  still.draws(8, 400);
  // It seems to have recovered long ago.
  asks(390, 0, true);
  assert.equal(still.holds(395, 0), true);
  still.shoots(400);
  asks(390, 2400, true);
  assert.deepEqual([still.holds(690, 0), still.holds(700, 0), still.holds(1700, 0), still.holds(1900, 0)], [true, false, false, true]);
});

test('a spell that is to take the place of a shot does not hide that the bow may be drawn already', () => {
  const { still, asks } = standstill();
  still.draws(8, 0);
  still.shoots(0);
  asks(1000, 3000, true);
  assert.deepEqual([still.holds(2490, 0), still.holds(2500, 0)], [false, true]);
  asks(1000, 3000, true, { since: 2510, recovered: 3000, shoots: false });
  assert.equal(still.holds(2520, 0), true);
  asks(2510, 3000, false);
  assert.deepEqual([still.holds(2600, 0), still.holds(2900, 0)], [false, true], 'the server had not begun, and says so');
});
