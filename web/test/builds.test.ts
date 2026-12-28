import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBuilds } from '../src/assets/builds.ts';
import { BODIES_FILE, BUILDS, YOUNG_BODIES_FILE } from './fake-figures.ts';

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

test('the list says which pieces cover enough by themselves, and how much lower bare feet are', () => {
  const read = (pieces?: unknown, barefoot?: unknown) => {
    const { man } = BODIES_FILE.bodies;
    return readBuilds({ version: 1, bodies: { man: { ...man, ...(pieces !== undefined && { pieces }), sits: { ...man.sits, ...(barefoot !== undefined && { barefoot }) } } } }).get('man')!;
  };
  assert.deepEqual([read().whole, read().sits.barefoot], [new Set(), new Map()], 'older lists do not');
  const { whole, sits } = read({ gown: { whole: true }, axe: { hands: 'right' }, shoes: { whole: false, rise: 2 } }, { sit_1: [0, 1, 2], rest_1: [-1] });
  assert.deepEqual([whole, sits.barefoot], [new Set(['gown']), new Map([['sit_1', [0, 1, 2]], ['rest_1', [-1]]])]);
  for (const pieces of [[], { gown: true }, { gown: { whole: 'yes' } }]) assert.throws(() => read(pieces), /man/);
  for (const barefoot of [[], { sit_1: 2 }, { sit_1: [] }, { sit_1: [0.5] }, { sit_1: ['1'] }]) assert.throws(() => read(undefined, barefoot), /man/);
});

test('a body can have one way to sit, and shorter steps than others', () => {
  const builds = readBuilds(YOUNG_BODIES_FILE);
  assert.deepEqual([builds.get('child')!.step, builds.get('teen')!.step, builds.get('man')!.step, builds.get('child')!.sits.next], [0.5, 0.88, 1, { 2: [] }]);
  for (const step of [0, -1, '1', null, 10]) assert.throws(() => readBuilds({ version: 1, bodies: { child: { ...YOUNG_BODIES_FILE.bodies.child, step } } }), /step of child/);
});
