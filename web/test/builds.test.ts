import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBuilds } from '../src/assets/builds.ts';
import { BODIES_FILE, BUILDS } from './fake-figures.ts';

test('the list of bodies tells how high they are and how they sit', () => {
  assert.deepEqual([...BUILDS.keys()], ['man', 'woman']);
  assert.deepEqual([BUILDS.get('man')!.head, BUILDS.get('woman')!.sits.lower, BUILDS.get('woman')!.sits.next[4]], [33, 10, [2, 6]]);
  assert.deepEqual(BUILDS.get('man')!.sits.ways[3], [['sit_1', 0, 5], ['sit_1_3', 0, 3]]);
});

test('a list of bodies that is not as known is refused', () => {
  const changed = (change: (file: any) => void) => { const file = structuredClone(BODIES_FILE); change(file); return () => readBuilds(file); };
  assert.throws(changed((file) => (file.version = 2)), /version 2/);
  assert.throws(changed((file) => delete file.bodies.man.head), /head of man/);
  assert.throws(changed((file) => (file.bodies.man.sits.lower = '11')), /lower of man/);
  assert.throws(changed((file) => (file.bodies.man.sits.first = [])), /first of man/);
  assert.throws(changed((file) => delete file.bodies.man.sits.next[3]), /pose 3/);
  assert.throws(changed((file) => delete file.bodies.woman.sits.ways[6]), /pose 6/);
  assert.throws(changed((file) => (file.bodies.woman.sits.ways[6][0] = ['sit_2', 7, 7])), /no pictures/);
  assert.throws(() => readBuilds(null), /no object/);
});
