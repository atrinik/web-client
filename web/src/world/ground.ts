import { LayerKind, SUB_LAYERS, type MapObject, type Tile } from './map.ts';

const FLOORS = Array.from({ length: SUB_LAYERS }, (_, sub) => sub * SUB_LAYERS + LayerKind.FLOOR);

/** Tiles are replaced and never changed, so each needs a look only once. */
const known = new WeakMap<Tile, readonly (number | undefined)[]>();

/** How high the floor of each sub-layer of a tile is, undefined where it has none. */
export function floorsOf(tile: Tile): readonly (number | undefined)[] {
  let floors = known.get(tile);
  if (!floors) known.set(tile, (floors = FLOORS.map((layer) => {
    const floor = tile.objects.get(layer);
    return floor && (floor.height ?? 0);
  })));
  return floors;
}

const heightsOf = (tile: Tile): number[] => floorsOf(tile).filter((floor) => floor !== undefined);

/** The floor that things of a sub-layer stand on: the one of that sub-layer, or else the height 0, whatever other floors there are. */
export const floorOf = (tile: Tile, subLayer: number): number => floorsOf(tile)[subLayer] ?? 0;

/** Whether a tile has any floor. */
export const hasFloor = (tile: Tile): boolean => heightsOf(tile).length > 0;

/** Where something stands: on which surface of its level, which is the floor of the sub-layer with that number, and how far above it. */
export interface Footing { readonly surface: number; readonly lift: number }

/**
 * What something of a sub-layer stands on. Without a floor of its own that is the highest one that is not above its foot,
 * so that a pillar in the water stays below the deck, and what lies on the deck is on it.
 */
export function footingOf(tile: Tile, subLayer: number, height = 0): Footing {
  const floors = floorsOf(tile);
  if (floors[subLayer] !== undefined) return { surface: subLayer, lift: height };
  const surface = highest(floors, height);
  return { surface, lift: height - (floors[surface] ?? 0) };
}

/** Art pixels by which such an end may begin below the floor that it belongs to. */
const UNEVEN = 8;
/** What the upper end of a wall stands on: the highest floor at about its foot or below, whichever its sub-layer is. */
export function footingOfEnd(tile: Tile, foot: number): Footing {
  const floors = floorsOf(tile);
  const surface = highest(floors, foot + UNEVEN);
  return { surface, lift: foot - (floors[surface] ?? 0) };
}

/** The highest floor up to a height, the upper one of two as high; the first sub-layer if there is none. */
function highest(floors: readonly (number | undefined)[], upTo = Infinity): number {
  let found: number | undefined;
  floors.forEach((floor, at) => {
    if (floor !== undefined && floor <= upTo && !(found !== undefined && floors[found]! > floor)) found = at;
  });
  return found ?? 0;
}

/** Where people stand on a tile if nobody says on which floor: on the highest. */
export function topOf(tile: Tile): Footing {
  const floors = floorsOf(tile);
  const surface = highest(floors);
  return { surface, lift: groundOf(tile) - (floors[surface] ?? 0) };
}

/** Whether another floor of the tile is under a surface. */
export const isDeck = (tile: Tile, surface: number): boolean => floorsOf(tile).some((floor, at) => at < surface && floor !== undefined);

/** Floors side by side that differ by no more art pixels are joined, and the lower one rises to the higher; anything more is a step. */
export const SLOPE = 8;

/** How Tilewright bends the ground. `frontOf` has to say the same. */
export const STRETCH = { rule: 'max', cliffThreshold: SLOPE, linkedCorners: true } as const;

/** The four tiles around the front corner of one, in a ring. */
const RING = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;

/**
 * How high the ground of a surface is drawn at the front corner of a tile, on which things and people stand: as high as the
 * highest of the tiles around the corner that are joined with it, also by way of one another; 0 where the tile has no ground.
 */
export function frontOf(floor: (x: number, y: number) => number | undefined, x: number, y: number): number {
  const ring = RING.map(([dx, dy]) => floor(x + dx, y + dy));
  let front = ring[0];
  if (front === undefined) return 0;
  for (const way of [[1, 2, 3], [3, 2, 1]]) {
    let last = ring[0]!;
    for (const at of way) {
      const next = ring[at];
      if (next === undefined || Math.abs(next - last) > SLOPE) break;
      front = Math.max(front, last = next);
    }
  }
  return front;
}

/** How high one walks on a tile: on its highest floor. Where the source does not say, as on other levels than the player's, the floors tell. */
export const groundOf = (tile: Tile): number => Math.max(tile.height, ...heightsOf(tile));

/** How far the foot of a thing is above the floor right below it. Light counts from there: Tilewright's light knows storeys, but no hills or decks. */
export function aboveFloor(tile: Tile, { layer, height = 0 }: MapObject): number {
  const foot = height + (layer % SUB_LAYERS === LayerKind.FLOOR ? 0 : floorOf(tile, Math.floor(layer / SUB_LAYERS)));
  const floors = heightsOf(tile);
  const below = floors.filter((floor) => floor <= foot);
  return foot - (below.length > 0 ? Math.max(...below) : floors[0] ?? 0);
}
