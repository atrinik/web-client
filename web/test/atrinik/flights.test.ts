import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Shot } from '@atrinik/play-protocol';
import { Flights } from '../../src/atrinik/flights.ts';
import type { MapObject } from '../../src/world/map.ts';

test('what has arrived is forgotten, also while nobody asks what to draw', () => {
  const flights = new Flights();
  const spot = { level: 0, x: 512, y: 512 };
  const object = { layer: 6, face: 1, flags: 0 } as MapObject;
  for (let now = 0; now < 10_000; now += 100) flights.add({ from: spot, to: spot, ticks: 4 } as Shot, object, now);
  // Asked for the time before all of them, nothing is dropped now.
  assert.equal(flights.shown(0).length, 2, 'only those of the last 200 ms');
});
