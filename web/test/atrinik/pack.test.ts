import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Pack } from '../../src/atrinik/pack.ts';
import { ADULTS, RATS, YOUNG } from '../fake-figures.ts';

test('people who are newer than the art have an animation of the one picture that the world names, and others keep theirs', () => {
  const faces = { 'man.1': [1, 0, 0, 0, 1, 1], 'child.1': [2, 0, 0, 0, 1, 1] } as const;
  const pack = (fixed?: typeof YOUNG.fixed) => new Pack({ schema: '', atlases: [], faces }, { schema: '', release: '', animations: { childm2: [1, 'child.1', 'child.1'] } }, undefined, undefined, { ...YOUNG, ...(fixed && { fixed }) });
  const { library } = pack();
  const of = (name: string) => library.animations[pack().animation(name) ?? 0]!;
  assert.deepEqual([of('childm2').faces.length, library.faces[of('childm2').faces[0]!]!.name], [2, 'child.1']);
  assert.deepEqual([of('teen_helena').name, of('teen_helena').facings, of('teen_helena').faces.map((face) => library.faces[face]!.name)], ['teen_helena', 1, ['man.1']]);
  assert.equal(pack().animation('childf1'), undefined, 'without a picture there is nothing to show instead');
  assert.equal(pack(new Map()).animation('teen_helena'), undefined);
});

test('a creature that is drawn as a figure strikes with pictures, though the art has none, and does not jump', () => {
  const faces = { 'rat.1': [1, 0, 0, 0, 1, 1] } as const;
  const animations = { rat_b: [25, ...Array<string>(25).fill('rat.1')] as [number, ...string[]], rat_z: [25, ...Array<string>(25).fill('rat.1')] as [number, ...string[]] };
  const pack = (figures = RATS) => new Pack({ schema: '', atlases: [], faces }, { schema: '', release: '', animations }, undefined, undefined, figures);
  assert.deepEqual([pack().strikes('rat_b'), pack().strikes('rat_z'), pack(YOUNG).strikes('rat_b')], [1, 0, 0]);
});

test('grown people of the world who are dressed like players fight and fall in their pictures, and have the old picture of the list until then', () => {
  const pack = (figures = ADULTS) => new Pack({ schema: '', atlases: [], faces: { 'man.1': [1, 0, 0, 0, 1, 1] } }, { schema: '', release: '', animations: {} }, undefined, undefined, figures);
  const { library } = pack();
  assert.deepEqual(library.animations[pack().animation('guard')!]!.faces.map((face) => library.faces[face]!.name), ['man.1']);
  assert.deepEqual(['guard', 'human_male'].map((name) => [pack().strikes(name), pack().falls(name)]), [[1, true], [0, false]]);
  // The page has the list, but cannot tell what it means.
  const without = pack({ ...ADULTS, adults: new Map([['guard', { image: 'man.1' }]]) });
  assert.deepEqual([without.animation('guard') !== undefined, without.falls('guard')], [true, false]);
});
