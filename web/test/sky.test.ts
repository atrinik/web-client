import assert from 'node:assert/strict';
import { test } from 'node:test';
import { daylight } from '../src/world/look.ts';
import { fixed } from '../src/world/sky.ts';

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

test('clouds take the sun and its shadows, and none change nothing', () => {
  const at = (clouds?: number) => daylight({ hour: 12, height: 1, moon: 0, lit: 0, ...(clouds !== undefined && { clouds }) });
  assert.deepEqual(at(0), at());
  const [clear, half, full] = [at(0), at(0.5), at(1)];
  const sun = ({ sky }: ReturnType<typeof at>) => sky.lights![0]!.color[0];
  assert.ok(sun(clear) > sun(half) && sun(half) > sun(full) && sun(full) > 0);
  assert.ok(full.sky.open![1] < clear.sky.open![1] && full.sky.open![1] > clear.sky.open![1] / 2, 'it does not get dark');
  assert.ok(full.grade[4] < clear.grade[4]);
});

test('lamps can be weaker at night, but not by day', () => {
  const at = (hour: number, lamps?: number) => daylight({ hour, height: 1, moon: 0, lit: 0, ...(lamps !== undefined && { lamps }) }).lamps;
  assert.deepEqual([at(0), at(12)], [1, 0.55]);
  assert.ok(Math.abs(at(0, 0.58) - 0.58) < 1e-9);
  assert.equal(at(12, 0.58), at(12));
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
