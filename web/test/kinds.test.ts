import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Kinds, picturesOf, wallKinds } from '../src/world/kinds.ts';
import { Materials } from '../src/assets/materials.ts';
import { Mason, pieceOf, solidOf } from '../src/world/walls.ts';
import { KINDS, PICTURES, TABLE } from './kinds-table.ts';
// @ts-expect-error: a plain script of the build
import { credit } from '../tools/credits.mjs';
// @ts-expect-error: a plain script of the build
import { archiveOf } from '../tools/release.mjs';

type Table = typeof TABLE;
const table = (change: (table: Record<string, any> & Table) => void): unknown => {
  const copy = structuredClone(TABLE);
  change(copy as never);
  return copy;
};

test('a picture is a wall, a block, rock or a roof by its name and number', () => {
  const stone = { name: 'wall_stone4.d', material: 'stone', planned: false, cap: 'coping', height: 24, shape: 'wall', south: true, east: false, thickness: 0.25 } as const;
  assert.deepEqual(KINDS.of('wall_stone4.d.111'), stone);
  assert.deepEqual(KINDS.of('wall_stone4.d.181'), { ...stone, south: false });
  assert.deepEqual(KINDS.of('wall_stone4_w.131'), { ...stone, name: 'wall_stone4_w', south: false, east: true, height: 50, opening: 'window' });
  assert.deepEqual(KINDS.of('wall_high.111'), { ...stone, name: 'wall_high', south: false, east: true, height: 66, top: 'battlements' }, 'the numbers of some are the other way round');
  assert.deepEqual(KINDS.of('wall_high_c.111'), { ...KINDS.of('wall_high.111'), name: 'wall_high_c', bottom: 48 }, 'the upper end of a wall');
  assert.deepEqual(KINDS.of('fwall_stone.d.101'), { name: 'fwall_stone.d', material: 'stone', planned: false, cap: 'coping', height: 24, shape: 'block' });
  assert.deepEqual(KINDS.of('fwall_stone2.d.101'), { name: 'fwall_stone2.d', material: 'stone', planned: false, cap: 'coping', height: 24, shape: 'cut', without: 'left' });
  assert.deepEqual(KINDS.of('wall_round.104'), { name: 'wall_round', material: 'stone', planned: false, cap: 'coping', height: 24, shape: 'round', without: 'front' });
  assert.equal(KINDS.of('fwall_ice.101')?.planned, true);
  assert.deepEqual(KINDS.of('roof_thatch.141'), { name: 'roof_thatch', material: 'thatch', planned: false, cap: 'none', height: 10, shape: 'roof', fall: 'corner-strip', eave: 5 });
  assert.deepEqual(KINDS.of('wall_cave1b.121'), { name: 'wall_cave1b', material: 'rock', planned: false, cap: 'none', height: 24, shape: 'slope', high: new Set(['back', 'right', 'front']) });
});

test('two more digits are a dye', () => {
  const dye = (face: string) => (KINDS.of(face) as { dye?: unknown } | undefined)?.dye;
  assert.deepEqual(dye('wall_marble1.d.111'), [1, 0.86, 0.76]);
  assert.deepEqual(dye('wall_marble1.d.111-01'), [1, 0.85, 0.6]);
  assert.deepEqual(dye('wall_marble1.d.131-c-02-05'), [0.68, 0.89, 1], 'the first of two');
  assert.ok(KINDS.of('wall_marble1.d.131-c-00-05'));
  assert.equal(dye('wall_marble1.d.131-c-00-05'), undefined);
  assert.equal(KINDS.of('wall_marble1.d.111-09'), undefined, 'one that nobody knows');
  assert.equal(KINDS.of('wall_stone4.d.111-01'), undefined, 'a family without any');
});

test('everything else stays a picture', () => {
  for (const name of ['', 'x', '.111', 'wall_stone4', 'wall_stone4.111', 'wall_stone4.d.121', 'wall_stone4.d.1111', 'wall_stone4.d.111x', 'xwall_stone4.d.111', 'wall_stone98.d.111', 'wall_broken.111', 'chimney.101', 'fwall_rock1.d.101', 'constructor.111', '__proto__.111', 'roof_thatch.121']) {
    assert.equal(KINDS.of(name), undefined, name);
  }
});

test('what is planned stays a picture although its files are there, until the table says otherwise', () => {
  const files = { ...PICTURES, ice: ['ice.png', 'ice-half.png'] } as const;
  const isMade = (table: object, given: ConstructorParameters<typeof Kinds>[1]) => {
    const kinds = new Kinds(table, given);
    const block = pieceOf(kinds.of('fwall_ice.101')) ?? solidOf(kinds.of('fwall_ice.101'));
    return new Mason((id) => ({ id }) as never, kinds, new Materials(kinds.pictures, async () => { throw new Error('nobody asks'); }, () => {})).makes(block!.make);
  };
  const { planned: _, ...ice } = TABLE.materials.ice;
  const ready = { ...TABLE, materials: { ...TABLE.materials, ice } };
  assert.deepEqual([isMade(TABLE, files), isMade(TABLE, () => files), isMade(ready, files)], [false, false, true]);
  assert.deepEqual(Object.keys(new Kinds(TABLE, files).pictures), Object.keys(PICTURES));
});

test('a shape or a word that is newer than this client stays a picture, and no field is in the way', () => {
  const kinds = new Kinds(table((each) => {
    each.families.push({ family: 'arch', pictures: ['arch'], shape: 'arch', span: 3 } as never);
    each.families.push({ ...each.families[0]!, pictures: ['gothic.d'], opening: 'gothic', except: [] } as never);
    Object.assign(each.sides.usual, { 191: { edges: ['north'] } });
    Object.assign(each.sides.roof, { 191: { fall: 'gable' } });
    Object.assign(each.sides.cave, { 191: { high: ['middle'] } });
    Object.assign(each.sides.rounded, { 191: { without: 'middle' } });
    Object.assign(each.families[0]!, { smell: 'damp' });
    (each as any).more = 1;
  }));
  for (const face of ['arch.101', 'gothic.d.111', 'wall_stone4.d.191', 'roof_brick.191', 'wall_cave1.191', 'wall_round.191']) assert.equal(kinds.of(face), undefined, face);
  assert.deepEqual(kinds.of('wall_stone4.d.111'), KINDS.of('wall_stone4.d.111'));
});

test('a broken table is refused as a whole', () => {
  const wrong: readonly [string, unknown][] = [
    ['nothing', null], ['a list', []], ['no fields', {}],
    ['another version', table((each) => { each.version = 2; })],
    ['a picture twice', table((each) => { each.families.push(each.families[4]!); })],
    ['no such material', table((each) => { (each.families[4] as any).material = 'cheese'; })],
    ['a cap of nothing', table((each) => { (each.materials as any).stone.cap = 'hat'; })],
    ['a wrong hip', table((each) => { (each.materials as any).clay.hip = [8]; })],
    ['no such dye', table((each) => { (each.families.find(({ family }) => family === 'marble-wall') as any).dye = 'plaid'; })],
    ['a colour of no dye', table((each) => { (each.families.find(({ family }) => family === 'marble-wall') as any).colours['01'] = 'plaid'; })],
    ['no such sides', table((each) => { (each.families[0] as any).sides = 'toString'; })],
    ['an edge that is no word', table((each) => { (each.sides.usual[111] as any).edges = [1]; })],
    ['sides of another shape', table((each) => { (each.families[0] as any).sides = 'cave'; })],
    ['a dye of two parts', table((each) => { (each.dyes as any).sand = [1, 1]; })],
    ['a dye that is no number', table((each) => { (each.dyes as any).sand = [1, 1, '1']; })],
    ['no height', table((each) => { delete (each.families[0] as any).height; })],
    ['a wall up to the sky', table((each) => { (each.families[0] as any).height = 1e9; })],
    ['no thickness', table((each) => { (each.families[0] as any).thickness = 0; })],
    ['an edge above the roof', table((each) => { (each.families.find(({ family }) => family === 'tiles') as any).eave = 25; })],
    ...([undefined, 0, 66, 47.5, '48'] as const).map((bottom) => [`an upper end from ${bottom}`, table((each) => { (each.families.find(({ family }) => family === 'fortress-wall') as any).except[0].bottom = bottom; })] as [string, unknown]),
    ...['wall', 'picture', 'block'].map((shape) => [`a bottom of a ${shape}`, table((each) => { (each.families.find(({ family }) => family === 'fortress-wall') as any).except[0].shape = shape; })] as [string, unknown]),
    ['a hole that is no word', table((each) => { (each.families[0] as any).except[0].opening = 1; })],
  ];
  for (const [what, value] of wrong) assert.throws(() => new Kinds(value), /the table of walls is wrong/, what);
});

test('without a table that it can read, the page goes on', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const LIST = { schema: 'atrinik-web-materials-v1', release: '1.0.0', materials: { stone: ['0123456789abcdef.png', 'fedcba9876543210.png'] } };
  const ask = (files: Readonly<Record<string, () => Promise<Response>>>) => {
    context.mock.method(globalThis, 'fetch', (url: string) => files[url.replace('materials/', '')]!());
    return wallKinds('materials', true);
  };
  const [table, list] = [async () => Response.json(TABLE), async () => Response.json(LIST)];
  assert.deepEqual((await ask({ 'kinds.json': table, 'index.json': list }))?.pictures, { stone: LIST.materials.stone.map((file) => `materials/${file}`) });
  for (const bad of [
    async () => new Response('', { status: 404 }), async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }),
    async () => Response.json({ version: 2, schema: 'atrinik-web-materials-v2' }), async () => new Response('{', { headers: { 'content-type': 'application/json' } }), () => Promise.reject(new TypeError('offline')),
  ]) {
    assert.equal(await ask({ 'kinds.json': bad, 'index.json': list }), undefined);
    assert.equal(await ask({ 'kinds.json': table, 'index.json': bad }), undefined);
  }
  for (const files of [['0123456789abcdef.png'], ['../0123456789abcdef.png', 'fedcba9876543210.png'], 'x']) assert.throws(() => picturesOf({ ...LIST, materials: { stone: files } }, ''));
});

test('each tool replaces its own credits only, whichever runs first', () => {
  const directory = mkdtempSync(join(tmpdir(), 'credits-'));
  try {
    const file = join(directory, 'art', 'credits.txt');
    const parts = { art: 'By A.\n\n==== COPYING ====\n\n#### not a rule', people: 'By B.', walls: 'By C.' } as const;
    const all = Object.keys(parts) as (keyof typeof parts)[];
    const has = () => readFileSync(file, 'utf8');
    for (const order of [all, [...all].reverse(), ['people', 'art', 'walls'] as const]) {
      rmSync(file, { force: true });
      for (const what of order) credit(file, what, parts[what]);
      const before = has();
      for (const what of all) assert.ok(before.includes(`######## ${what} ########\n\n${parts[what]}\n`), what);
      for (const what of all) credit(file, what, parts[what]);
      assert.equal(has(), before, 'once more changes nothing');
      credit(file, 'people', 'By D.');
      assert.equal(has(), before.replace('By B.', 'By D.'));
    }
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test('one bad answer does not fail a deployment, and another file does', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const directory = mkdtempSync(join(tmpdir(), 'release-'));
  try {
    const sha256 = createHash('sha256').update('art').digest('hex');
    const get = (answers: (() => Response)[], given?: string) => {
      context.mock.method(globalThis, 'fetch', async () => answers.shift()!());
      return archiveOf('https://art.example/art.tar.gz', sha256, directory, given, 0);
    };
    const [good, busy] = [() => new Response('art'), () => new Response('', { status: 503 })];
    const path = await get([busy, () => { throw new TypeError('cut'); }, good]);
    assert.equal(readFileSync(path, 'utf8'), 'art');
    assert.equal(await get([], path), path);
    await assert.rejects(get([busy, busy, busy, good]), /503/);
    await assert.rejects(get([() => new Response('other')]), /not the pinned/);
  } finally {
    rmSync(directory, { recursive: true });
  }
});
