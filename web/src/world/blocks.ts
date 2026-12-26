import type { FaceInput } from '@seraphinastudios/tilewright-render';
import type { Corner } from './kinds.ts';

type Point = readonly [x: number, y: number];
const CORNERS: Readonly<Record<Corner, Point>> = { back: [0, 0], right: [1, 0], front: [1, 1], left: [0, 1] };
const AROUND: readonly Corner[] = ['back', 'right', 'front', 'left'];
/** Flat pieces of a round side. Two of them share a face of the top. */
const STEPS = 4;
/** Art pixels by which an upright side goes on below its foot, as the shapes of Tilewright do: the picture of the floor that it stands on reaches a little past the edge of its tile. */
const INTO = 1;

/** The form of a block seen from above: all of its tile, or without a corner, cut straight or round. */
export interface Form { readonly without?: Corner; readonly round?: boolean }
/** How high the blocks before it hide its two front sides, in art pixels. */
export interface Hidden { readonly south: number; readonly east: number }
/** A picture, or part of one. */
export type Art = Pick<FaceInput, 'texture' | 'frame'>;
/** Art for the upright sides: `along` in tiles and `up` in art pixels give a place in it, both from its lower left. */
export interface Sides {
  readonly south: Art;
  readonly east: Art;
  readonly tiles: number;
  readonly rise: number;
  /** How bright the art was made for each side. */
  readonly bright: { readonly south: number; readonly east: number };
  /** How much darker the foot is. */
  readonly soften: number;
}
/** Art for the top, the tile whose light it shows, and where a point of the tile is in it. */
export interface Top { readonly art: Art; readonly lightTile: Point; uv(x: number, y: number): Point }

/** Whether a block fills the corner of its tile. */
const has = ({ without }: Form, ...corners: readonly Corner[]) => without === undefined || !corners.includes(without);
/** Whether a block hides the south side of the one behind it, or the east side. */
export const hides = (form: Form, side: 'south' | 'east'): boolean => (side === 'south' ? has(form, 'back', 'right') : has(form, 'back', 'left'));

/** Which way the missing corner is from the middle of the tile. */
export const towards = (without: Corner): Point => [CORNERS[without][0] * 2 - 1, CORNERS[without][1] * 2 - 1];

/** The edge where a corner is missing, from one of the corners beside it to the other. */
function rim({ without, round }: Form): readonly Point[] {
  if (without === undefined) return [];
  const at = AROUND.indexOf(without);
  const [from, middle, to] = [3, 2, 1].map((step) => CORNERS[AROUND[(at + step) % 4]!]!) as [Point, Point, Point];
  const steps = round ? STEPS : 1;
  return Array.from({ length: steps + 1 }, (_, step) => {
    const [a, b] = [Math.cos((step / steps) * Math.PI / 2), Math.sin((step / steps) * Math.PI / 2)];
    // At the ends exactly the corners, so that pieces meet.
    const on = (i: 0 | 1) => (step === 0 ? from[i] : step === steps ? to[i] : middle[i] + (from[i] - middle[i]) * a + (to[i] - middle[i]) * b);
    return [on(0), on(1)] as const;
  });
}

/** The faces of a block at a tile of the map. Its foot is `base` art pixels above where the art of its sides starts. The side of a missing corner has the light of the tile `rimLight`, from its own. */
export function block(form: Form, height: number, base: number, hidden: Hidden, sides: Sides, top: Top, [x, y]: Point, rimLight = towards(form.without ?? 'front')): readonly FaceInput[] {
  const out: FaceInput[] = [];
  const round = rim(form);
  const lid = (corners: readonly [Point, Point, Point, Point]) => out.push({
    ...top.art, corners: corners.map(([px, py]) => [px, py, height]) as unknown as FaceInput['corners'], uvs: corners.map(([px, py]) => top.uv(px, py)) as unknown as FaceInput['uvs'],
    normal: [0, 0, 1], wallTop: true, lightTile: top.lightTile,
  });
  if (form.without === undefined) lid([CORNERS.back, CORNERS.right, CORNERS.front, CORNERS.left]);
  else {
    const middle = CORNERS[AROUND[(AROUND.indexOf(form.without) + 2) % 4]!];
    for (let at = 0; at + 1 < round.length; at += 2) lid([middle, round[at]!, round[at + 1]!, round[at + 2] ?? round[at + 1]!]);
  }
  const side = (from: Point, to: Point, along: number, low: number, way: 'south' | 'east', normals: readonly [Point, Point], lights: readonly [number, number], lightTile: Point) =>
    out.push(...upright(sides, height, base, { from, to, along, low, way, normals, lights, lightTile }));
  // The rim goes on from the art of the south side.
  let along = x;
  const missing = CORNERS[form.without ?? 'front'];
  const middle: Point = [1 - missing[0], 1 - missing[1]];
  /** Which way the rim faces at one of its points. */
  const facing = ([px, py]: Point): Point => (form.round ? [px - middle[0], py - middle[1]] : [(missing[0] - middle[0]) * Math.SQRT1_2, (missing[1] - middle[1]) * Math.SQRT1_2]);
  const brightness = ([nx, ny]: Point) => {
    const [east, south] = [Math.max(0, nx) ** 2, Math.max(0, ny) ** 2];
    return (sides.bright.south * south + sides.bright.east * east) / ((south + east) * sides.bright.south);
  };
  for (let at = round.length - 1; at > 0; at -= 1) {
    const [a, b] = [round[at]!, round[at - 1]!];
    const [from, to] = a[0] - a[1] < b[0] - b[1] ? [a, b] : [b, a];
    const normals = [facing(from), facing(to)] as const;
    // One light for all of it, from where the missing corner is: the tiles beside may be more of the wall.
    if (from[0] - from[1] < to[0] - to[1] - 1e-6 && outside(form, from, to)) side(from, to, along, 0, 'south', normals, [brightness(normals[0]), brightness(normals[1])], rimLight);
    along += Math.hypot(to[0] - from[0], to[1] - from[1]);
  }
  if (has(form, 'left', 'front')) side(CORNERS.left, CORNERS.front, x, hidden.south, 'south', [[0, 1], [0, 1]], [1, 1], [0, 1]);
  if (has(form, 'front', 'right')) side(CORNERS.front, CORNERS.right, -y - 1, hidden.east, 'east', [[1, 0], [1, 0]], [1, 1], [1, 0]);
  return out;
}

/** Whether a piece of the rim shows its front: the block is behind it. */
function outside({ without }: Form, from: Point, to: Point): boolean {
  const middle = CORNERS[AROUND[(AROUND.indexOf(without!) + 2) % 4]!];
  return middle[0] + middle[1] < (from[0] + to[0] + from[1] + to[1]) / 2 - 1e-6;
}

/** Part of an upright side, from the viewer's left. Its art starts `along` the map. */
export interface Upright {
  readonly from: Point;
  readonly to: Point;
  readonly along: number;
  readonly low: number;
  readonly way: 'south' | 'east';
  readonly normals: readonly [Point, Point];
  readonly lights: readonly [number, number];
  readonly lightTile: Point;
}

/** The faces of such a side, which is `height` high as a whole. The art starts anew where it ends. */
export function upright(sides: Sides, height: number, base: number, { from, to, along, low, way, normals, lights, lightTile }: Upright): readonly FaceInput[] {
  const out: FaceInput[] = [];
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const start = Math.min(((along % sides.tiles) + sides.tiles) % sides.tiles, sides.tiles - length);
  const dark = (at: 0 | 1, up: number) => lights[at] * (1 - sides.soften * (1 - up / height));
  const [left, right] = normals.map(([nx, ny]) => [nx, ny, 0] as const) as unknown as [readonly [number, number, 0], readonly [number, number, 0]];
  for (let foot = low; foot < height;) {
    const into = (base + foot) % sides.rise;
    const head = Math.min(height, foot + sides.rise - into);
    const [u0, u1, v0, v1] = [start / sides.tiles, (start + length) / sides.tiles, 1 - (into + head - foot) / sides.rise, 1 - into / sides.rise];
    const end = foot === 0 ? -INTO : foot;
    out.push({
      ...sides[way], corners: [[...from, head], [...to, head], [...to, end], [...from, end]], uvs: [[u0, v0], [u1, v0], [u1, v1], [u0, v1]],
      ...(left[0] === right[0] && left[1] === right[1] ? { normal: left } : { normals: [left, right, right, left] as const }),
      shade: [dark(0, head), dark(1, head), dark(1, foot), dark(0, foot)], lightTile,
    });
    foot = head;
  }
  return out;
}
