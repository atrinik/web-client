import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Controls, letter } from '../src/controls.ts';

test('letters follow the labels of the keyboard, except those that walk', () => {
  assert.equal(letter({ key: 'y', code: 'KeyZ' }), 'y');
  assert.equal(letter({ key: 'C', code: 'KeyC' }), 'c');
  assert.equal(letter({ key: 'с', code: 'KeyC' }), 'c');
  assert.equal(letter({ key: 'q', code: 'KeyA' }), '');
  assert.equal(letter({ key: 'Enter', code: 'Enter' }), '');
});

test('keys and fingers push together, and a click tells what lies there', () => {
  const canvas = new EventTarget();
  const told: unknown[] = [];
  const over = new AbortController();
  const controls = new Controls(canvas as HTMLElement, { push: (right, down) => told.push([right, down]), click: (target) => told.push(target) }, (x, y) => ({ tile: [x, y, 0] }), over.signal, canvas);
  const send = (type: string, more: object) => canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), more));
  send('keydown', { code: 'KeyW' });
  send('keydown', { code: 'KeyW', repeat: true });
  controls.steer(1, 0);
  send('keyup', { code: 'KeyW' });
  send('keyup', { code: 'KeyW' });
  controls.steer(0, 0);
  assert.deepEqual(told.splice(0), [[0, -1], [1, -1], [1, 0], [0, 0]]);
  send('pointerdown', { button: 0, pointerType: 'mouse', clientX: 3, clientY: 4 });
  send('pointerdown', { button: 2, pointerType: 'mouse', clientX: 3, clientY: 4 });
  over.abort();
  send('keydown', { code: 'KeyW' });
  assert.deepEqual(told, [{ tile: [3, 4, 0] }]);
});

test('the right button only chooses, and the menu of the browser stays away where that is possible', () => {
  for (const chooses of [true, false]) {
    const canvas = new EventTarget();
    const told: unknown[] = [];
    const over = new AbortController();
    new Controls(canvas as HTMLElement, { push: () => {}, click: () => told.push('click'), aim: () => told.push('aim'), ...(chooses && { choose: (target) => told.push(target) }) }, (x, y) => ({ tile: [x, y, 0] }), over.signal, canvas);
    const send = (type: string, more: object) => canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), more));
    send('pointerdown', { button: 2, pointerType: 'mouse', clientX: 3, clientY: 4 });
    send('pointerdown', { button: 1, pointerType: 'mouse', clientX: 3, clientY: 4 });
    assert.equal(send('contextmenu', {}), !chooses);
    assert.deepEqual(told, chooses ? [{ tile: [3, 4, 0] }] : []);
    over.abort();
  }
});
