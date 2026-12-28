import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBuilds } from '../src/assets/builds.ts';
import { readFixed } from '../src/assets/fixed.ts';
import { Pack } from '../src/atrinik/pack.ts';
import { NAMED_OUTFITS, PEOPLE_FILE, YOUNG, YOUNG_BODIES_FILE } from './fake-figures.ts';

const BUILDS = readBuilds(YOUNG_BODIES_FILE);

test('the list of people who always look the same names a body of a file, its colours and its hair', () => {
  const fixed = readFixed(PEOPLE_FILE, NAMED_OUTFITS, BUILDS);
  assert.deepEqual([...fixed.keys()], ['childm2', 'childf1', 'teen_helena']);
  assert.deepEqual(fixed.get('childm2'), { look: { body: 'child', variant: 'child_shirt', dyes: [2, 257, 258, 259], parts: [{ shape: 'hair_coils', dyes: [21] }] } });
  assert.equal(fixed.get('teen_helena')!.image, 'man.1');
  assert.equal(readFixed({ version: 1, people: {} }, NAMED_OUTFITS, BUILDS).size, 0);
});

test('a list of these people that is not as known is refused', () => {
  const changed = (change: (person: any) => void) => { const file = structuredClone(PEOPLE_FILE); change(file.people.childm2); return () => readFixed(file, NAMED_OUTFITS, BUILDS); };
  assert.throws(() => readFixed({ ...PEOPLE_FILE, version: 2 }, NAMED_OUTFITS, BUILDS), /version 2/);
  assert.throws(() => readFixed({ version: 1 }, NAMED_OUTFITS, BUILDS), /people is no object/);
  assert.throws(changed((person) => (person.figure = 'ogre')), /nothing about ogre/);
  assert.throws(changed((person) => delete person.body), /the body of childm2/);
  assert.throws(changed((person) => (person.skin = 'constructor')), /the skin of childm2 is unknown/);
  assert.throws(changed((person) => (person.hair_colour = 'green')), /the hair colour of childm2/);
  assert.throws(changed((person) => (person.clothes = 'dye1')), /clothes of childm2/);
  assert.throws(changed((person) => (person.clothes = ['dye1', 'dye99'])), /unknown: dye99/);
  assert.throws(changed((person) => (person.image = 3)), /image of childm2/);
});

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
