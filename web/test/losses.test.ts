import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TilewrightError } from '@seraphinastudios/tilewright-render';
import { isBroken, isLoss, Losses } from '../src/losses.ts';

test('a lost device is replaced, then drawn on in another way, and then given up', () => {
  const losses = new Losses();
  assert.equal(losses.any, false);
  assert.deepEqual([1000, 20_000, 59_000].map((now) => losses.lost(now)), ['same', 'other', 'none']);
  assert.equal(losses.any, true);
});

test('losses that are a minute apart do not count together', () => {
  const losses = new Losses();
  assert.deepEqual([0, 60_000, 120_000, 121_000].map((now) => losses.lost(now)), ['same', 'same', 'same', 'other']);
});

test('only a lost device is a loss', () => {
  assert.equal(isLoss(new TilewrightError('device-lost', 'the GPU device was lost')), true);
  assert.equal(isLoss(new TilewrightError('surface-lost', 'gone')), true);
  for (const error of [new TilewrightError('internal', 'a trap'), new Error('device-lost'), undefined, 'device-lost']) assert.equal(isLoss(error), false);
  assert.deepEqual([new TilewrightError('internal', 'a trap'), new TilewrightError('backend-unavailable', 'none'), undefined].map(isBroken), [true, false, false]);
});
