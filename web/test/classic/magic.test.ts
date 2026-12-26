import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ClassicMagic } from '../../src/classic/magic.ts';
import { spellNamed } from '../../src/world/magic/names.ts';
import { tileKey, type Hit, type MapObject, type MapState, type MapUpdate, type Tile } from '../../src/world/map.ts';

const NAMES: Record<number, string> = { 1: 'firebolt', 2: 'meteor.101', 3: 'firebreath', 4: 'effect_explosion', 5: 'burnout', 6: 'negabolt.141', 7: 'negabolt.181', 8: 'asteroid.131', 9: 'meffect_blue', 20: 'kobold', 21: 'skeleton' };
const [ITEM2, LIVING, EFFECT] = [3, 5, 6];
const object = (layer: number, face: number, more: Partial<MapObject> = {}): MapObject => ({ layer, face, flags: 0, ...more });
const flying = (face: number, direction: number) => object(EFFECT, face, { animated: { speed: 1, direction: direction + 1, flags: 0, state: 0 } });
const tile = (objects: MapObject[], fog = false): Tile => ({
  height: 0, fog, light: [0], local: [0], occluder: { bits: 0, sides: 0, down: 0 }, objects: new Map(objects.map((each) => [each.layer, each])),
});
type Tiles = Record<string, Tile>;
const keyOf = (at: string) => tileKey(...at.split(',').map(Number) as [number, number]);

/** Tells one place after another. Tiles that are not named are empty. */
function start() {
  const magic = new ClassicMagic();
  let before = new Map<number, Tile>();
  const tell = (now: number, tiles: Tiles, hits: Partial<Hit>[] = [], reset = false) => {
    const next = new Map(Object.entries(tiles).map(([at, each]) => [keyOf(at), each]));
    for (let x = -3; x < 12; x += 1) for (let y = -3; y < 12; y += 1) if (!next.has(tileKey(x, y))) next.set(tileKey(x, y), tile([]));
    const changed = new Map([[0, new Set([...before.keys(), ...next.keys()])]]);
    before = next;
    const state = { levels: new Map([[0, next]]), player: { x: 9, y: 9, level: 0, subLayer: 0 } } as unknown as MapState;
    const update: MapUpdate = { state, reset, changed, hits: hits.map((hit) => ({ x: 0, y: 0, level: 0, kind: 'damage', value: 5, ...hit })) };
    magic.told(update, ({ face }) => spellNamed(NAMES[face] ?? ''), ({ face }) => NAMES[face] ?? '', now);
  };
  const lasting = (now: number) => [...magic.lasting(now)];
  const looks = (now: number) => magic.happened(now).map(({ look }) => look).sort();
  return { magic, tell, lasting, looks };
}
const whereOf = (at: unknown) => { const { x, y } = at as { x: number; y: number }; return [x, y]; };

test('a bolt that is told on one tile after the other is one that flies', () => {
  const { tell, lasting } = start();
  tell(0, { '0,0': tile([flying(1, 3)]) });
  const [first] = lasting(0);
  assert.deepEqual([first!.look, whereOf(first!.at)], ['fire-bolt', [-0.45, 0]], 'from the near side of its first tile');
  tell(125, { '1,0': tile([flying(1, 3)]) });
  tell(250, { '2,0': tile([flying(1, 3)]) });
  const now = lasting(250);
  assert.deepEqual([now.length, now[0]!.key], [1, first!.key]);
  const xs = [250, 300, 350, 400].map((at) => whereOf(lasting(at)[0]!.at)[0]!);
  assert.ok(xs.every((x, at) => at === 0 || x > xs[at - 1]!), `it moves on: ${xs}`);
  tell(375, {});
  assert.equal(lasting(376).length, 1, 'it comes to the end of its way');
  assert.equal(lasting(700).length, 0);
});

test('a bolt that stays on the tiles behind it is one that flies, with a trail', () => {
  const { tell, lasting, looks } = start();
  const bolt = () => tile([flying(1, 3)]);
  const [one, two, three] = [bolt(), bolt(), bolt()];
  tell(0, { '0,0': one });
  const { key } = lasting(0)[0]!;
  tell(125, { '0,0': one, '1,0': two });
  tell(250, { '0,0': one, '1,0': two, '2,0': three });
  assert.deepEqual(lasting(1000).map(({ look, at }) => [look, whereOf(at)]), [['fire-bolt', [2, 0]], ['fire-trail', [0, 0]], ['fire-trail', [1, 0]]]);
  assert.equal(lasting(1000)[0]!.key, key);
  const trail = lasting(1000)[2]!.key;
  tell(1000, { '1,0': bolt(), '2,0': three }, [{ x: 1 }]);
  assert.deepEqual(lasting(1500).map((each) => each.key), [key, trail], 'told anew it is still the same trail');
  assert.deepEqual(looks(1200), ['fire-hit'], 'who stands in the trail burns');
  tell(1500, {});
  assert.deepEqual(lasting(2000), []);
});

test('two bolts that pass each other stay the ones they are', () => {
  const { tell, lasting } = start();
  tell(0, { '0,0': tile([flying(1, 3)]), '3,0': tile([flying(1, 7)]) });
  const east = lasting(0).find(({ at }) => whereOf(at)[0]! < 1)!.key;
  tell(125, { '1,0': tile([flying(1, 3)]), '2,0': tile([flying(1, 7)]) });
  tell(250, { '2,0': tile([flying(1, 3)]), '1,0': tile([flying(1, 7)]) });
  tell(375, { '3,0': tile([flying(1, 3)]), '0,0': tile([flying(1, 7)]) });
  assert.deepEqual(whereOf(lasting(1000).find(({ key }) => key === east)!.at), [3, 0]);
});

test('a hit looks like the bolt that made it, once the bolt is there, and without blood', () => {
  const { tell, looks } = start();
  tell(0, { '0,0': tile([flying(1, 3)]), '1,0': tile([object(LIVING, 20)]) });
  tell(125, { '1,0': tile([object(LIVING, 20)]) }, [{ x: 1 }]);
  assert.deepEqual(looks(126), []);
  assert.deepEqual(looks(300), ['fire-hit']);
  assert.deepEqual(looks(301), [], 'only once');
});

test('a picture without an animation says in its name where it flies', () => {
  const { tell, lasting } = start();
  tell(0, { '1,0': tile([object(EFFECT, 8)]) });
  assert.deepEqual(whereOf(lasting(0)[0]!.at), [0.55, 0]);
});

test('a bolt that cannot go on turns round on its tile, and hits whoever it points at or did before', () => {
  const { tell, lasting, looks } = start();
  const there = { '1,1': tile([object(LIVING, 20)]) };
  tell(0, { ...there, '0,0': tile([object(EFFECT, 6)]) }, [{ x: 1, y: 1 }]);
  const { key } = lasting(0)[0]!;
  assert.deepEqual(looks(200), ['dark-hit']);
  tell(250, { ...there, '0,0': tile([object(EFFECT, 7)]) }, [{ x: 1, y: 1 }]);
  assert.deepEqual([lasting(250).map((each) => each.key), looks(450)], [[key], ['dark-hit']]);
  tell(500, { ...there, '0,0': tile([object(EFFECT, 7)]) }, [{ x: 1, y: 1 }]);
  assert.deepEqual(looks(700), ['blood', 'hit-sparks'], 'it has pointed away for a while, so that was somebody else');
});

test('a blow draws sparks and a little blood, but none from who has none', () => {
  const { tell, looks } = start();
  const there = { '1,0': tile([object(LIVING, 20)]), '2,0': tile([object(LIVING, 21)]) };
  tell(0, there);
  tell(100, there, [{ x: 1 }]);
  assert.deepEqual(looks(100), ['blood', 'hit-sparks']);
  tell(200, there, [{ x: 2 }]);
  assert.deepEqual(looks(200), ['hit-sparks']);
  tell(300, there, [{ x: 1, value: 0 }]);
  assert.deepEqual(looks(300), ['hit-sparks'], 'nothing got through');
  tell(400, there, [{ x: 1, kind: 'miss' }, { x: 1, kind: 'heal' }]);
  assert.deepEqual(looks(400), []);
});

test('whoever is killed falls, though they are gone with the same update', () => {
  const { tell, looks } = start();
  tell(0, { '1,0': tile([object(LIVING, 20)]) });
  tell(100, {}, [{ x: 1, kind: 'kill' }]);
  assert.deepEqual(looks(100), ['blood', 'fall', 'hit-sparks']);
});

test('a ball bursts where fire comes up, and not where it is only out of sight', () => {
  const { tell, looks } = start();
  tell(0, { '0,0': tile([object(EFFECT, 2)]) });
  tell(125, { '1,0': tile([object(EFFECT, 3)]) });
  assert.deepEqual(looks(300), ['blast']);
  tell(1000, { '5,5': tile([object(EFFECT, 2)]) });
  tell(1125, {});
  assert.deepEqual(looks(1300), []);
});

test('a ball that hits somebody bursts at them', () => {
  const { magic, tell } = start();
  tell(0, { '0,0': tile([object(EFFECT, 2)]), '1,0': tile([object(LIVING, 20)]) });
  tell(125, { '1,0': tile([object(LIVING, 20)]), '1,1': tile([object(EFFECT, 3)]) }, [{ x: 1 }]);
  assert.deepEqual(magic.happened(300).map(({ look, at }) => [look, whereOf(at)]), [['fire-hit', [1, 0]], ['blast', [1, 0]]]);
});

test('what lies on a tile stays one, though the server tells its next picture', () => {
  const { tell, lasting, looks } = start();
  tell(0, { '1,1': tile([object(EFFECT, 3)]), '2,2': tile([object(ITEM2, 5)]) });
  const keys = lasting(0).map(({ key }) => key);
  tell(125, { '1,1': tile([object(EFFECT, 3, { flags: 128 })]), '2,2': tile([object(ITEM2, 5)]) });
  assert.deepEqual([keys.length, lasting(125).map(({ key }) => key)], [2, keys]);
  assert.deepEqual(looks(125), []);
});

test('an explosion of two by two tiles happens once, in the middle of them', () => {
  const { magic, tell } = start();
  tell(0, {});
  tell(100, { '2,2': tile([object(EFFECT, 4, { part: 0x33 })]) });
  tell(200, { '2,2': tile([object(EFFECT, 4, { part: 0x33, flags: 128 })]) });
  assert.deepEqual(magic.happened(200).map(({ look, at }) => [look, whereOf(at)]), [['blast', [1.5, 1.5]]]);
});

test('conditions show with whoever has them, and those of the player also from their own list', () => {
  const { magic, tell, lasting } = start();
  const sick = object(LIVING, 20, { flags: 1 | 8, target: { id: 7, friend: false } });
  tell(0, { '1,1': tile([sick]), '2,1': tile([object(LIVING, 20, { flags: 4 })]) });
  magic.own = () => [{ key: 'poison:1', name: 'Poison' }, { key: 'effect:9', name: 'Slowness' }, { key: 'effect:10', name: 'Strength' }] as never;
  assert.deepEqual(lasting(0).map(({ look, at }) => [look, at]), [
    ['asleep', { who: '7' }], ['scared', { who: '7' }], ['poisoned', { who: 'self' }], ['slowed', { who: 'self' }],
  ], 'nobody without a number that says who they are');
});

test('nothing shows in the fog', () => {
  const { tell, lasting, looks } = start();
  const all = [object(EFFECT, 3), object(LIVING, 20, { flags: 1, target: { id: 7, friend: false } })];
  tell(0, { '1,1': tile(all) });
  assert.equal(lasting(0).length, 2);
  tell(125, { '1,1': tile(all, true) }, [{ x: 1, y: 1 }]);
  assert.deepEqual([lasting(125), looks(125)], [[], []]);
});

test('another place forgets everything, and what is already there does not happen again', () => {
  const { tell, lasting, looks } = start();
  tell(0, { '0,0': tile([flying(1, 3)]) }, [{}]);
  tell(10, { '1,1': tile([object(EFFECT, 4)]) }, [], true);
  assert.deepEqual([lasting(10), looks(10)], [[], []]);
});

test('what waited while the page was in the background is over', () => {
  const { tell, looks } = start();
  tell(0, { '1,0': tile([object(LIVING, 20)]) }, [{ x: 1 }]);
  assert.deepEqual(looks(5000), []);
});

test('who stands in a bolt that stays is hit for as long as it does', () => {
  const { tell, looks, lasting } = start();
  const [bolt, there] = [tile([flying(1, 3), object(LIVING, 20)]), tile([object(LIVING, 20)])];
  tell(0, { '0,0': bolt, '1,0': there });
  for (let now = 125; now <= 2000; now += 125) {
    tell(now, { '0,0': bolt, '1,0': there }, [{}, { x: 1 }]);
    const seen = looks(now + 120);
    if (now > 250) assert.deepEqual([seen, whereOf(lasting(now + 120)[0]!.at).map(Math.round)], [['fire-hit', 'fire-hit'], [1, 0]], `${now} ms`);
  }
  tell(2125, { '0,0': tile([flying(1, 3)]), '1,0': there }, [{ kind: 'kill' }]);
  assert.deepEqual(looks(2300), ['fall', 'fire-hit']);
});

test('a tile that is told anew while the bolt goes on has its trail, and no second bolt', () => {
  const { tell, lasting } = start();
  tell(0, { '0,0': tile([flying(1, 3)]) });
  const { key } = lasting(0)[0]!;
  tell(125, { '0,0': tile([flying(1, 3)]), '1,0': tile([flying(1, 3)]) });
  assert.deepEqual(lasting(1000).map((each) => [each.look, whereOf(each.at).map(Math.round)]), [['fire-bolt', [1, 0]], ['fire-trail', [0, 0]]]);
  assert.equal(lasting(1000)[0]!.key, key);
});

test('a glow that stays is seen again and again, also if it was there before, and one that is cast once', () => {
  const { tell, looks } = start();
  const there = { '1,1': tile([object(EFFECT, 9)]) };
  tell(0, there, [], true);
  assert.deepEqual(looks(0), ['glow-blue']);
  tell(500, { '1,1': tile([object(EFFECT, 9, { flags: 128 })]) });
  assert.deepEqual([looks(500), looks(1000), looks(1500), looks(2000)], [[], ['glow-blue'], [], ['glow-blue']]);
  tell(2500, {});
  assert.deepEqual(looks(3500), []);
});

test('two bolts in a row are two, whichever is found first', () => {
  for (const turned of [false, true]) {
    const { tell, lasting } = start();
    const at = (...xs: number[]) => Object.fromEntries((turned ? xs.reverse() : xs).map((x) => [`${x},0`, tile([flying(1, 3)])]));
    tell(0, at(5, 6));
    tell(125, at(6, 7));
    assert.deepEqual(lasting(1000).map(({ look }) => look), ['fire-bolt', 'fire-bolt'], `turned ${turned}`);
  }
});

test('a ball bursts also if the server was late to tell', () => {
  const { tell, looks } = start();
  tell(0, { '0,0': tile([object(EFFECT, 2)]) });
  tell(3000, { '1,0': tile([object(EFFECT, 3)]) });
  assert.deepEqual(looks(3000), ['blast']);
});

test('many glows that are told anew all stay', () => {
  const { tell, looks } = start();
  const all = () => Object.fromEntries(Array.from({ length: 144 }, (_, i) => [`${i % 12},${Math.floor(i / 12)}`, tile([object(EFFECT, 9)])]));
  tell(0, all());
  assert.equal(looks(0).length, 144);
  tell(500, all());
  assert.deepEqual([looks(500).length, looks(1000).length], [0, 144]);
});

test('nobody has to ask for what flies, and what a server can tell of has an end', () => {
  const { magic, tell, lasting } = start();
  for (let now = 0; now < 100_000; now += 200) tell(now, now % 400 ? {} : { '0,0': tile([flying(1, 3)]) });
  assert.ok(lasting(0).length <= 1, 'seen from the start none would be over, so all that are kept show');
  const all: Tiles = {};
  for (let x = 0; x < 60; x += 1) for (let y = 0; y < 60; y += 1) all[`${x},${y}`] = tile([flying(1, 3)]);
  tell(200_000, all);
  assert.ok([...magic.lasting(200_000)].length <= 200);
});
