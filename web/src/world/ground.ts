import { LayerKind, SUB_LAYERS, type MapObject, type Tile } from './map.ts';

const FLOORS = Array.from({ length: SUB_LAYERS }, (_, sub) => sub * SUB_LAYERS + LayerKind.FLOOR);

/** Tiles are replaced and never changed, so each needs a look only once. */
const known = new WeakMap<Tile, readonly number[]>();

/** How high the floors of a tile are, the lowest sub-layer first. */
export function floorsOf(tile: Tile): readonly number[] {
  let floors = known.get(tile);
  if (!floors) known.set(tile, (floors = FLOORS.flatMap((layer) => tile.objects.get(layer) ?? []).map(({ height = 0 }) => height)));
  return floors;
}

/** The floor that things of a sub-layer stand on: the one of that sub-layer, or else the height 0, whatever other floors there are. */
export const floorOf = ({ objects }: Tile, subLayer: number): number => objects.get(subLayer * SUB_LAYERS + LayerKind.FLOOR)?.height ?? 0;

/** The ground that Tilewright knows of a tile, the floor of its first sub-layer that has one; undefined without any. */
export const baseOf = (tile: Tile): number | undefined => floorsOf(tile)[0];

/** How high one walks on a tile: on its highest floor. Where the source does not say, as on other levels than the player's, the floors tell. */
export const groundOf = (tile: Tile): number => Math.max(tile.height, ...floorsOf(tile));

/** How far the foot of a thing is above the floor right below it. Light counts from there: Tilewright's light knows storeys, but no hills or decks. */
export function aboveFloor(tile: Tile, { layer, height = 0 }: MapObject): number {
  const foot = height + (layer % SUB_LAYERS === LayerKind.FLOOR ? 0 : floorOf(tile, Math.floor(layer / SUB_LAYERS)));
  const below = floorsOf(tile).filter((floor) => floor <= foot);
  return foot - (below.length > 0 ? Math.max(...below) : baseOf(tile) ?? 0);
}
