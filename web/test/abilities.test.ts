import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signal } from '@preact/signals';
import { has, type Play } from '../src/play/play.ts';

test('a game has only what its server can do', () => {
  const play = { stats: signal(new Map()), shoot() {} } as unknown as Play;
  assert.ok(has(play) && has(play, 'stats') && has(play, 'stats', 'shoot'));
  assert.equal(has(play, 'stats', 'items'), false);
});
