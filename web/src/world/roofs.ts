import type { FaceInput, TextureHandle } from '@seraphinastudios/tilewright-render';
import type { Pixels } from '../assets/art.ts';
import { ACROSS, DOWN, MARGIN, PERIOD, roofing, strip, type Roofing } from '../assets/roofing.ts';
import { TILE_HEIGHT } from './grid.ts';
import { LayerKind, type MapObject } from '../classic/world/map.ts';

type Three = readonly [number, number, number];

interface Kind {
  readonly cover: Roofing;
  /** What its edges and the caps on its hips are made of. */
  readonly edge: Three;
  readonly cap?: Three;
  /** Art pixels of the lower edge and of the surface behind it above the walls; the same for a level roof. */
  readonly low: number;
  readonly high: number;
  /** Whether its piece 4 is the outer corner of the strips behind the roof, and not a valley. */
  readonly corner?: boolean;
}

/** The roofs the maps know, by the names of their pieces. */
const KINDS: Readonly<Record<string, Kind>> = {
  roof_brick: { cover: { kind: 'tiles', color: [142, 40, 30] }, edge: [140, 134, 124], cap: [134, 40, 30], low: 3, high: 24 },
  roof_brick_brown: { cover: { kind: 'tiles', color: [98, 55, 34] }, edge: [120, 112, 100], cap: [92, 51, 32], low: 3, high: 24 },
  roof_brick_gray: { cover: { kind: 'tiles', color: [74, 76, 80] }, edge: [124, 124, 124], cap: [72, 74, 78], low: 3, high: 24 },
  roof_thatch: { cover: { kind: 'thatch', color: [128, 108, 52] }, edge: [104, 84, 38], cap: [114, 94, 44], low: 5, high: 10, corner: true },
  roof_wood: { cover: { kind: 'boards', color: [104, 77, 46] }, edge: [78, 57, 34], cap: [92, 67, 40], low: 3, high: 32 },
  roof_sandstone: { cover: { kind: 'slabs', color: [178, 148, 122] }, edge: [160, 130, 106], low: 8, high: 8, corner: true },
};

/**
 * Which way the pieces fall: south, east, both around a hip, or both into a valley. A hip can end above the edge of another
 * part of the roof. Strips cover the walls behind the roof, and other things, such as chimneys, stand in it as pictures.
 */
export type Fall = 'south' | 'east' | 'hip' | 'valley' | 'south end' | 'east end' | 'west strip' | 'north strip' | 'corner strip' | 'picture';
const FALLS: Readonly<Record<string, Fall>> = { 1: 'south', 2: 'east end', 3: 'west strip', 4: 'valley', 5: 'north strip', 6: 'south end', 7: 'east', 8: 'hip' };

export interface Roof { readonly kind: string; readonly fall: Fall }

/** The piece of roof that a face shows, or nothing for all others, which stay pictures. */
export function roofOf(face: string): Roof | undefined {
  const match = /^(roof_[a-z_]+)\.1([1-8])1$/.exec(face);
  if (!match || !Object.hasOwn(KINDS, match[1]!)) return undefined;
  const kind = match[1]!;
  return { kind, fall: match[2] === '4' && KINDS[kind]!.corner ? 'corner strip' : FALLS[match[2]!]! };
}

/** Whether an object is nothing but a roof. */
export const isRoof = (object: MapObject): boolean => object.roof === true && object.layer % 7 === LayerKind.WALL && object.flags === 0
  && !(object.animated || object.part !== undefined || object.name || object.align || object.alpha !== undefined || object.rotate || object.zoom
    || object.target || object.glow || object.double || object.door || object.exit || object.emitter);

/** The piece of the same roof this many tiles away, if there is one. */
export type Near = (dx: number, dy: number) => Fall | undefined;
/** How many art pixels higher the foot of that piece is, where the ground below is uneven. */
export type Above = (dx: number, dy: number) => number;

/** Tiles a roof reaches past the walls at its lower edges, and over them behind it. */
const OVER = 0.15;
const BEHIND = 0.32;
/** Half the width of the caps on a hip, in tiles. */
const CAP = 0.055;
/** Art pixels a slope seems to rise for each tile. */
const STEEP = 24;
/** Art pixels as high as a tile is wide. */
const UPWARD = 29;
/** The renderer shades upright sides; these stay as bright as the walls below. */
const UPRIGHT = { south: 1.3, east: 1.75 } as const;

const isStrip = (fall: Fall | undefined) => fall === 'west strip' || fall === 'north strip' || fall === 'corner strip';

type Point = readonly [x: number, y: number, up: number];
type Way = 'south' | 'east';

/**
 * Whether the corners of a piece are up, from the back one with the sun: towards lower x and y, higher x, both, higher y.
 * A lower edge is up where the roof goes on, for the maps lay all of a roof at one height: only its outermost row slopes.
 */
function corners(near: Near): readonly [boolean, boolean, boolean, boolean] {
  const at = (dx: number, dy: number) => {
    const fall = near(dx, dy);
    return isStrip(fall) ? undefined : fall;
  };
  const [own, south, east, both] = [at(0, 0)!, at(0, 1), at(1, 0), at(1, 1) !== undefined];
  const [falls, turns] = [own !== 'south', own !== 'east'];
  // The front corner is up if the pieces to the south and east have it up as well.
  const southUp = south === undefined ? !turns : (south !== 'east' && south !== 'hip' && south !== 'east end') || both;
  const eastUp = east === undefined ? !falls : (east !== 'south' && east !== 'hip' && east !== 'south end') || both;
  const ends = own === 'south end' || own === 'east end';
  return [
    true,
    own === 'south' || own === 'valley' || own === 'south end' || east !== undefined,
    ends || (southUp && eastUp && (own !== 'valley' || both)),
    own === 'east' || own === 'valley' || own === 'east end' || south !== undefined,
  ];
}

/** Raises each corner that pieces share to the highest of them, so that they meet although the ground below is uneven. */
function even(faces: readonly FaceInput[], above: Above): readonly FaceInput[] {
  const [back, right, left, front] = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) =>
    Math.max(0, above(x! - 1, y! - 1), above(x!, y! - 1), above(x! - 1, y!), above(x!, y!))) as [number, number, number, number];
  if (back + right + left + front === 0) return faces;
  const raise = ([x, y, up]: Point): Point => {
    const [u, v] = [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))];
    return [x, y, up === 0 ? 0 : up + (back * (1 - u) + right * u) * (1 - v) + (left * (1 - u) + front * u) * v];
  };
  return faces.map((face) => ({ ...face, corners: face.corners.map(raise) as unknown as FaceInput['corners'] }));
}

/** Makes roofs out of their pieces, and what covers them when it is first seen. */
export class Roofer {
  readonly #upload: (name: string, make: () => Pixels) => TextureHandle;

  constructor(upload: (name: string, make: () => Pixels) => TextureHandle) {
    this.#upload = upload;
  }

  /**
   * The faces of a piece at a tile of the map. The surface lies where the maps have it, with only the outermost row sloped,
   * but its art lies on it as on a slope that rises all the way: seen from this side, that looks the same.
   */
  faces(roof: Roof, x: number, y: number, beside: Near, above: Above = () => 0): readonly FaceInput[] {
    const near: Near = (dx, dy) => (dx === 0 && dy === 0 ? roof.fall : beside(dx, dy));
    const kind = KINDS[roof.kind]!;
    const level = kind.low === kind.high;
    const cover = this.#upload(`roof ${roof.kind}`, () => roofing(kind.cover, 11));
    const edge = this.#upload(`roof edge ${roof.kind}`, () => strip(kind.edge, 12, false));
    const out: FaceInput[] = [];
    const slope = (way: Way, points: readonly [Point, Point, Point, Point]) => {
      const laid = points.map(([px, py, up]): [number, number] => {
        const [along, down] = way === 'south' ? [x + px, y + py] : [y + py, x + px];
        if (level) return [x + px, y + py];
        const rise = (up - TILE_HEIGHT * down) / (TILE_HEIGHT + STEEP);
        const across = along - down - rise;
        return [way === 'south' ? across : -across, -rise];
      });
      const start = [0, 1].map((i) => Math.floor(Math.min(...laid.map((each) => each[i]!)) / PERIOD + 1e-6) * PERIOD);
      out.push({
        texture: cover, corners: points as FaceInput['corners'],
        uvs: laid.map((each) => each.map((value, i) => Math.max(0, Math.min(1, (value - start[i]!) / (PERIOD + MARGIN))))) as unknown as FaceInput['uvs'],
        normal: level ? [0, 0, 1] : way === 'south' ? [0, STEEP / UPWARD, 1] : [STEEP / UPWARD, 0, 1],
      });
    };
    /** The upright side below an edge, from the viewer's left. */
    const side = (way: Way, from: Point, to: Point) => {
      const low = Math.max(from[2], to[2]) <= kind.low;
      const light = UPRIGHT[way] * (low ? 1 : 0.55);
      out.push({
        texture: low ? edge : cover, corners: [from, to, [to[0], to[1], 0], [from[0], from[1], 0]], uvs: low ? [[0, 0], [1, 0], [1, 1], [0, 1]] : [[0, 0], [0.12, 0], [0.12, 0.12], [0, 0.12]],
        normal: way === 'south' ? [0, 1, 0] : [1, 0, 0], shade: [light, light, light, light],
      });
    };
    if (isStrip(roof.fall)) this.#strip(roof.fall, kind, near, slope, side);
    else this.#piece(roof, kind, near, slope, side, out);
    return even(out, above);
  }

  #piece(
    { kind: name, fall }: Roof, kind: Kind, near: Near, slope: (way: Way, points: readonly [Point, Point, Point, Point]) => void,
    side: (way: Way, from: Point, to: Point) => void, out: FaceInput[],
  ): void {
    const goesOn = (dx: number, dy: number) => near(dx, dy) !== undefined && !isStrip(near(dx, dy));
    const up = corners(near);
    const [south, east] = [!goesOn(0, 1), !goesOn(1, 0)];
    // Lower edges reach out over the wall. Around an inner corner two of them meet.
    const point = (at: 0 | 1 | 2 | 3, px: number, py: number): Point => {
      if (up[at]) return [px, py, kind.high];
      const inner = !south && !east;
      const outX = inner || (at === 1 && east) || (at === 2 && east) || (at === 3 && goesOn(-1, 1));
      const outY = inner || (at === 3 && south) || (at === 2 && south) || (at === 1 && goesOn(1, -1));
      return [px + (outX ? OVER : 0), py + (outY ? OVER : 0), kind.low];
    };
    const [back, right, front, left] = [point(0, 0, 0), point(1, 1, 0), point(2, 1, 1), point(3, 0, 1)];
    if (fall === 'south' || fall === 'east') slope(fall, [back, right, front, left]);
    else {
      const [first, second] = fall === 'valley' ? ['east', 'south'] as const : ['south', 'east'] as const;
      slope(first, [back, front, left, left]);
      slope(second, [back, right, front, front]);
    }
    if (fall !== 'south' && fall !== 'east' && fall !== 'valley' && kind.cap) this.#cap(name, kind.cap, near, back, front, up[2], out);
    if (south) side('south', left, front);
    if (east) side('east', front, right);
  }

  /**
   * The caps along a hip. The tiles beside a hip are drawn after its own, but before the next one along it, so each
   * draws from the middle of the last to its own middle, and the lowest goes on to the edge.
   */
  #cap(name: string, color: Three, near: Near, back: Point, front: Point, goesOn: boolean, out: FaceInput[]): void {
    const texture = this.#upload(`roof cap ${name}`, () => strip(color, 13, true));
    const middle: Point = [(back[0] + front[0]) / 2, (back[1] + front[1]) / 2, (back[2] + front[2]) / 2];
    const band = (from: Point, to: Point, long: number) => out.push({
      texture, corners: [[from[0] - CAP, from[1] + CAP, from[2]], [to[0] - CAP, to[1] + CAP, to[2]], [to[0] + CAP, to[1] - CAP, to[2]], [from[0] + CAP, from[1] - CAP, from[2]]],
      uvs: [[0, 0], [long, 0], [long, 1], [0, 1]], normal: [STEEP / UPWARD / 2, STEEP / UPWARD / 2, 1],
    });
    if (near(-1, -1) === 'hip') band([-0.5, -0.5, back[2]], back, 0.5);
    band(back, middle, 0.5);
    if (!goesOn || near(1, 1) !== 'hip') band(middle, front, 1);
  }

  /** The strips cover the tops of the walls behind the roof. */
  #strip(fall: Fall, { low, high }: Kind, near: Near, slope: (way: Way, points: readonly [Point, Point, Point, Point]) => void, side: (way: Way, from: Point, to: Point) => void): void {
    const from = 1 - BEHIND;
    // Without a roof beside them, they are level.
    if (fall === 'corner strip') return slope('south', [[from, from, high], [1, from, high], [1, 1, high], [from, 1, high]]);
    if (fall === 'west strip') {
      const beside = (dx: number, dy: number) => near(dx + 1, dy);
      const roof = beside(0, 0);
      const top = near(0, -1) === undefined ? -BEHIND : 0;
      const up = roof === undefined || isStrip(roof) ? true : corners(beside)[3];
      const [end, height] = up ? [1, high] : [1 + OVER, low];
      slope(roof === 'east' ? 'east' : 'south', [[from, top, high], [1, top, high], [1, end, height], [from, end, height]]);
      if (near(0, 1) === undefined) side('south', [from, end, height], [1, end, height]);
      return;
    }
    const beside = (dx: number, dy: number) => near(dx, dy + 1);
    const roof = beside(0, 0);
    const up = roof === undefined || isStrip(roof) ? true : corners(beside)[1];
    const [end, height] = up ? [1, high] : [1 + OVER, low];
    slope(roof === 'south' ? 'south' : 'east', [[0, from, high], [end, from, height], [end, 1, height], [0, 1, high]]);
    if (near(1, 0) === undefined) side('east', [end, 1, height], [end, from, height]);
  }
}

/** How much of the art a piece may cover, for the tests. */
export const LENGTHS = { across: (PERIOD + MARGIN) * ACROSS, down: (PERIOD + MARGIN) * DOWN } as const;
/** How high a roof stands, to tell whether two pieces belong together. */
export const heightOfRoof = ({ kind }: Roof): number => KINDS[kind]!.high;
