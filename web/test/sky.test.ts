import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PacketWriter } from '../src/classic/protocol/packet.ts';
import { daylight } from '../src/world/look.ts';
import { tileKey } from '../src/classic/world/map.ts';
import { Clock, fixed, readCelestial, Sky, skyAt, type Profile } from '../src/world/sky.ts';

type Phase = readonly [hour: number, season: number, moon: number];
/** CELESTIAL with the light of the playable world, for each slot its phases now and an hour later. */
const celestial = (skies: readonly (readonly [slot: number, now: Phase, next: Phase])[], { start = 7200, period = 672 } = {}) => {
  const packet = new PacketWriter(0).u32(1).u32(0).u32(start).u8(skies.length);
  const color = (r: number, g: number, b: number) => packet.u16(r).u16(g).u16(b);
  for (const [slot, ...phases] of skies) {
    packet.u8(slot);
    color(65535, 65535, 65535);
    color(14549, 26870, 65535);
    packet.u16(256).u16(256);
    color(34537, 41353, 65535).u8(20);
    color(14549, 26870, 65535).u8(2);
    packet.u16(period);
    for (const [hour, season, moon] of phases) packet.u8(hour).u16(season).u16(moon);
  }
  return packet.frame().subarray(3);
};
const profile = (now: Phase, next: Phase): Profile => readCelestial(celestial([[0, now, next]])).profiles.get(0)!;

test('reads the skies in view', () => {
  const { start, profiles } = readCelestial(celestial([[0, [2, 0, 336], [3, 0, 337]], [4, [12, 336, 0], [12, 336, 0]]]));
  assert.equal(start, 7200);
  assert.deepEqual([...profiles], [
    [0, { period: 672, now: { hour: 2, season: 0, moon: 336 }, next: { hour: 3, season: 0, moon: 337 } }],
    [4, { period: 672, now: { hour: 12, season: 336, moon: 0 }, next: { hour: 12, season: 336, moon: 0 } }],
  ]);
  assert.equal(readCelestial(celestial([])).profiles.size, 0);
});

test('refuses malformed skies', () => {
  const [now, next] = [[2, 0, 336], [3, 0, 337]] as const;
  const good = celestial([[0, now, next]]);
  for (let size = 0; size < good.length; size += 1) assert.throws(() => readCelestial(good.subarray(0, size)), { name: 'ProtocolError' });
  for (const bad of [
    Uint8Array.from([...good, 0]), celestial([[255, now, next]]), celestial([[1, now, next], [1, now, next]]),
    celestial([[0, [24, 0, 0], next]]), celestial([[0, [0, 8064, 0], next]]), celestial([[0, now, [3, 0, 672]]]), celestial([[0, [0, 0, 0], [1, 0, 0]]], { period: 0 }),
  ]) assert.throws(() => readCelestial(bad), { name: 'ProtocolError' });
});

test('the sky goes through its hour, and waits there for the next', () => {
  const noon = profile([12, 0, 0], [13, 0, 1]);
  assert.equal(skyAt(noon, 7200, 9000).hour, 12.5);
  assert.equal(skyAt(noon, 7200, 0).hour, 12, 'a clock that is behind');
  assert.equal(skyAt(noon, 7200, 99_999).hour, 13, 'and one that is ahead');
  assert.equal(skyAt(profile([23, 0, 0], [0, 0, 1]), 7200, 9000).hour, 23.5);
  assert.equal(skyAt(profile([23, 0, 0], [0, 0, 1]), 7200, 10_800).hour, 0);
  assert.equal(skyAt(profile([12, 0, 0], [12, 0, 0]), 7200, 9000).hour, 12, 'a sun that stands still');
});

test('the sun is highest at midsummer, and the moon follows its age', () => {
  const at = (season: number, moon: number) => skyAt(profile([0, season, moon], [1, season, (moon + 1) % 672]), 7200, 7200);
  assert.deepEqual([at(0, 0).height, at(3360, 0).height, at(8063, 0).height], [0.75, 1, 0.75]);
  // A new moon stands with the sun; a full one is highest at midnight, and a half one when the sun sets or rises.
  assert.deepEqual([0, 168, 336, 504].map((age) => [at(0, age).moon, at(0, age).lit]), [[0, 0], [18, 0.5], [12, 1], [6, 0.5]]);
  const change = profile([5, 0, 671], [6, 0, 0]);
  assert.ok(skyAt(change, 7200, 9000).lit < 0.01, 'an old moon becomes a new one');
  assert.ok(Math.abs(skyAt(change, 7200, 10_799).moon - skyAt(profile([6, 0, 0], [7, 0, 1]), 10_800, 10_800).moon) < 0.01);
});

test('day and night pass without a jump', () => {
  const bright = (hour: number) => {
    const { ambient, sky, slope, lamps, grade } = daylight(fixed(hour));
    return [...ambient, ...sky.open!, ...sky.lights!.flatMap(({ color }) => [...color]), slope, lamps, ...grade];
  };
  for (let step = 0; step < 24 * 32; step += 1) {
    const [now, next] = [bright(step / 32), bright(((step + 1) / 32) % 24)];
    now.forEach((value, i) => assert.ok(Math.abs(value - next[i]!) < 0.11, `value ${i} at ${step / 32}: ${value} to ${next[i]}`));
  }
  // Where one step of the shadows ends, the next begins.
  const [before, after] = [daylight(fixed(9.2499)).sky.lights![0]!, daylight(fixed(9.25)).sky.lights![0]!];
  assert.ok(before.blend! > 0.99 && after.blend === 0);
  assert.deepEqual(before.next, after.toward);
});

test('nights are darker without a moon, and noon is lower in winter', () => {
  const moonlight = (moon: number, lit: number, hour = 0) => daylight({ hour, height: 1, moon, lit }).sky.lights![1]!.color[2];
  assert.equal(moonlight(12, 0), 0);
  assert.ok(moonlight(12, 1) > moonlight(12, 0.5) && moonlight(12, 0.5) > 0);
  assert.equal(moonlight(2, 1), 0, 'a moon that is down');
  assert.equal(moonlight(12, 1, 12), 0, 'nor by day');
  const up = (height: number) => daylight({ hour: 12, height, moon: 0, lit: 0 }).sky.lights![0]!.toward[2];
  assert.ok(up(0.75) < up(1));
});

test('the sky is the one above the middle of the view, from the map update on', () => {
  const sky = new Sky();
  const view = { width: 17, height: 17 };
  const above = (slot: number) => new Map([[tileKey(8, 8), slot], [tileKey(0, 0), 0], [tileKey(9, 8), 0]]);
  assert.deepEqual(sky.at(7200), fixed(12), 'noon at first');
  sky.receive(celestial([[0, [2, 0, 0], [3, 0, 1]], [5, [20, 0, 0], [21, 0, 1]]]));
  assert.equal(sky.at(7200).hour, 12, 'not before the map');
  sky.arrive(above(5), view);
  assert.deepEqual([sky.at(undefined).hour, sky.at(9000).hour], [20, 20.5]);
  sky.arrive(undefined, view);
  assert.equal(sky.at(9000).hour, 20.5, 'most updates bring no sky');
  sky.receive(celestial([[0, [21, 0, 1], [22, 0, 2]]], { start: 10_800 }));
  sky.arrive(above(255), view);
  assert.equal(sky.at(9000).hour, 20.5, 'nor does a map without one');
  sky.arrive(above(0), view);
  assert.equal(sky.at(9000).hour, 20.5, 'what belonged to an earlier update is gone');
});

test('the clock is unknown until it is told, and then goes on', () => {
  const clock = new Clock();
  assert.equal(clock.read(5), undefined);
  clock.set(100, 3000, 1000);
  assert.deepEqual([clock.read(1000), clock.read(4000), clock.read(0)], [100, 160, 100]);
});
