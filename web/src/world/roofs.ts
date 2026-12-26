import type { FaceInput, TextureHandle } from '@seraphinastudios/tilewright-render';
import type { Pixels } from '../assets/art.ts';
import { dyed, framed, meanOf, type Found, type Stuff, type Three } from '../assets/materials.ts';
import { strip } from '../assets/roofing.ts';
import { TILE_HEIGHT, TILE_WIDTH } from './grid.ts';
import type { Falls, Kind } from './kinds.ts';
import { LayerKind, type MapObject } from './map.ts';

/** Art pixels of a tile's length down a slope, as it seems to rise. Along the eaves it is half a tile's width. */
const DOWN = 36;
/** Tiles that the pictures of roofs cover, whose full size has two pixels for each of the screen at zoom 1, and by how much they go on. */
const ART = { across: 4, down: 224 / (2 * DOWN), margin: 2 } as const;
/** The upright edge of a roof is so much darker than its top. */
const EDGE = 0.8;

/**
 * Which way the pieces fall: south, east, both around a hip, or both into a valley. A hip can end above the edge of another
 * part of the roof. Strips cover the walls behind the roof, and other things, such as chimneys, stand in it as pictures.
 */
export type Fall = Falls | 'picture';

export interface Roof extends Stuff {
  readonly fall: Fall;
  /** Art pixels of the lower edge and of the surface behind it above the walls; the same for a level roof. */
  readonly low: number;
  readonly high: number;
  /** The caps on its hips. */
  readonly hip?: Kind['hip'] & {};
}

/** The piece of roof that a picture shows, or nothing for all others, which stay pictures. */
export const roofOf = (kind: Kind | undefined): Roof | undefined => (kind?.shape === 'roof'
  ? { material: kind.material, ...(kind.dye && { dye: kind.dye }), fall: kind.fall, low: kind.eave, high: kind.height, ...(kind.hip && { hip: kind.hip }) } : undefined);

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
/** Art pixels a slope seems to rise for each tile. */
const STEEP = 24;
/** Art pixels as high as a tile is wide. */
const UPWARD = 29;
/** The renderer shades upright sides; these stay as bright as the walls below. */
const UPRIGHT = { south: 1.3, east: 1.75 } as const;

const isStrip = (fall: Fall | undefined) => fall === 'west-strip' || fall === 'north-strip' || fall === 'corner-strip';

type Point = readonly [x: number, y: number, up: number];
type Way = 'south' | 'east';
/** The cap along a hip: half its width in tiles, and its art. */
interface Cap { readonly half: number; readonly texture: TextureHandle }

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
  const southUp = south === undefined ? !turns : (south !== 'east' && south !== 'hip' && south !== 'east-end') || both;
  const eastUp = east === undefined ? !falls : (east !== 'south' && east !== 'hip' && east !== 'south-end') || both;
  const ends = own === 'south-end' || own === 'east-end';
  return [
    true,
    own === 'south' || own === 'valley' || own === 'south-end' || east !== undefined,
    ends || (southUp && eastUp && (own !== 'valley' || both)),
    own === 'east' || own === 'valley' || own === 'east-end' || south !== undefined,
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

/** Makes roofs out of their pieces, and the textures for them when they are first needed. */
export class Roofer {
  readonly #upload: (name: string, make: () => Pixels) => TextureHandle;
  readonly #find: (material: string) => Found | undefined;

  constructor(upload: (name: string, make: () => Pixels) => TextureHandle, find: (material: string) => Found | undefined) {
    this.#upload = upload;
    this.#find = find;
  }

  /**
   * The faces of a piece at a tile of the map. The surface lies where the maps have it, with only the outermost row sloped,
   * but its art lies on it as on a slope that rises all the way: seen from this side, that looks the same.
   */
  faces(roof: Roof, x: number, y: number, beside: Near, above: Above = () => 0): readonly FaceInput[] {
    const near: Near = (dx, dy) => (dx === 0 && dy === 0 ? roof.fall : beside(dx, dy));
    const { material, dye } = roof;
    const { pixels, size } = this.#find(material)!;
    const name = `${material} ${size} ${dye ?? ''}`;
    const level = roof.low === roof.high;
    const cover = this.#upload(`roof ${name}`, () => framed(dyed(pixels, dye), [0, 0, Math.round((pixels.width * ART.margin) / ART.across), Math.round((pixels.height * ART.margin) / ART.down)]));
    const edge = this.#upload(`roof edge ${name}`, () => strip(meanOf(pixels, dye).map((each) => each * EDGE) as unknown as Three, 12, false));
    const out: FaceInput[] = [];
    const slope = (way: Way, points: readonly [Point, Point, Point, Point]) => {
      const laid = points.map(([px, py, up]): [number, number] => {
        const [along, down] = way === 'south' ? [x + px, y + py] : [y + py, x + px];
        if (level) return [x + px, y + py];
        const rise = (up - TILE_HEIGHT * down) / (TILE_HEIGHT + STEEP);
        const across = along - down - rise;
        return [way === 'south' ? across : -across, -rise];
      });
      const periods = [ART.across, ART.down] as const;
      const start = periods.map((period, i) => Math.floor(Math.min(...laid.map((each) => each[i]!)) / period + 1e-6) * period);
      out.push({
        texture: cover, corners: points as FaceInput['corners'],
        uvs: laid.map((each) => each.map((value, i) => Math.max(0, Math.min(1, (value - start[i]!) / (periods[i]! + ART.margin))))) as unknown as FaceInput['uvs'],
        normal: level ? [0, 0, 1] : way === 'south' ? [0, STEEP / UPWARD, 1] : [STEEP / UPWARD, 0, 1],
      });
    };
    /** The upright side below an edge, from the viewer's left. */
    const side = (way: Way, from: Point, to: Point) => {
      const low = Math.max(from[2], to[2]) <= roof.low;
      const light = UPRIGHT[way] * (low ? 1 : 0.55);
      out.push({
        texture: low ? edge : cover, corners: [from, to, [to[0], to[1], 0], [from[0], from[1], 0]], uvs: low ? [[0, 0], [1, 0], [1, 1], [0, 1]] : [[0, 0], [0.12, 0], [0.12, 0.12], [0, 0.12]],
        normal: way === 'south' ? [0, 1, 0] : [1, 0, 0], shade: [light, light, light, light],
      });
    };
    if (isStrip(roof.fall)) this.#strip(roof, near, slope, side);
    else {
      const { hip } = roof;
      const cap = hip && { half: hip[0] / (4 * TILE_WIDTH), texture: this.#upload(`roof cap ${name}`, () => strip(meanOf(pixels, dye).map((each) => each * hip[1]) as unknown as Three, 13, true)) };
      this.#piece(roof, cap, near, slope, side, out);
    }
    return even(out, above);
  }

  #piece(
    { fall, low, high }: Roof, cap: Cap | undefined, near: Near, slope: (way: Way, points: readonly [Point, Point, Point, Point]) => void,
    side: (way: Way, from: Point, to: Point) => void, out: FaceInput[],
  ): void {
    const goesOn = (dx: number, dy: number) => near(dx, dy) !== undefined && !isStrip(near(dx, dy));
    const up = corners(near);
    const [south, east] = [!goesOn(0, 1), !goesOn(1, 0)];
    // Lower edges reach out over the wall. Around an inner corner two of them meet.
    const point = (at: 0 | 1 | 2 | 3, px: number, py: number): Point => {
      if (up[at]) return [px, py, high];
      const inner = !south && !east;
      const outX = inner || (at === 1 && east) || (at === 2 && east) || (at === 3 && goesOn(-1, 1));
      const outY = inner || (at === 3 && south) || (at === 2 && south) || (at === 1 && goesOn(1, -1));
      return [px + (outX ? OVER : 0), py + (outY ? OVER : 0), low];
    };
    const [back, right, front, left] = [point(0, 0, 0), point(1, 1, 0), point(2, 1, 1), point(3, 0, 1)];
    if (fall === 'south' || fall === 'east') slope(fall, [back, right, front, left]);
    else {
      const [first, second] = fall === 'valley' ? ['east', 'south'] as const : ['south', 'east'] as const;
      slope(first, [back, front, left, left]);
      slope(second, [back, right, front, front]);
    }
    if (fall !== 'south' && fall !== 'east' && fall !== 'valley' && cap) this.#cap(cap, near, back, front, up[2], out);
    if (south) side('south', left, front);
    if (east) side('east', front, right);
  }

  /**
   * The caps along a hip. The tiles beside a hip are drawn after its own, but before the next one along it, so each
   * draws from the middle of the last to its own middle, and the lowest goes on to the edge.
   */
  #cap({ half, texture }: Cap, near: Near, back: Point, front: Point, goesOn: boolean, out: FaceInput[]): void {
    const middle: Point = [(back[0] + front[0]) / 2, (back[1] + front[1]) / 2, (back[2] + front[2]) / 2];
    const band = (from: Point, to: Point, long: number) => out.push({
      texture, corners: [[from[0] - half, from[1] + half, from[2]], [to[0] - half, to[1] + half, to[2]], [to[0] + half, to[1] - half, to[2]], [from[0] + half, from[1] - half, from[2]]],
      uvs: [[0, 0], [long, 0], [long, 1], [0, 1]], normal: [STEEP / UPWARD / 2, STEEP / UPWARD / 2, 1],
    });
    if (near(-1, -1) === 'hip') band([-0.5, -0.5, back[2]], back, 0.5);
    band(back, middle, 0.5);
    if (!goesOn || near(1, 1) !== 'hip') band(middle, front, 1);
  }

  /** The strips cover the tops of the walls behind the roof. */
  #strip({ fall, low, high }: Roof, near: Near, slope: (way: Way, points: readonly [Point, Point, Point, Point]) => void, side: (way: Way, from: Point, to: Point) => void): void {
    const from = 1 - BEHIND;
    // Without a roof beside them, they are level.
    if (fall === 'corner-strip') return slope('south', [[from, from, high], [1, from, high], [1, 1, high], [from, 1, high]]);
    if (fall === 'west-strip') {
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

/** How high a roof stands, to tell whether two pieces belong together. */
export const heightOfRoof = ({ high }: Roof): number => high;
