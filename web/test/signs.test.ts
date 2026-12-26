import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Label } from '../src/world/names.ts';

/** As much of an element as the signs need. */
class Element {
  className = '';
  textContent = '';
  readonly children: Element[] = [];
  readonly style = { transform: '' };
  #parent: Element | undefined;
  append(child: Element): void {
    this.children.push(child);
    child.#parent = this;
  }
  remove(): void { this.#parent!.children.splice(this.#parent!.children.indexOf(this), 1); }
}

test('a sign stands above whoever it belongs to, says what they say, and goes', async () => {
  Object.assign(globalThis, { document: { createElement: () => new Element() } });
  const { Signs } = await import('../src/world/signs.ts');
  const signs = new Signs();
  const { children } = signs.element as unknown as Element;
  const label = (key: number, more: Partial<Label> = {}): Label => ({ key, who: key + 10, spot: { x: key, y: 50, height: 0 }, ...more });
  const draw = (labels: Label[], ...who: [number, { says?: string; rests?: boolean }][]) => signs.draw(labels, new Map(who), ({ x, y }) => [x, y], (key) => (key === 1 ? 30 : undefined));
  draw([label(1), label(2), label(3, { health: 40 }), { key: 4, spot: { x: 0, y: 0, height: 0 } }], [11, {}], [13, { says: '<b>Hi</b>' }]);
  assert.deepEqual(children.map(({ className, textContent, style }) => [className, textContent, style.transform]), [
    ['', '', 'translate(1.0px, 50.0px) translateX(-50%)'], ['says', '<b>Hi</b>', 'translate(3.0px, 43.0px) translateX(-50%)'],
  ]);
  assert.deepEqual([signs.at(1, 40), signs.at(12, 34), signs.at(1, 80), signs.at(3, 33)], [11, 11, undefined, 11], 'a click near the sign means them, but not one on words');
  const [first] = children;
  draw([label(1)], [11, { says: 'Hello' }]);
  assert.deepEqual([children.length, children[0] === first, children[0]!.className], [1, true, 'says']);
  draw([label(1)], [11, {}]);
  assert.deepEqual([children[0]!.className, children[0]!.textContent], ['', '']);
  draw([label(1, { health: 9 }), { key: 4, health: 9, spot: { x: 4, y: 50, height: 0 } }], [11, { rests: false }], [0, { rests: true }]);
  assert.deepEqual(children.map(({ className, textContent, style }) => [className, textContent, style.transform]), [
    ['rests', '', 'translate(1.0px, 30.0px) translateX(-50%)'], ['rests settled', '', 'translate(4.0px, 43.0px) translateX(-50%)'],
  ], 'above the name if that shows, also for the own character');
  assert.deepEqual([signs.at(1, 20), signs.at(4, 33)], [undefined, undefined], 'nobody talks because of it');
  draw([label(1)]);
  assert.deepEqual([children.length, signs.at(1, 40)], [0, undefined]);
});
