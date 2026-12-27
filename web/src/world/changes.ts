import { STOREY, TILE_HEIGHT, TILE_WIDTH } from './grid.ts';
import { LayerKind, SUB_LAYERS, tileKey, tileX, tileY, type Level, type MapObject, type MapState, type MapUpdate, type Occluder, type Tile } from './map.ts';

/** What an update means for heights, fog and light: nothing, something whose light may come a frame later, or something before the player's eyes. */
export type Change = 'none' | 'late' | 'now';

/** How many tiles beyond the edge of the screen count to it: things there are tall, and throw light and shadows. */
const RIM = 4;
/** How many tiles down the screen one level is further up. */
const RISE = (2 * STOREY) / TILE_HEIGHT;

/** Whether a tile, from the player's so far away, may show on a screen of so many art pixels. */
const isOn = ([width, height]: Size, level: number, dx: number, dy: number): boolean =>
  Math.abs(dx - dy) <= width / TILE_WIDTH + RIM && Math.abs(dx + dy - level * RISE) <= height / TILE_HEIGHT + RIM;

/** The player's character before and now. */
type Own = readonly (MapObject | undefined)[];
/** Width and height. */
export type Size = readonly [number, number];

const isLiving = ({ layer }: MapObject): boolean => layer % SUB_LAYERS === LayerKind.LIVING;
const isTall = ({ layer }: MapObject): boolean => layer % SUB_LAYERS > LayerKind.FLOOR_MASK;
/** The same thing, or another that says the same: some come anew with each update. */
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const things = (tile: Tile, which: (object: MapObject) => boolean): MapObject[] => [...tile.objects.values()].filter(which).sort((a, b) => a.layer - b.layer);

/** Whether two stop the same. The server works the closed faces out anew for each view, and nothing goes by them. */
export const sameOccluder = (a: Occluder, b: Occluder): boolean => a === b || ((a.bits & 15) === (b.bits & 15) && a.sides === b.sides && a.down === b.down);

/** The lamps that people carry on a tile, but for the player's own, which goes with them. */
const carried = (tile: Tile, own: Own): unknown[] =>
  things(tile, (object) => isLiving(object) && object.emitter !== undefined && !own.includes(object)).map(({ layer, emitter }) => [layer, emitter]);

/** Whether what stops light or shines on a tile is the same. Above the player, floors and roofs stop it too. */
function sameSources(a: Tile, b: Tile, own: Own, isAbove: boolean): boolean {
  const counts = (object: MapObject) => !isLiving(object)
    && (isAbove || object.layer % SUB_LAYERS === LayerKind.WALL || object.door === true || object.roof === true || object.emitter !== undefined);
  return sameOccluder(a.occluder, b.occluder) && same(a.lights, b.lights) && same(things(a, counts), things(b, counts)) && same(carried(a, own), carried(b, own));
}

/** Whether a tile is the same but for who stands there. */
function sameLand(a: Tile, b: Tile, own: Own): boolean {
  if (a.height !== b.height || a.light[0] !== b.light[0] || a.local[0] !== b.local[0] || (a.objects.size === 0) !== (b.objects.size === 0)) return false;
  if (!sameOccluder(a.occluder, b.occluder) || !same(a.lights, b.lights)) return false;
  for (const [layer, object] of a.objects) if (!isLiving(object) && !same(object, b.objects.get(layer))) return false;
  for (const [layer, object] of b.objects) if (!isLiving(object) && !a.objects.has(layer)) return false;
  // Those on several tiles make all of these known.
  if ([a, b].some((tile) => things(tile, (object) => isLiving(object) && object.part !== undefined && !own.includes(object)).length > 0)) return false;
  return same(carried(a, own), carried(b, own));
}

/** Whether a tile is at the edge of what is known. There whoever stands on it keeps the ground beside from fading. */
function atEdge(tiles: Level, key: number): boolean {
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
    if (!tiles.get(tileKey(tileX(key) + dx, tileY(key) + dy))?.objects.size) return true;
  }
  return false;
}

/** Looks through the changed tiles of an update that has the same levels as before. */
export function changeOf({ state, changed }: MapUpdate, before: MapState, own: Own, screen: Size): Change {
  const { player } = state;
  let change: Change = 'none';
  for (const [level, keys] of changed) {
    const [old, tiles] = [before.levels.get(level), state.levels.get(level)];
    if (!old || !tiles) return 'now';
    for (const key of keys) {
      const [a, b] = [old.get(key), tiles.get(key)];
      if (a === b) continue;
      // What comes there without its light would be too dark or too bright at first.
      if (!(a && b && sameSources(a, b, own, level > player.level)) && isOn(screen, level - player.level, tileX(key) - player.x, tileY(key) - player.y)) return 'now';
      if (change === 'late') continue;
      const isTallAt = (tile: Tile) => things(tile, isTall).length > 0;
      if (!a || !b || !sameLand(a, b, own) || (level === player.level && isTallAt(a) !== isTallAt(b) && atEdge(tiles, key))) change = 'late';
    }
  }
  return change;
}
