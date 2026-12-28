import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Pack, shorter } from '../../src/atrinik/pack.ts';
import { YOUNG } from '../fake-figures.ts';

const pack = () => new Pack(
  { schema: '', atlases: [], faces: Object.fromEntries(['water_lt.101', 'water_still.1', 'gate_1.111', 'gate.1'].map((name) => [name, [1, 0, 0, 0, 48, 23]])) },
  { schema: '', release: 'v1.0.0', animations: { water_still: [1, 'water_still.1'], gate: [1, 'gate.1'] } },
);
const nameOf = ({ library }: Pack, face: number) => library.faces[face]?.name;

test('leaves out the last word of a name before the dot', () => {
  assert.deepEqual(['water_lt_calm.101', 'water_still_dark', 'water_lt.101', 'lake.101', 'lake', '', '_calm.101'].map(shorter),
    ['water_lt.101', 'water_still', 'water.101', undefined, undefined, undefined, undefined]);
});

test('shows a new kind of something as the kind that it knows', () => {
  const it = pack();
  assert.equal(nameOf(it, it.face('water_lt_calm.101', true)), 'water_lt.101');
  assert.equal(it.animation('water_still_dark'), it.animation('water_still'));
  assert.equal(nameOf(it, it.still('water_still_dark', 1)!), 'water_still.1');
  assert.deepEqual([...it.missing], []);
});

test('leaves out one word only, and never where the name is known', () => {
  const it = pack();
  assert.equal(nameOf(it, it.face('water_lt_calm_deep.101', true)), 'missing');
  assert.equal(it.animation('water_still_dark_deep'), undefined);
  assert.deepEqual([...it.missing], ['water_lt_calm_deep.101']);
  assert.equal(nameOf(it, it.face('gate_1.111', false)), 'gate_1.111');
  assert.equal(it.animation('gate_1.111'), undefined, 'that is a picture');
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
