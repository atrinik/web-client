import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { fingers, towards } from '../src/fingers.ts';
import { firstZoom } from '../src/settings.ts';

test('a finger points along the tilted ground, and has to go well past a border to turn', () => {
  const [side, tilted] = [100, 50];
  assert.deepEqual([[side, 0], [side, tilted], [0, side], [-side, tilted], [-side, 0], [-side, -tilted], [0, -side], [side, -tilted]].map(([x, y]) => towards(x!, y!)), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(towards(15, 15), undefined);
  // The border between the right and the lower right is at 22.5 degrees.
  const at = (degrees: number) => [100 * Math.cos(degrees * Math.PI / 180), 50 * Math.sin(degrees * Math.PI / 180)] as const;
  assert.deepEqual([towards(...at(27)), towards(...at(27), 0), towards(...at(30), 0), towards(...at(-27), 0), towards(...at(-30), 0), towards(...at(200), 3)], [1, 0, 1, 0, 7, 4]);
});

function start(context: TestContext, aims = false, isSomeone = false) {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const surface = new EventTarget();
  const page = new EventTarget();
  const before = Object.getOwnPropertyDescriptor(globalThis, 'addEventListener');
  Object.defineProperty(globalThis, 'addEventListener', { configurable: true, value: page.addEventListener.bind(page) });
  context.after(() => { if (before) Object.defineProperty(globalThis, 'addEventListener', before); else delete (globalThis as { addEventListener?: unknown }).addEventListener; });
  const did: unknown[] = [];
  const stop = new AbortController();
  fingers(surface as HTMLElement, {
    tap: (x, y) => did.push(['tap', x, y]), steer: (right, down) => did.push([right, down]), resize: (step) => did.push(step), middle: () => [200, 200],
    someone: (x, y) => (isSomeone ? () => did.push(['choose', x, y]) : undefined),
    ...(aims && { aim: (right: number, down: number) => did.push(['aim', right, down]) }),
  }, stop.signal);
  const send = (type: string, x = 0, y = 0, pointerId = 1, pointerType = 'touch') => surface.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: y, pointerId, pointerType }));
  return { send, surface, page, stop, take: () => did.splice(0), tick: (ms: number) => context.mock.timers.tick(ms) };
}

test('a short touch is a tap where it began; the mouse is left alone', (context) => {
  const { send, take, tick } = start(context);
  send('pointerdown', 300, 200);
  tick(249);
  send('pointermove', 306, 204);
  send('pointerup', 306, 204);
  tick(1000);
  assert.deepEqual(take(), [['tap', 300, 200]]);
  send('pointerdown', 300, 200, 1, 'mouse');
  tick(1000);
  send('pointerup', 300, 200, 1, 'mouse');
  assert.deepEqual(take(), []);
});

test('a finger that stays or slides walks until it is lifted', (context) => {
  const { send, surface, take, tick, page, stop } = start(context);
  send('pointerdown', 300, 200);
  tick(250);
  send('pointermove', 200, 300);
  send('pointermove', 205, 205);
  send('pointerup', 205, 205);
  assert.deepEqual(take(), [[1, 0], [0, 1], [0, 0], [0, 0]]);
  send('pointerdown', 300, 200);
  send('pointermove', 313, 200);
  assert.deepEqual(take(), [[1, 0]], 'sliding does not wait');
  send('pointercancel');
  assert.deepEqual(take(), [[0, 0]]);
  send('pointerdown', 300, 200);
  tick(250);
  page.dispatchEvent(new Event('blur'));
  send('pointermove', 200, 300);
  assert.deepEqual(take(), [[1, 0], [0, 0]]);
  send('pointerdown', 300, 200);
  tick(250);
  surface.dispatchEvent(Object.assign(new Event('pointerdown'), { clientX: 200, clientY: 300, pointerId: 9, pointerType: 'touch', isPrimary: true }));
  tick(250);
  send('pointerup', 200, 300, 9);
  assert.deepEqual(take(), [[1, 0], [0, 0], [0, 1], [0, 0]], 'one that was never seen to lift does not walk on');
  send('pointerdown', 300, 200);
  stop.abort();
  tick(250);
  assert.deepEqual(take(), []);
});

test('two fingers change the size, and neither walks nor taps', (context) => {
  const { send, take, tick } = start(context);
  send('pointerdown', 300, 200);
  tick(250);
  send('pointerdown', 400, 200, 2);
  assert.deepEqual(take(), [[1, 0], [0, 0]]);
  send('pointermove', 425, 200, 2);
  send('pointermove', 431, 200, 2);
  send('pointermove', 440, 200, 2);
  assert.deepEqual(take(), [1]);
  send('pointermove', 398, 200, 2);
  assert.deepEqual(take(), [-1]);
  send('pointerup', 398, 200, 2);
  send('pointermove', 100, 100);
  tick(1000);
  // Nor when another finger joins what is left.
  send('pointerdown', 400, 200, 3);
  send('pointermove', 800, 200, 3);
  send('pointerup', 800, 200, 3);
  send('pointerup', 100, 100);
  assert.deepEqual(take(), []);
  send('pointerdown', 300, 200);
  send('pointerup', 300, 200);
  assert.deepEqual(take(), [['tap', 300, 200]]);
});

test('phones begin with a larger world, other screens as before', () => {
  assert.deepEqual([firstZoom(1, 1080), firstZoom(2, 1200), firstZoom(1, 390), firstZoom(2, 375), firstZoom(2.625, 412), firstZoom(3, 390), firstZoom(4, 360)], [2, 2, 2, 3, 4, 5, 5]);
});

test('where any direction counts, a finger tells its own', (context) => {
  const { send, take, tick } = start(context, true);
  send('pointerdown', 300, 230);
  tick(250);
  send('pointermove', 210, 190);
  send('pointerup', 210, 190);
  assert.deepEqual(take(), [['aim', 100, 30], ['aim', 0, 0], ['aim', 0, 0]]);
});

test('a finger that stays on somebody chooses them; a tap and a slide do what they always do', (context) => {
  const { send, take, tick } = start(context, false, true);
  send('pointerdown', 300, 200);
  tick(449);
  assert.deepEqual(take(), []);
  tick(1);
  send('pointermove', 400, 200);
  send('pointerup', 400, 200);
  assert.deepEqual(take(), [['choose', 300, 200]], 'neither a walk nor a tap follows');
  send('pointerdown', 300, 200);
  tick(200);
  send('pointerup', 300, 200);
  assert.deepEqual(take(), [['tap', 300, 200]]);
  send('pointerdown', 300, 200);
  send('pointermove', 320, 200);
  tick(1000);
  send('pointerup', 320, 200);
  assert.deepEqual(take(), [[1, 0], [0, 0]]);
  // Two fingers still pinch.
  send('pointerdown', 300, 200);
  send('pointerdown', 340, 200, 2);
  tick(1000);
  assert.deepEqual(take(), []);
});
