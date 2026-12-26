import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Condition, FigurePart_Magic } from '@atrinik/play-protocol';
import type { Gear, GearPart } from '../../src/assets/looks.ts';
import { AtrinikMagic, type Seen } from '../../src/atrinik/magic.ts';
import { spellNamed } from '../../src/world/magic/names.ts';
import { tileKey, type MapObject, type MapState, type Tile } from '../../src/world/map.ts';

/** The middle of a tile. */
const spot = (x: number, y = 0, level = 0) => ({ level, x: x * 1024 + 512, y: y * 1024 + 512 });
const part = (slot: string, magic: number): GearPart => ({ slot, name: '', colours: [], magic });
const gear = (conditions: number[], ...parts: GearPart[]): Gear => ({ conditions, parts });

function start() {
  let [all, away]: [Seen[], boolean] = [[], false];
  const magic = new AtrinikMagic({ spot: spot(0), get isAway() { return away; }, everybody: () => all });
  return {
    magic, leave: (is: boolean) => { away = is; }, see: (...seen: Seen[]) => { all = seen; magic.saw(); },
    lasting: (now: number) => [...magic.lasting(now)], looks: (now: number) => magic.happened(now).map(({ look }) => look).sort(),
  };
}
const whereOf = (at: object) => { const { x, y } = at as { x: number; y: number }; return [x, y]; };

test('a spell flies from one end to the other, and an arrow is none', () => {
  const { magic, lasting } = start();
  magic.flies({ from: spot(0), to: spot(8), ticks: 10 }, 'bullet', 0);
  magic.flies({ from: spot(0), to: spot(8), ticks: 10 }, 'arrow', 0);
  const ways = [0, 125, 250, 499].map((now) => lasting(now));
  assert.deepEqual(ways.map((way) => way.length), [1, 1, 1, 1]);
  assert.deepEqual([ways[0]![0]!.look, new Set(ways.map(([one]) => one!.key)).size], ['magic-bolt', 1]);
  assert.deepEqual(ways.slice(0, 3).map(([one]) => whereOf(one!.at)), [[0, 0], [2, 0], [4, 0]]);
  assert.deepEqual(lasting(500), []);
});

test('a hit looks like the spell that arrives, like the kind of the damage, or like a blow', () => {
  const { magic, looks } = start();
  magic.hurts(spot(3), '', 'kobold', 0);
  assert.deepEqual(looks(0), ['blood', 'hit-sparks']);
  magic.hurts(spot(3), 'slash', 'skeleton', 0);
  assert.deepEqual(looks(0), ['hit-sparks'], 'who has no blood shows none');
  magic.hurts(spot(3), 'cold', 'human_male', 0);
  assert.deepEqual(looks(0), ['frost-hit']);
  magic.hurts(spot(3), 'constructor', 'skeleton', 0);
  assert.deepEqual(looks(0), ['hit-sparks']);
  magic.hurts(spot(3), 'poison', 'human_male', 0);
  assert.deepEqual(looks(0), [], 'poison works from within');
  magic.flies({ from: spot(0), to: spot(8), ticks: 10 }, 'cause_wounds', 1000);
  magic.hurts(spot(3), '', 'kobold', 1200);
  assert.deepEqual(looks(1200), ['blood', 'hit-sparks'], 'it is still on its way to somebody else');
  magic.hurts(spot(8), '', 'kobold', 1480);
  magic.hurts(spot(9), '', 'kobold', 1600);
  magic.hurts(spot(8), '', 'kobold', 2000);
  assert.deepEqual(looks(2000), ['blood', 'hit-sparks', 'wound-hit'], 'and later it is over');
});

test('nothing of the next place shows over the picture of the last one', () => {
  const { magic, leave, lasting, looks } = start();
  leave(true);
  magic.flies({ from: spot(0), to: spot(8), ticks: 10 }, 'bullet', 0);
  magic.hurts(spot(3), 'fire', '', 0);
  assert.deepEqual([lasting(100), looks(100)], [[], []]);
  leave(false);
  assert.deepEqual([lasting(200).length, looks(200)], [1, []]);
});

test('a ball bursts where its way ends, and nothing that nobody saw is made up for', () => {
  const { magic, looks } = start();
  magic.flies({ from: spot(0), to: spot(4), ticks: 5 }, 'meteor.101', 0);
  assert.deepEqual([looks(200), looks(250), looks(251)], [[], ['blast'], []]);
  magic.casts('7', 300);
  magic.heals('self', 300);
  assert.deepEqual(looks(300), ['cast', 'heal']);
  magic.dies(spot(2), 400);
  assert.deepEqual(looks(5000), [], 'the page was in the background');
});

test('everybody shows their state and the magic that they wear', () => {
  const { see, lasting } = start();
  see(
    { who: 'self', at: spot(0), gear: gear([Condition.POISON, Condition.DISEASE, 99], part('weapon', FigurePart_Magic.FLAMES), part('left_ring', 1), part('right_ring', 1)) },
    { who: '8', at: spot(2), gear: gear([Condition.WEAKNESS], part('ranged', FigurePart_Magic.FROST), part('ammunition', 1), part('body', 1), part('body', FigurePart_Magic.SPARKS)) },
    { who: '9', at: spot(1), gear: gear([], part('body', 0)) }, { who: '10', at: spot(1) }, { who: '11', at: spot(1), gear: gear([], part('weapon', 77)) },
  );
  assert.deepEqual(lasting(0).map(({ look, at }) => [look, ...Object.values(at)]), [
    ['poisoned', 'self'], ['weak', '8'], ['blade-fire', 'self', 'weapon'], ['worn-gleam', 'self'], ['blade-gleam', '11', 'weapon'], ['blade-frost', '8', 'bow'], ['worn-sparks', '8'],
  ]);
  assert.equal(new Set(lasting(0).map(({ key }) => key)).size, 7);
  see();
  assert.deepEqual(lasting(1), []);
});

test('of a crowd the nearest show their gear, and the player always', () => {
  const { see, lasting } = start();
  see(...Array.from({ length: 300 }, (_, at) => ({ who: `${at + 1}`, at: spot(300 - at), gear: gear([Condition.POISON], part('weapon', 1)) })), { who: 'self', at: spot(0), gear: gear([], part('weapon', 1)) });
  const who = (look: string) => lasting(0).filter((each) => each.look === look).map(({ at }) => (at as { who: string }).who);
  assert.deepEqual([who('blade-gleam').length, ...who('blade-gleam').slice(0, 2), who('poisoned').length], [40, 'self', '300', 100]);
});

test('a fire of the place burns on its tile, but not in the fog, and a glow comes again', () => {
  const { magic, lasting, looks } = start();
  const names: Record<number, string> = { 1: 'burnout', 2: 'meffect_blue', 3: 'effect_explosion' };
  const tile = (fog: boolean, ...faces: number[]) => ({ fog, objects: new Map(faces.map((face, at) => [6 + 7 * at, { layer: 6 + 7 * at, face, flags: 0 }])) }) as unknown as Tile;
  const tell = (reset: boolean, tiles: [number, Tile][]) => magic.told({ state: { levels: new Map([[0, new Map(tiles)]]) } as unknown as MapState, reset, changed: new Map([[0, new Set([tileKey(1, 2), tileKey(3, 3)])]]), hits: [] }, ({ face }: MapObject) => spellNamed(names[face] ?? ''), undefined, 3000);
  tell(true, [[tileKey(1, 2), tile(false, 1, 2)], [tileKey(3, 3), tile(true, 1)]]);
  assert.deepEqual(lasting(0).map(({ look, at }) => [look, at]), [['small-fire', { level: 0, x: 1, y: 2, subLayer: 0, height: 0 }]]);
  assert.deepEqual([looks(0), looks(500), looks(1000)], [['glow-blue'], [], ['glow-blue']]);
  tell(false, []);
  assert.deepEqual([lasting(2000), looks(2000)], [[], []]);
  for (const _ of [1, 2]) tell(false, [[tileKey(1, 2), tile(false, 3)]]);
  assert.deepEqual([looks(3000), looks(4000), looks(5000)], [['blast'], [], []], 'a blast is one blast');
});
