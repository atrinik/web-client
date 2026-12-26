import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Effect, EffectInput, World } from '@seraphinastudios/tilewright-render';
import { FakeWorld } from './fake-world.ts';
import { Weather, widened, type Land } from '../src/world/magic/weather.ts';

const land = (x: number, covered: (x: number, y: number) => boolean = () => false, reach = 12): Land => ({ level: 0, x, y: 0, reach, has: () => true, isCovered: covered });

function start() {
  const world = new FakeWorld();
  const weather = new Weather(world as unknown as World, (file: EffectInput) => ({ file, longestLifeMillis: 6000 }) as unknown as Effect);
  const shown = () => [...world.effects.values()].map((each) => ({ ...each, side: Math.round(each['effect'].file.emitters[0].from.disc / 0.564) }) as any);
  return { world, weather, shown };
}
/** Whether a square of what shows has a tile in it. */
const over = (shown: any[], x: number, y: number) => shown.filter(({ position: [a, b], side }) => Math.abs(x + 0.5 - a) < side / 2 && Math.abs(y + 0.5 - b) < side / 2).length;

test('a wider square has as much on each tile', () => {
  const file = { format: 'x', still: 0, emitters: [{ births: { per_second: 0.16 }, from: { disc: 1 } }] };
  assert.deepEqual(widened(file, 8).emitters.map(({ births, from }) => [births, from]), [[{ per_second: 10.24 }, { disc: 8 * 0.564 }]]);
  assert.equal(file.emitters[0]!.births.per_second, 0.16);
});

test('snow falls on every open tile once, and on none under a roof', () => {
  const { weather, shown } = start();
  const house = (x: number, y: number) => x >= 1 && x < 5 && y >= 1 && y < 4;
  weather.show('snow_light', [land(0, house)], 100);
  for (let x = -8; x < 8; x += 1) for (let y = -8; y < 8; y += 1) assert.equal(over(shown(), x, y), house(x, y) ? 0 : 1, `${x},${y}`);
  assert.ok(shown().length < 40, `${shown().length} effects`);
});

test('it stays where it is while the player walks, and is in full swing in a new place', () => {
  const { weather, shown } = start();
  weather.show('snow_light', [land(0)], 100);
  const before = shown();
  assert.ok(before.every(({ startMillis }) => startMillis === 0));
  weather.show('snow_light', [land(9)], 5000);
  const after = shown();
  const both = before.filter((each) => after.some(({ position, seed }) => `${position}` === `${each.position}` && seed === each.seed));
  assert.ok(both.length > 0 && both.length < before.length);
  assert.ok(after.every(({ startMillis }) => startMillis === 0), 'what comes into view has been there as well');
});

test('it begins and ends softly where the server says so on the way', () => {
  const { world, weather, shown } = start();
  weather.show('none', [], 0);
  weather.show('snow_light', [land(0)], 700);
  assert.ok(shown().every(({ startMillis }) => startMillis === 700));
  weather.show('none', [], 900);
  assert.ok(shown().length > 0 && shown().every(({ end }) => end === 900));
  assert.equal(weather.count, shown().length);
  weather.clear();
  assert.deepEqual([shown(), weather.count], [[], 0], 'the snow of the last place does not go along into the next');
  world.effects.clear();
  for (const name of ['none', '', 'constructor', 'rednight']) weather.show(name, [land(0)], 1000);
  assert.deepEqual([shown(), weather.falls('constructor'), weather.falls('snow_light'), weather.falls('fog')], [[], undefined, true, false]);
});

test('however often it changes, what is ending counts as well', () => {
  const { weather, shown } = start();
  const town = land(0, (x, y) => (x + y) % 2 !== 0, 24);
  for (let i = 0; i < 40; i += 1) {
    weather.show(i % 2 ? 'none' : 'snow_light', [town], i * 500);
    assert.ok(shown().length <= 400, `${shown().length} at once`);
  }
  for (let i = 0; i < 100; i += 1) weather.show(i % 2 ? 'fog' : 'snow_light', [land(0)], 20_000 + i * 500);
  assert.ok(shown().filter(({ end }) => end === undefined || end + 6000 > 69_500).length <= 400);
  assert.ok(weather.count <= 400);
});

test('there is a limit, and what is gone goes at once', () => {
  const { weather, shown } = start();
  weather.show('snow_light', [land(0, (x, y) => (x + y) % 2 !== 0, 24)], 0);
  assert.equal(shown().length, 400);
  weather.drop((level) => level === 0);
  assert.deepEqual(shown(), []);
});
