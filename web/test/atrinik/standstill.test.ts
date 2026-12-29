import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Standstill } from '../../src/atrinik/standstill.ts';

test('whoever wants to shoot or cast stands from then on, but waits only so long for an answer', () => {
  const still = new Standstill();
  assert.equal(still.holds(0), false);
  let wanted: number | undefined = 1000;
  still.wanted = () => wanted;
  assert.deepEqual([still.holds(1000), still.holds(1499), still.holds(1500)], [true, true, false]);
  assert.equal(still.acts(1000), false, 'nothing has begun');
  wanted = undefined;
  assert.equal(still.holds(1000), false, 'it was refused');
});

test('drawing, shooting and casting take their time, and end in another place', () => {
  const still = new Standstill();
  const ends = (now: number) => { while (still.holds(now)) now += 10; return now; };
  still.casts(2000);
  assert.equal(ends(2000), 2600);
  still.shoots(2100);
  assert.equal(ends(2100), 2600, 'a shot does not shorten that');
  still.draws(3000);
  assert.equal(ends(2600), 3000);
  still.shoots(3000);
  assert.equal(ends(3000), 3300);
  still.casts(3300);
  still.draws(4000);
  still.lowers();
  assert.equal(ends(3300), 3900, 'nothing came of drawing, but the spell goes on');
  still.draws(4000);
  still.casts(3500);
  still.ends();
  assert.equal(still.holds(3500), false);
});
