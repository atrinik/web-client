import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { World } from '@seraphinastudios/tilewright-render';
import { MOST_SAMPLES } from '../src/renderer.ts';
import { ZOOMS } from '../src/settings.ts';
import { Hidden, LINES, MOST_LINES } from '../src/world/hidden.ts';
import { FakeWorld } from './fake-world.ts';

function crowd(count: number, size: number, most?: number) {
  const world = new FakeWorld();
  const hidden = new Hidden(world as unknown as World, most);
  for (let id = 1; id <= count; id += 1) {
    world.put({ id, tile: [id, 0], anchor: 'standing', animation: { frames: [{ frame: { width: 1, height: 1 }, pivot: [0, 0] }, { frame: { width: size * 2, height: size * 2 }, pivot: [0, 0] }] }, scale: [0.5, 0.5] });
    hidden.add(id, id === count ? 'own' : id % 10 === 0 ? 'enemy' : 'other');
  }
  return { world, hidden, lines: () => [...world.objects.values()].filter((each) => each['hiddenLine']).map((each) => each['id'] as number) };
}
/** What Tilewright counts for one such line: by its documentation, and CUT times that under the edge of a floor, as measured there with people, orcs and trolls. */
const CUT = 6.5;
const samples = (size: number, zoom: number) => 26 * (size * zoom + 1) ** 2;

test('a crowd under the edge of an upper floor asks for no more than Tilewright draws, at any zoom', () => {
  for (const zoom of ZOOMS) for (const size of [16, 35, 64, 100]) {
    const { hidden, lines } = crowd(3000, size);
    hidden.frame(zoom, [0, 0]);
    assert.ok(lines().length * CUT * samples(size, zoom) <= MOST_LINES, `${lines().length} of size ${size} at zoom ${zoom}`);
  }
  const { hidden, lines } = crowd(3000, 35);
  hidden.frame(Math.max(...ZOOMS), [0, 0]);
  assert.ok(lines().length > 250, 'and yet many people have an outline');
  assert.ok(MOST_SAMPLES - MOST_LINES >= 2 * 544e6 && MOST_SAMPLES <= 2 ** 32, 'and as much is left for everything else as before');
});

test('of more than fit, the player, the enemies and then the nearest have one', () => {
  const [size, zoom] = [100, 4];
  const { hidden, lines, world } = crowd(100, size, 20 * 7 * samples(size, zoom));
  hidden.frame(zoom, [0, 0]);
  assert.deepEqual(lines(), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 20, 30, 40, 50, 60, 70, 80, 90, 100].sort((a, b) => a - b));
  assert.deepEqual([world.get(100), world.get(10), world.get(1)].map((each) => each!['hiddenLine']), [LINES.own, LINES.enemy, LINES.other]);
  hidden.frame(1, [0, 0]);
  assert.equal(lines().length, 100, 'and all of them where they are smaller');
  hidden.frame(zoom, [95, 0]);
  assert.ok(lines().includes(95) && !lines().includes(1), 'it goes by where the player is');
});

test('whoever is gone from the world is forgotten', () => {
  const { hidden, world, lines } = crowd(3, 10, samples(10, 1) * 7 * 2);
  world.remove(3);
  hidden.frame(1, [0, 0]);
  assert.deepEqual(lines(), [1, 2]);
});
