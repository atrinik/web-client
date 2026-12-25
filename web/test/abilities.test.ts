import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signal } from '@preact/signals';
import { has, type Play } from '../src/play/play.ts';

test('a game has only what its server can do', () => {
  const play = { slots: { row: signal(0) }, use() {} } as unknown as Play;
  assert.ok(has(play) && has(play, 'slots') && has(play, 'slots', 'use'));
  assert.equal(has(play, 'slots', 'items'), false);
});
