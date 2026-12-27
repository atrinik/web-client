import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Cold } from '@atrinik/play-protocol';
import { Hardship } from '../../src/atrinik/hardship.ts';
import type { Strain } from '../../src/play/outside.ts';

function hiker() {
  const around = { strain: { isOutside: true, isHarsh: true, snow: 0, sight: 18 } as Strain, load: 0, notes: [] as string[], note(text: string) { around.notes.push(text); } };
  const hardship = new Hardship(around);
  const cold = (now: number, goal: number, isStart = false) => hardship.cold({ now, goal } as Cold, isStart);
  const sign = (key: string) => hardship.now.value.find((one) => one.key === key);
  return { around, hardship, cold, sign };
}

test('nothing shows where the weather does nothing', () => {
  const { around, hardship } = hiker();
  hardship.cold(undefined, true);
  assert.deepEqual([hardship.now.value, around.notes], [[], []]);
});

test('the sign for the cold says what it does and what helps', () => {
  const { cold, sign, around } = hiker();
  cold(12, 40);
  assert.deepEqual([sign('cold')!.amount, sign('cold')!.isHarmful], ['12', false]);
  assert.match(sign('cold')!.text, /colder.*fire/);
  assert.doesNotMatch(sign('cold')!.text, /mana/, 'with a goal below 50 nothing ever comes of it');
  assert.deepEqual(around.notes, []);
  cold(50, 100);
  assert.equal(sign('cold')!.isHarmful, true);
  assert.match(sign('cold')!.text, /do not come back/);
  cold(80, 100);
  assert.match(sign('cold')!.text, /15 % slower/);
  cold(0, 0);
  assert.equal(sign('cold'), undefined);
});

test('under a roof the cold does nothing any more', () => {
  const { around, hardship, cold, sign } = hiker();
  cold(90, 100);
  around.strain = { isOutside: false, isHarsh: false, snow: 0, sight: 18 };
  cold(90, 0);
  hardship.feel();
  assert.equal(sign('cold')!.isHarmful, false);
  assert.equal(sign('cold')!.text, 'You are getting warmer.');
});

test('each thing is told once, and again only after one was warm', () => {
  const { around, hardship, cold } = hiker();
  cold(1, 100);
  for (const now of [49, 50, 49, 50, 80, 79, 80]) cold(now, 100);
  assert.equal(around.notes.length, 3);
  const after = hiker();
  after.hardship.resume(hardship);
  after.cold(80, 100, true);
  assert.deepEqual(after.around.notes, [], 'nor after a lost connection');
  cold(0, 0);
  cold(1, 100);
  assert.equal(around.notes.length, 3, 'nor that it is cold after each fire');
  cold(50, 100);
  assert.equal(around.notes.length, 4);
});

test('the sign for the snow adds up all that makes slower, up to half', () => {
  const { around, hardship, cold, sign } = hiker();
  around.strain = { isOutside: true, isHarsh: true, snow: 15, sight: 18 };
  hardship.feel();
  assert.equal(sign('snow')!.amount, '−15%');
  assert.doesNotMatch(sign('snow')!.text, /in all/);
  around.load = 10;
  cold(85, 100);
  assert.match(sign('snow')!.text, /With the cold and your load it is 40 % in all\./);
  around.load = 50;
  hardship.feel();
  assert.match(sign('snow')!.text, /50 % in all/);
});

test('in a gentle place the cold does nothing any more either, unless it goes on', () => {
  const { around, cold, sign } = hiker();
  around.strain = { isOutside: true, isHarsh: false, snow: 0, sight: 18 };
  cold(90, 0);
  assert.deepEqual([sign('cold')!.isHarmful, sign('cold')!.text, around.notes], [false, 'You are getting warmer.', []]);
  cold(90, 100);
  assert.equal(sign('cold')!.isHarmful, true, 'nobody gets colder where nothing chills');
});

test('looking before the server has said how cold one is forgets nothing', () => {
  const { hardship, cold } = hiker();
  cold(80, 100);
  const after = hiker();
  after.hardship.resume(hardship);
  after.hardship.feel();
  after.cold(80, 100, true);
  assert.deepEqual(after.around.notes, []);
});

test('whoever comes back warm is told again what the cold does', () => {
  const { hardship, cold } = hiker();
  cold(80, 100);
  const after = hiker();
  after.hardship.resume(hardship);
  // The server leaves it out at the start when there is nothing to say.
  after.hardship.cold(undefined, true);
  after.cold(80, 100);
  assert.equal(after.around.notes.length, 2);
});
