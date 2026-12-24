import type { Color } from '../assets/colors.ts';
import { LayerKind, SUB_LAYERS, tileKey, type MapObject, type MapState, type Tile } from './map.ts';

/** Tiles shown on each side of the player's. */
export const RADIUS = 17;
export const SIDE = 2 * RADIUS + 1;
/** How bright remembered tiles are. */
const REMEMBERED = 0.55;
/** Walls and trees are lighter than their art, to stand out from the ground. */
const RAISED = 0.3;
const PLAIN: Color = { red: 70, green: 74, blue: 80, cover: 1 };
const DOOR: Color = { red: 214, green: 150, blue: 84, cover: 1 };
const EXIT: Color = { red: 255, green: 214, blue: 90, cover: 1 };

/** The colour of a tile from straight above; undefined if nothing is there to see. */
export function tileColor(tile: Tile, color: (object: MapObject) => Color | undefined): readonly number[] | undefined {
  const mixed = [0, 0, 0];
  let covered = false;
  const lay = ({ red, green, blue }: Color, cover: number) => {
    [red, green, blue].forEach((value, i) => (mixed[i]! += (value - mixed[i]!) * (covered ? cover : 1)));
    covered = true;
  };
  const objects = [...tile.objects].filter(([, { roof }]) => !roof).sort(([a], [b]) => a % SUB_LAYERS - b % SUB_LAYERS || a - b);
  for (const [layer, object] of objects) {
    const kind = layer % SUB_LAYERS;
    if (object.door || object.exit) continue;
    if (kind === LayerKind.FLOOR || kind === LayerKind.FLOOR_MASK) {
      const its = color(object) ?? PLAIN;
      lay(its, its === PLAIN && kind === LayerKind.FLOOR_MASK ? 0 : its.cover);
    } else if (kind === LayerKind.WALL) {
      const its = color(object) ?? PLAIN;
      const light = (value: number) => value + (255 - value) * RAISED;
      lay({ red: light(its.red), green: light(its.green), blue: light(its.blue), cover: 1 }, 1);
    }
  }
  if (objects.some(([, { door }]) => door)) lay(DOOR, 1);
  if (objects.some(([, { exit }]) => exit)) lay(EXIT, 1);
  return covered ? mixed : undefined;
}

/** The colours of tiles that were painted before, for as long as `color` gives the same ones. */
export type Painted = WeakMap<Tile, readonly number[] | null>;

/** The ground around the player from straight above, a pixel per tile, north up. What was never seen stays clear. */
export function paint({ levels, player }: MapState, color: (object: MapObject) => Color | undefined, painted: Painted = new WeakMap()): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(SIDE * SIDE * 4);
  const level = levels.get(player.level);
  for (let at = 0; at < SIDE * SIDE; at += 1) {
    const tile = level?.get(tileKey(player.x - RADIUS + (at % SIDE), player.y - RADIUS + Math.floor(at / SIDE)));
    if (!tile) continue;
    let mixed = painted.get(tile);
    if (mixed === undefined) painted.set(tile, (mixed = tileColor(tile, color) ?? null));
    if (!mixed) continue;
    const light = tile.fog ? REMEMBERED : 1;
    for (let part = 0; part < 3; part += 1) out[at * 4 + part] = mixed[part]! * light;
    out[at * 4 + 3] = 255;
  }
  return out;
}
