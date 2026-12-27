import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { covers, hides } from '../src/world/covers.ts';
import { LayerKind } from '../src/world/map.ts';

test('everything that can stand on a map is sorted by whether it hides people', () => {
  // `tools/standing.mjs` has these names from a release of the game's content.
  const names = JSON.parse(readFileSync(new URL('standing.json', import.meta.url), 'utf8')) as string[];
  assert.ok(names.length > 1000);
  assert.deepEqual(names.filter((name) => covers(name) === undefined), [], 'sort these into src/world/covers.ts');
});

test('the longest word counts, and a word ends where the letters do', () => {
  assert.deepEqual(['tree5.101', 'tree_branch2.101', 'tree_smalld.101', 'treehouse.101', 'barrel_water', 'bar.111', 'rock_alch.101', 'skin.101', 'wall_stone.d.111', 'wall_well.111', 'crystal2.101', 'crystal_red.101', 'crystal_red_s.101'].map(covers),
    [true, false, false, undefined, false, false, false, false, true, false, false, true, false]);
});

test('of unknown things, those that lie about and effects hide nobody', () => {
  const unknown = (layer: number) => hides({ layer, face: 1, flags: 0 }, 'new.101');
  assert.deepEqual([LayerKind.ITEM, LayerKind.EFFECT, LayerKind.ITEM2, LayerKind.WALL, LayerKind.LIVING, LayerKind.WALL + 7].map(unknown), [false, false, true, true, true, true]);
  assert.equal(hides({ layer: LayerKind.LIVING, face: 1, flags: 0 }, 'plant.101'), true);
});
