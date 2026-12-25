import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Hit, MapUpdate } from '../src/world/map.ts';
import { Overlay, type Spot } from '../src/world/overlay.ts';

/** As much of an element as the overlay needs. */
const added: HTMLElement[] = [];
const element = () => ({ style: { setProperty() {} }, append: (...each: HTMLElement[]) => added.push(...each), remove() {} }) as unknown as HTMLElement;

test('a hit shows at the height of its sub-layer, the player\'s own in its own look, and none on a level that is not drawn', () => {
  Object.assign(globalThis, { document: { createElement: element } });
  const overlay = new Overlay();
  const hit = (level: number, subLayer: number): Hit => ({ x: 3, y: 4, level, subLayer, kind: 'damage', value: 5 });
  const update = { hits: [hit(0, 0), { ...hit(0, 1), x: 2 }, hit(1, 0)], state: { player: { x: 3, y: 4, level: 0 } } } as unknown as MapUpdate;
  const spot = (x: number, y: number, level: number, subLayer = 9): Spot => ({ x, y, height: level * 50 + subLayer * 48 });
  overlay.hits(update, { shows: (level) => level < 1, spot }, 0);
  const shown: Spot[] = [];
  overlay.draw(0, (at) => (shown.push(at), [0, 0]), undefined);
  // The numbers begin above the head.
  assert.deepEqual(shown, [{ x: 3, y: 4, height: 40 }, { x: 2, y: 4, height: 48 + 40 }]);
  assert.deepEqual(added.slice(-2).map(({ className }) => className), ['own', ''], 'that of the player looks different');
});
