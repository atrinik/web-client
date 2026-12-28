import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Pack, placed, shorter } from '../../src/atrinik/pack.ts';
import type { Land } from '../../src/world/land.ts';
import { ADULTS, RATS, YOUNG } from '../fake-figures.ts';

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
  assert.equal(nameOf(it, it.face('water_lt_icy.101', true)), 'water_lt.101');
  assert.equal(it.animation('water_still_icy'), it.animation('water_still'));
  assert.equal(nameOf(it, it.still('water_still_icy', 1)!), 'water_still.1');
  assert.deepEqual([...it.missing], []);
});

test('knows places of water and grass by their own names, with the same pictures', () => {
  const at = [1, 0, 0, 0, 48, 23] as const;
  const floors = { floor: (name: string) => (name === 'lawn.1' || name === 'lawn_mid.1' ? { soil: 'grass', turned: false } : undefined) } as Land;
  const [index, animations] = placed({ schema: '', atlases: [], faces: { 'lake.101': at, 'water_dk2.101': at, 'lawn.1': at, 'gate.1': at, 'water_lt_m.121': at } }, { water_still: [1, 'lake.101', 'lake.101'], gate: [1, 'gate.1'] }, floors);
  assert.deepEqual(Object.keys(index.faces).sort(), ['gate.1', 'lake.101', 'lake_calm.101', 'lake_dark.101', 'lawn.1', 'lawn_dull.1', 'lawn_mid.1', 'water_dk2.101', 'water_dk2_calm.101', 'water_dk2_dark.101', 'water_lt_m.121']);
  assert.equal(index.faces['lake_calm.101'], at);
  assert.deepEqual(animations['water_still_dark'], [1, 'lake_dark.101', 'lake_dark.101']);
  assert.deepEqual(Object.keys(animations), ['water_still', 'gate', 'water_still_calm', 'water_still_dark']);
  // Those of a newer art stay as they are.
  const other = [2, 0, 0, 0, 48, 23] as const;
  assert.equal(placed({ schema: '', atlases: [], faces: { 'lake.101': at, 'lake_calm.101': other } }, {})[0].faces['lake_calm.101'], other);
});

test('leaves out one word only, and never where the name is known', () => {
  const it = pack();
  assert.equal(nameOf(it, it.face('water_lt_icy_deep.101', true)), 'missing');
  assert.equal(it.animation('water_still_icy_deep'), undefined);
  assert.deepEqual([...it.missing], ['water_lt_icy_deep.101']);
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
