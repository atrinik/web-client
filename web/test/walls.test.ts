import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FITTINGS, masonry, REPEAT } from '../src/assets/masonry.ts';
import { isDoor, Mason, pieceOf as pieceOfKind } from '../src/world/walls.ts';
import { KINDS, mason } from './kinds-table.ts';

const pieceOf = (face: string) => pieceOfKind(KINDS.of(face));

test('the names of the pieces say what stands on which side', () => {
  const sides = (face: string) => { const { south, east, height, thickness } = pieceOf(face)!; return [south, east, height, thickness]; };
  assert.deepEqual(sides('wall_stone.d.111'), ['wall', undefined, 24, 0.25]);
  assert.deepEqual(sides('wall_stone12.d.131'), [undefined, 'wall', 24, 0.25]);
  assert.deepEqual(sides('wall_stone4.d.141'), ['wall', 'wall', 24, 0.25]);
  assert.deepEqual(sides('wall_stone4.d.181'), [undefined, undefined, 24, 0.25]);
  assert.deepEqual(sides('wall_marble1.d.111'), [undefined, 'wall', 24, 0.25]);
  assert.equal(pieceOf('wall_stone4_w.111')?.south, 'window');
  assert.equal(pieceOf('wall_stone4_w1.131')?.east, 'grille');
  assert.equal(pieceOf('wall_stone9_w2.111')?.south, 'framed');
  assert.equal(pieceOf('wall_stone10_w2.111')?.south, 'open');
});

test('every other piece stays a picture', () => {
  for (const name of ['', 'x', 'wall_stone_fence.111', 'doorway_stone1.111', 'wall_spiked.111', 'wall_stone4.d.121', 'wall_stone4.111', 'wall_wood1.d.111', 'wall_stone4_w3.111', 'xwall_stone4.d.111', 'wall_high.111', 'fwall_stone.d.101', 'roof_brick.111']) {
    assert.equal(pieceOf(name), undefined, name);
  }
  assert.deepEqual(['door_wood1.111', 'gate_lock1.111', 'curtain1.111', 'door_bar1.111', 'secret_door1.111'].map(isDoor), [true, true, true, false, false]);
});

test('without the table, walls stay pictures', () => {
  assert.equal(pieceOfKind(undefined), undefined);
  assert.equal(new Mason((id) => ({ id }) as never).kinds, undefined);
});

test('the pattern of an upper storey runs on from below', () => {
  const base = (foot: number) => mason().wall(pieceOf('wall_stone4.d.111')!, 50, foot, { south: false, east: false }, 'wall', { west: true, right: true, far: true, near: true }, [0, 0]).shapes[0].base;
  assert.deepEqual([0, 50, 100, -30].map(base), [0, 50, 0, 70]);
});

test('stone looks the same in every browser, and has to fill a storey', () => {
  const kind = { stone: [120, 110, 100], joint: [60, 60, 60], rows: [25, 25], lengths: [20, 30] } as const;
  assert.deepEqual(masonry(kind, 3), masonry(kind, 3));
  assert.notDeepEqual(masonry(kind, 3).rgba, masonry(kind, 4).rgba);
  assert.equal(masonry(kind, 3).height, REPEAT.rise);
  assert.throws(() => masonry({ ...kind, rows: [25] }, 3));
});

test('iron bars are open between them, and nothing else is', () => {
  const holes = (name: keyof typeof FITTINGS) => FITTINGS[name]().rgba.some((value, at) => at % 4 === 3 && value < 255);
  assert.deepEqual((Object.keys(FITTINGS) as (keyof typeof FITTINGS)[]).filter(holes), ['iron']);
});
