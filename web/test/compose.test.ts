import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Area, Neighbour } from '../src/world/area.ts';
import { Composer, REACH, shownFrom } from '../src/world/compose.ts';
import { Cover } from '../src/world/cover.ts';
import { tileKey, type MapObject, type MapState, type MapUpdate, type Tile } from '../src/world/map.ts';
import type { Authored, Cell, MapPiece, RoomLight } from '../src/world/piece.ts';

const [FLOOR, ITEM, WALL] = [0, 2, 4];
/** Structure bits: known, and what is right above. */
const [ROOFED, OPEN_ABOVE, OPAQUE, NOTHING_THERE] = [1 << 15, (1 << 15) | (1 << 16), 0, 3];
const thing = (layer: number, face: number, more: Partial<MapObject> = {}, rest: Omit<Authored, 'object'> = {}): Authored => ({ object: { layer, face, flags: 0, ...more }, ...rest });
const cell = (things: Authored[], structure = OPEN_ABOVE, light = 0): Cell =>
  ({ things: new Map(things.map((each) => [each.object.layer, each])), structure, occluder: { bits: 0, sides: 0, down: 0 }, light, height: 0 });
const grass = thing(FLOOR, 1);

interface Sheet { x?: number; y?: number; level?: number; size?: number; sky?: number; slot?: number; seams?: number; cells: Cell[]; tiles?: (x: number, y: number) => number; lights?: RoomLight[]; name?: string }
const sheet = ({ x = 0, y = 0, level = 0, size = 10, sky = 1, slot = 0, seams = 2, cells, tiles = () => 0, lights = [], name = '' }: Sheet): Neighbour => {
  const piece: MapPiece = { width: size, height: size, cells, tiles: Uint16Array.from({ length: size * size }, (_, at) => tiles(at % size, Math.floor(at / size))), lights };
  return { id: 1, x, y, level, sky, seams: Array(10).fill(seams), slot, size: 0, digest: `${name}${x},${y},${level}`, piece };
};

const object = (layer: number, face: number, more: Partial<MapObject> = {}): MapObject => ({ layer, face, flags: 0, ...more });
const live = (objects: MapObject[], more: Partial<Tile> = {}): Tile =>
  ({ height: 0, fog: false, inSight: true, light: [0], local: [0], occluder: { bits: 0, sides: 0, down: 0 }, objects: new Map(objects.map((each) => [each.layer, each])), ...more });
const fogged = (objects: MapObject[]): Tile => {
  const { inSight: _, ...tile } = live(objects);
  return { ...tile, fog: true };
};

/** A composer over some maps, and a server that shows single tiles. */
function world(maps: Neighbour[], start: { x?: number; y?: number; level?: number } = {}) {
  let given = maps;
  const it = new Composer({ maps: () => given } as unknown as Area);
  let state = { generation: 1, width: 25, height: 25, position: [0, 0], player: { x: 5, y: 5, level: 0, subLayer: 0, ...start }, levels: new Map([[start.level ?? 0, new Map()]]) } as unknown as MapState;
  const update = (tiles: [number, number, Tile | undefined, number?][] = [], player: { x?: number; y?: number; level?: number } = {}, reset = false): MapUpdate => {
    const levels = new Map([...state.levels].map(([level, all]) => [level, new Map(all)]));
    const changed = new Map<number, Set<number>>();
    for (const [x, y, tile, level = 0] of tiles) {
      const all = levels.get(level) ?? new Map<number, Tile>();
      levels.set(level, all);
      if (tile) all.set(tileKey(x, y), tile);
      else all.delete(tileKey(x, y));
      changed.set(level, (changed.get(level) ?? new Set()).add(tileKey(x, y)));
    }
    state = { ...state, player: { ...state.player, ...player }, levels, generation: state.generation + (reset ? 1 : 0) };
    return it.update({ state, reset, changed, hits: [] });
  };
  const fill = () => { it.changed(); let last; for (let next = it.fill(); next; next = it.fill()) last = next; return last; };
  update();
  fill();
  const at = (x: number, y: number, level = 0) => it.state!.levels.get(level)?.get(tileKey(x, y));
  const faces = (x: number, y: number, level = 0) => Object.fromEntries([...(at(x, y, level)?.objects ?? [])].map(([layer, { face }]) => [layer, face]));
  return { it, update, fill, at, faces, give: (next: Neighbour[]) => { given = next; return fill(); } };
}

test('without pieces the map goes through as it is', () => {
  const { it, update, fill, give } = world([]);
  const step = { state: { ...it.state! }, reset: false, changed: new Map(), hits: [] };
  assert.equal(it.update(step), step);
  assert.equal(it.state, step.state);
  const last = update([[5, 5, live([object(FLOOR, 1)])]]);
  assert.equal(it.state, last.state);
  assert.equal(last.state.whole, undefined);
  assert.equal(fill(), undefined);
  assert.equal(give([{ ...sheet({ cells: [cell([grass])] }), piece: undefined }]), undefined, 'offered, not arrived');
  assert.equal(it.whole, false);
  assert.equal(it.stops(0, 5, 5), undefined);
});

test('all ground under the open sky shows, also where the server is silent', () => {
  const { it, faces, at } = world([sheet({ cells: [cell([grass, thing(ITEM, 9)])] })]);
  assert.equal(it.whole, true);
  assert.deepEqual(faces(0, 9), { [FLOOR]: 1, [ITEM]: 9 });
  assert.equal(at(0, 9)!.fog, true);
  assert.equal(at(10, 0), undefined);
});

test('rooms never entered stay dark, those explored are remembered', () => {
  const house = (x: number, y: number) => (x > 2 && y > 2 ? 1 : 0);
  const { update, faces } = world([sheet({ cells: [cell([grass]), cell([thing(FLOOR, 2), thing(ITEM, 8)], ROOFED)], tiles: house })]);
  assert.deepEqual(faces(6, 6), {});
  assert.deepEqual(faces(3, 6), { [FLOOR]: 2, [ITEM]: 8 }, 'the wall beside open ground');
  update([[6, 6, live([object(FLOOR, 2)])]]);
  update([[6, 6, fogged([object(FLOOR, 2)])]]);
  assert.deepEqual(faces(6, 6), { [FLOOR]: 2, [ITEM]: 8 });
  assert.deepEqual(faces(7, 6), {});
  update([[8, 8, fogged([object(FLOOR, 2)])]]);
  update([[8, 8, undefined]]);
  assert.deepEqual(faces(8, 8), {}, 'the server told of it, but never showed it');
});

test('in sight the server is right about ground and walls, not about what darkness hides', () => {
  const { update, faces } = world([sheet({ cells: [cell([grass, thing(WALL, 3), thing(ITEM, 9)])] })]);
  update([[5, 5, live([object(FLOOR, 7), object(5, 40)])], [6, 5, live([object(FLOOR, 1), object(ITEM, 11)])]]);
  assert.deepEqual(faces(5, 5), { [FLOOR]: 7, [ITEM]: 9, 5: 40 });
  assert.deepEqual(faces(6, 5), { [FLOOR]: 1, [ITEM]: 11 });
});

test('a door opened and out of sight stays open; creatures and items do not stay', () => {
  const { update, faces } = world([sheet({ cells: [cell([grass, thing(WALL, 3, { door: true }), thing(ITEM, 9)])] })]);
  update([[5, 5, live([object(FLOOR, 1), object(5, 40), object(ITEM, 11)])]]);
  update([[5, 5, fogged([object(FLOOR, 1)])]]);
  assert.deepEqual(faces(5, 5), { [FLOOR]: 1, [ITEM]: 9 });
  update([], { x: 20 });
  update([[5, 5, undefined]]);
  assert.deepEqual(faces(5, 5), { [FLOOR]: 1, [ITEM]: 9 }, 'the map itself has forgotten it');
  update([[5, 5, live([object(FLOOR, 1), object(WALL, 3, { door: true })])]]);
  update([[5, 5, undefined]]);
  assert.deepEqual(faces(5, 5), { [FLOOR]: 1, [WALL]: 3, [ITEM]: 9 }, 'seen shut again');
});

test('what the camera cuts away is forgotten', () => {
  const { update, faces } = world([sheet({ cells: [cell([grass, thing(WALL, 3)])] })]);
  update([[5, 5, live([object(FLOOR, 1)])]]);
  update([[5, 5, undefined]]);
  assert.deepEqual(faces(5, 5), { [FLOOR]: 1, [WALL]: 3 });
});

test('what the server says of a tile out of sight counts, what it leaves out does not', () => {
  const { update, faces } = world([sheet({ cells: [cell([grass, thing(WALL, 3)])] })]);
  update([[5, 5, fogged([object(WALL, 12)])], [6, 6, fogged([])]]);
  assert.deepEqual(faces(5, 5), { [FLOOR]: 1, [WALL]: 12 });
  assert.deepEqual(faces(6, 6), { [FLOOR]: 1, [WALL]: 3 });
});

test('an exit stays even if the server withholds it', () => {
  const { update, faces } = world([sheet({ cells: [cell([grass, thing(WALL, 3, {}, { exit: true })])] })]);
  update([[5, 5, live([object(FLOOR, 1)])]]);
  assert.deepEqual(faces(5, 5), { [FLOOR]: 1, [WALL]: 3 });
});

test('what hangs on a wall shows from its own sides', () => {
  assert.equal(shownFrom(3, -1, -1), true);
  assert.equal(shownFrom(3, 1, 1), false);
  assert.equal(shownFrom(1, 1, -1), true);
  assert.equal(shownFrom(7, -1, 1), true);
  assert.equal(shownFrom(7, 1, -1), false);
  const { update, faces } = world([sheet({ cells: [cell([grass, thing(ITEM, 9, {}, { side: 3 })])] })]);
  assert.deepEqual(faces(4, 4), { [FLOOR]: 1, [ITEM]: 9 });
  assert.deepEqual(faces(6, 6), { [FLOOR]: 1 });
  const { changed } = update([], { x: 7, y: 7 });
  assert.deepEqual(faces(6, 6), { [FLOOR]: 1, [ITEM]: 9 });
  assert.ok(changed.get(0)!.has(tileKey(6, 6)));
});

test('a larger object has one picture', () => {
  // Two tiles side by side, the picture on the first.
  const [head, rest] = [cell([grass, thing(ITEM, 9, { part: 0x20 })]), cell([grass, thing(ITEM, 0, { part: 0x21 })])];
  const { update, faces } = world([sheet({ cells: [cell([grass]), head, rest], tiles: (x, y) => (y === 5 ? (x === 3 ? 1 : x === 4 ? 2 : 0) : 0) })]);
  update([[4, 5, live([object(FLOOR, 1), object(ITEM, 9, { part: 0x21 })])]]);
  assert.deepEqual(faces(3, 5), { [FLOOR]: 1, [ITEM]: 9 });
  assert.deepEqual(faces(4, 5), { [FLOOR]: 1, [ITEM]: 0 });
  update([[4, 5, live([object(FLOOR, 1), object(ITEM, 10, { part: 0x21 })])]]);
  assert.deepEqual(faces(4, 5), { [FLOOR]: 1, [ITEM]: 10 }, 'another one');
});

test('what looks the same stays the same object, so that nothing is drawn again', () => {
  const { update, at } = world([sheet({ cells: [cell([grass])] })]);
  const before = at(5, 5)!.objects.get(FLOOR);
  update([[5, 5, live([object(FLOOR, 1)])]]);
  assert.equal(at(5, 5)!.objects.get(FLOOR), before);
  const { changed } = update();
  assert.equal(changed.size, 0);
});

test('roofs and the sky come from the maps on top of each other', () => {
  const upper = (more: Partial<Sheet>) => sheet({ level: 1, cells: [cell([], OPEN_ABOVE | NOTHING_THERE), cell([thing(FLOOR, 5)], OPEN_ABOVE | OPAQUE)], tiles: (x) => (x < 5 ? 0 : 1), ...more });
  const ground = sheet({ cells: [cell([grass])] });
  const { it, give, faces } = world([ground, upper({})]);
  assert.deepEqual([it.stops(0, 2, 2), it.stops(0, 7, 2), it.stops(1, 7, 2), it.stops(0, 12, 2)], [0, 255, 0, undefined]);
  assert.deepEqual([faces(2, 2), faces(5, 2), faces(8, 2)], [{ [FLOOR]: 1 }, { [FLOOR]: 1 }, {}]);
  const cover = new Cover(it);
  assert.equal(cover.over(0, tileKey(8, 2)), true);
  assert.equal(cover.over(0, tileKey(2, 2)), false);
  const version = it.version;
  give([ground, upper({ seams: 1, name: 'shut' })]);
  assert.notEqual(it.version, version);
  assert.equal(it.stops(0, 2, 2), 255, 'light does not cross');
  give([ground, upper({ slot: 3, name: 'other sky' })]);
  assert.equal(it.stops(0, 2, 2), 255);
  give([ground]);
  assert.equal(it.stops(0, 7, 2), 0);
  give([sheet({ sky: 2, cells: [cell([grass])], name: 'under a map not known' })]);
  assert.equal(it.stops(0, 7, 2), 255);
});

test('a cave below does not show from above, nor do its explored parts through the ground', () => {
  const cave = sheet({ level: -1, sky: 0, cells: [cell([thing(FLOOR, 6)], ROOFED)] });
  const { update, faces } = world([sheet({ cells: [cell([grass])] }), cave], { level: -1 });
  assert.deepEqual(faces(5, 5, -1), {});
  update([[5, 5, live([object(FLOOR, 6)]), -1]]);
  assert.deepEqual(faces(5, 5, -1), { [FLOOR]: 6 });
  update([[5, 5, undefined, -1], [5, 5, live([object(FLOOR, 1)]), 0]], { level: 0 });
  assert.deepEqual(faces(5, 5, -1), {});
});

test('the lights of a room come with its tiles', () => {
  const emitter = { radius: 4, flicker: false, color: [255, 200, 100] as const };
  const { at } = world([sheet({ cells: [cell([grass])], lights: [{ x: 3, y: 4, emitter }] })]);
  assert.deepEqual(at(3, 4)!.lights, [emitter]);
  assert.equal(at(4, 4)!.lights, undefined);
});

test('only what is near is put together, and it follows the player', () => {
  const { it, update, at } = world([sheet({ size: 255, cells: [cell([grass])] })]);
  assert.ok(at(5 + REACH, 5));
  assert.equal(at(6 + REACH, 5), undefined);
  const { changed } = update([], { x: 6 });
  assert.ok(at(6 + REACH, 5));
  assert.ok(changed.get(0)!.has(tileKey(6 + REACH, 5)));
  it.view(480, 240);
  it.fill();
  assert.equal(at(6 + REACH, 5), undefined);
  assert.ok(at(30, 5));
  it.view(8000, 4000);
  it.fill();
  assert.ok(at(6 + REACH, 5));
  update([], { x: 200 });
  assert.ok(at(200, 5));
  assert.equal(at(6, 5), undefined);
});

test('many pieces are taken up a few at a time, the nearest first', () => {
  const maps = Array.from({ length: 20 }, (_, i) => sheet({ x: i * 3, size: 3, cells: [cell([grass])] }));
  const it = new Composer({ maps: () => maps } as unknown as Area);
  const state = { generation: 1, width: 25, height: 25, player: { x: 1, y: 1, level: 0 }, levels: new Map([[0, new Map()]]) } as unknown as MapState;
  it.update({ state, reset: true, changed: new Map(), hits: [] });
  const counts: number[] = [];
  while (it.fill()) counts.push(it.state!.levels.get(0)!.size);
  assert.equal(counts[0], 8 * 9);
  assert.equal(counts.length, 3);
  assert.equal(it.fill(), undefined);
});

test('elsewhere everything starts afresh, and if the server offers no more it is the map alone', () => {
  const { it, update, fill, at, give } = world([sheet({ cells: [cell([grass])] })]);
  give([]);
  assert.ok(at(2, 2), 'what is there stays');
  update([[2, 2, undefined]], {}, true);
  assert.equal(it.whole, false);
  assert.equal(at(2, 2), undefined);
  assert.equal(fill(), undefined);
  assert.equal(it.state!.whole, undefined);
});
