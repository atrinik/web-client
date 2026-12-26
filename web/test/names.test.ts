import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrange, type Tag } from '../src/world/names.ts';

const tag = (x: number, y: number, line?: number, width = 60): Tag => ({ x, y, width, height: 16, line });
const MIDDLE = [0, 0] as const;
/** Whether two names cover each other. */
function covers(tags: readonly Tag[], lines: readonly (number | undefined)[]): boolean {
  const boxes = tags.flatMap(({ x, y, width, height }, at) => (lines[at] === undefined ? [] : [[x - width / 2, x + width / 2, y - (lines[at]! + 1) * height, y - lines[at]! * height] as const]));
  return boxes.some((a, at) => boxes.slice(at + 1).some((b) => a[0] < b[1] && b[0] < a[1] && a[2] < b[3] && b[2] < a[3]));
}

test('a name stands right above the head, and higher where another one is', () => {
  assert.deepEqual(arrange([tag(0, 0), tag(200, 0)], MIDDLE), [0, 0]);
  assert.deepEqual(arrange([tag(30, 0), tag(0, 0), tag(0, 200)], MIDDLE), [1, 0, 0], 'the nearer one comes first');
});

test('in a crowd no name covers another, and those without room are left out', () => {
  // On one spot, and spread over a few tiles.
  assert.deepEqual(arrange(Array.from({ length: 9 }, () => tag(0, 0)), MIDDLE).filter((line) => line !== undefined).length, 5);
  const crowd = Array.from({ length: 120 }, (_, at) => tag((at * 97) % 500 - 250, (at * 61) % 300 - 150, undefined, 40 + (at * 13) % 70));
  const lines = arrange(crowd, MIDDLE);
  assert.equal(covers(crowd, lines), false);
  assert.ok(lines.filter((line) => line !== undefined).length > 20);
  assert.notEqual(lines[crowd.indexOf(crowd.reduce((a, b) => (Math.hypot(a.x, a.y) < Math.hypot(b.x, b.y) ? a : b)))], undefined, 'the nearest one always shows');
});

test('names keep their lines while others move a little', () => {
  // The second one is a little nearer now, but does not push the first one away.
  assert.deepEqual(arrange([tag(20, 0, 0), tag(17, 0)], MIDDLE), [0, 1]);
  // It comes down again only once there is plenty of room.
  assert.deepEqual(arrange([tag(0, 0, 0), tag(66, 0, 1)], MIDDLE), [0, 1]);
  assert.deepEqual(arrange([tag(0, 0, 0), tag(90, 0, 1)], MIDDLE), [0, 0]);
});

test('a sign can stand above a name, as high as that is drawn, and only while it shows', async () => {
  class Element {
    style = { transform: '' };
    classList = { toggle() {} };
    append() {}
    remove() {}
  }
  let measure = () => {};
  Object.assign(globalThis, {
    document: { createElement: () => new Element() }, devicePixelRatio: 1,
    ResizeObserver: class {
      readonly #run: (entries: object[]) => void;
      constructor(run: (entries: object[]) => void) { this.#run = run; }
      observe(target: object) { measure = () => this.#run([{ target, borderBoxSize: [{ inlineSize: 60, blockSize: 16 }] }]); }
      unobserve() {}
    },
  });
  const { Names } = await import('../src/world/names.ts');
  const names = new Names();
  const draw = (now: number, ...keys: number[]) => names.draw(now, keys.map((key) => ({ key, text: `p${key}`, spot: { x: 100, y: 90, height: 0 } })), ({ x, y }) => [x, y], { width: 200, height: 200 });
  draw(0, 1);
  measure();
  draw(300, 1);
  assert.deepEqual([names.top(1), names.top(2)], [74, undefined]);
  draw(600);
  assert.equal(names.top(1), undefined);
});
