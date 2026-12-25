import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Label } from '../src/world/names.ts';

/** As much of an element as the bars need. */
class Element {
  className = '';
  readonly children: Element[] = [];
  readonly changes: string[] = [];
  readonly style = { setProperty: (_: string, value: string) => void this.changes.push(value), set transform(_: string) {} };
  #parent: Element | undefined;
  append(child: Element): void {
    this.children.push(child);
    child.#parent = this;
  }
  remove(): void { this.#parent!.children.splice(this.#parent!.children.indexOf(this), 1); }
}

test('everybody whose health is known has a bar, which goes with them', async () => {
  Object.assign(globalThis, { document: { createElement: () => new Element() } });
  const { Bars } = await import('../src/world/bars.ts');
  const bars = new Bars();
  const { children } = bars.element as unknown as Element;
  const label = (key: number, health?: number): Label => ({ key, health, spot: { x: key, y: 0, height: 0 } });
  const draw = (...labels: Label[]) => bars.draw(labels, ({ x, y }) => [x, y]);
  draw(label(1, 100), label(2), label(3, 40));
  assert.deepEqual(children.map(({ changes }) => changes), [['100%'], ['40%']]);
  const [first] = children;
  draw(label(1, 100), label(3, 35));
  assert.deepEqual(children.map(({ changes }) => changes), [['100%'], ['40%', '35%']], 'only what changes is written');
  draw(label(1, 95));
  assert.deepEqual([children.length, children[0] === first], [1, true]);
});
