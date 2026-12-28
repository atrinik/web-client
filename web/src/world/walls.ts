import type { FaceInput, MaterialInput, OpeningInput, TextureHandle, WallShapeInput } from '@seraphinastudios/tilewright-render';
import type { Pixels } from '../assets/art.ts';
import { FITTINGS, masonry, REPEAT, type Fitting, type Masonry } from '../assets/masonry.ts';
import { NoRoom } from '../assets/store.ts';
import { dyed, framed, halved, shadeDown, stacked, type Found, type Materials, type Stuff } from '../assets/materials.ts';
import { block, upright, type Art, type Form, type Hidden, type Sides } from './blocks.ts';
import { STOREY, TILE_WIDTH } from './grid.ts';
import type { Kind, Kinds, Opening } from './kinds.ts';
import { LayerKind, type MapObject } from './map.ts';

/** What a window stops of the light, 0 to 255. */
const GLASS = 70;
const SOLID = 255;
/** Tilewright shades upright sides. Their art is this much brighter, to look as bright as other pictures beside them, but not white. */
const UPRIGHT = { south: 1.3, east: 1.75 } as const;
/** How much darker a wall is at its foot. A mere edge is too low for that. */
const SOFTEN = 0.14;
const LOW = 24;
/** Above the numbers of the faces and of what is made from them. */
const TEXTURES = 400_000;

/** Art pixels a cap is high, and tiles it sticks out on each side. */
const CAP = { high: 2.5, out: 0.04 } as const;
/** Tiles that the picture of caps covers, and how far it goes on around that. */
const SLAB = { tiles: 4, margin: 0.25 } as const;
/** The upright edge of a cap shows this much of the picture, in tiles. */
const EDGE = 0.18;
/** The battlements of a wall: how far below and above its height they start and end, and what part of a tile is between two. */
const BATTLEMENTS = { low: 3, high: 5, gap: [0.3, 0.7] } as const;
/** Art pixels of the soft shade below a cap and below a roof, and how dark it is. */
const UNDER = { nothing: { high: 4, dark: 0.26 }, roof: { high: 8, dark: 0.42 } } as const;

/** Stone without a picture yet, which the page draws itself. */
const DRAWN: Readonly<Record<string, Masonry>> = {
  wall_stone2: { stone: [104, 106, 104], joint: [64, 65, 64], rows: [8, 9, 8, 8, 9, 8], lengths: [12, 14, 16, 18], moss: [70, 98, 52] },
  wall_stone17: { stone: [72, 75, 68], joint: [38, 46, 36], rows: [8, 9, 8, 8, 9, 8], lengths: [12, 14, 16, 18], moss: [48, 74, 38] },
};

/** What a piece is made of, and what lies on it. */
interface Make extends Stuff {
  readonly cap: string;
  /** The name of its stone in `DRAWN`, if there is no picture of the material. */
  readonly drawn?: string;
}

/** What stands on one side of a tile. */
export type Side = 'wall' | Opening | undefined;

/** A piece of wall, which stands on the two front edges of its tile, or as a post on the corner between them. */
export interface Piece {
  readonly make: Make;
  readonly south: Side;
  readonly east: Side;
  /** Art pixels, unless the server sends it as doubled. */
  readonly height: number;
  /** Tiles. */
  readonly thickness: number;
  readonly battlements?: true;
  /** How far above the foot of its object it begins, for the upper end of a wall alone. */
  readonly bottom?: number;
  /** Art pixels to the right by which it is moved from its place, mostly to the back edge of its tile. */
  readonly shift?: number;
}
/** Masonry that fills its tile, or all but a corner of it. */
export interface Solid extends Form {
  readonly make: Make;
  readonly height: number;
}

const makeOf = ({ name, material, dye, planned, cap }: Kind): Make => {
  const drawn = planned ? /^wall_stone\d+/.exec(name)?.[0] : undefined;
  return { material, cap, ...(dye && { dye }), ...(drawn !== undefined && Object.hasOwn(DRAWN, drawn) && { drawn }) };
};

/** The wall that a picture shows, or nothing for all others, such as one with something unknown on top. */
export const pieceOf = (kind: Kind | undefined): Piece | undefined => {
  if (kind?.shape !== 'wall' || (kind.top !== undefined && kind.top !== 'battlements')) return undefined;
  const what = kind.opening ?? 'wall';
  const { bottom = 0 } = kind;
  return { make: makeOf(kind), south: kind.south ? what : undefined, east: kind.east ? what : undefined, height: kind.height - bottom, thickness: kind.thickness, ...(bottom > 0 && { bottom }), ...(kind.top && { battlements: true }) };
};
/** The block that a picture shows. */
export const solidOf = (kind: Kind | undefined): Solid | undefined => (kind?.shape === 'block' ? { make: makeOf(kind), height: kind.height }
  : kind?.shape === 'cut' || kind?.shape === 'round' ? { make: makeOf(kind), height: kind.height, without: kind.without, round: kind.shape === 'round' } : undefined);

/** Whether an object is nothing but a wall. Whatever else it is or does has to show as the server sent it. */
export const isPlain = (object: MapObject): boolean => object.layer % 7 === LayerKind.WALL && !object.align && isBare(object);
/** The same on any layer and wherever it is on its tile: maps move walls to its back edges, and call some of them items. */
export const isBare = (object: MapObject): boolean => object.flags === 0
  && !(object.animated || object.part !== undefined || object.name || object.alpha !== undefined || object.rotate || object.zoom
    || object.target || object.glow || object.roof || object.door || object.exit || object.emitter);

/** The layers on which maps have walls and blocks: some of those are items to them. */
export const isMasonry = ({ layer }: MapObject): boolean => [LayerKind.ITEM, LayerKind.ITEM2, LayerKind.WALL].some((kind) => kind === layer % 7);

/** Whether a face is a door in a wall. The server calls other things doors too, such as the flap of a bar. */
export const isDoor = (face: string): boolean => /^(?:door_wood|door_lock|gate_lock|curtain)\d/.test(face);

/** Whether it is one that nobody sees through: shut, and without bars. */
export const isShut = (face: string): boolean => /^door_(?:wood|lock)\d+\.1\d1$/.test(face);

/** How high above its foot the wall goes on over a door. */
export const LINTEL = 45;

/** How high a wall is, in art pixels. */
export const heightOf = ({ height }: Piece | Solid, object: MapObject): number => (object.double ? STOREY : height);

/** What each side of a tile stops of the light: towards lower y, higher x, higher y and lower x. */
export function stops({ south, east }: Piece): readonly [number, number, number, number] {
  const of = (side: Side) => (side === undefined || side === 'open' || side === 'grille' ? 0 : side === 'wall' ? SOLID : GLASS);
  return [0, of(east), of(south), 0];
}

/**
 * A picture that hangs on a wall. It looks as it would by itself, but in the light before the wall instead of the light behind it.
 * `front` is how far from its left edge the front corner of the tile is.
 */
export function hang(pieces: readonly Piece[], texture: TextureHandle, frame: FaceInput['frame'] & {}, front: number): readonly FaceInput[] {
  const [south, east] = [pieces.some((piece) => piece.south !== undefined), pieces.some((piece) => piece.east !== undefined)];
  const { width, height } = frame;
  const face = (from: number, to: number, side: 'south' | 'east'): FaceInput => {
    // Upright and square to the viewer, through the front corner of the tile. No point is below the foot of the wall:
    // Tilewright would take it for something lower, and draw the floor before the wall over what stands beside it.
    const corner = (share: number, up: number) => {
      const right = (share * width - front) / TILE_WIDTH;
      return [1 + right, 1 - right, up] as const;
    };
    return {
      texture, frame, corners: [corner(from, height), corner(to, height), corner(to, 0), corner(from, 0)], uvs: [[from, 0], [to, 0], [to, 1], [from, 1]],
      lightTile: side === 'south' ? [0, 1] : [1, 0],
    };
  };
  // On an outside corner, each side has what is on its side of the corner.
  const part = front / width;
  if (south && east && part < 1) return [face(0, part, 'south'), face(part, 1, 'east')];
  return south ? [face(0, 1, 'south')] : east ? [face(0, 1, 'east')] : [];
}

/** What is above a wall: more of it, a roof that reaches over it, or nothing. */
export type Above = 'wall' | 'roof' | 'nothing';
/** Where the top of a wall goes on: at the start and end of its south side, and at the far and near end of its east side. */
export interface Ends {
  readonly west: boolean;
  readonly right: boolean;
  readonly far: boolean;
  readonly near: boolean;
  /** Whether it goes on round a corner only, at the front end of its one side. */
  readonly turns?: boolean;
  /** Which sides of the wall have the sky only behind them, as over a room before them. Then the top shows the light from there. */
  readonly behind?: { readonly south: boolean; readonly east: boolean };
}
/** Whether the wall of a neighbour hides the end of this one, on each side. */
export interface Joins { readonly south: boolean; readonly east: boolean }
type Spot = readonly [x: number, y: number];

const over = (value: number, whole: number) => ((value % whole) + whole) % whole;

/** Makes walls and blocks out of pieces, and the textures for them when they are first needed. */
export class Mason {
  readonly #upload: (id: number, pixels: Pixels) => TextureHandle;
  readonly #textures = new Map<string, TextureHandle>();
  /** What shows where a texture found no room. */
  readonly #plain: TextureHandle | undefined;
  /** For which version of the materials that was. With the next one all is made anew. */
  readonly #refused = new Map<string, number>();
  readonly #sheets = new Map<string, ReadonlyMap<string, Art>>();
  readonly #holes = new Map<string, OpeningInput>();
  readonly #drawn = new Map<string, Pixels>();

  /** What the pictures of walls and roofs show; without it, all of them stay pictures. */
  readonly kinds: Kinds | undefined;
  readonly materials: Materials | undefined;

  constructor(upload: (id: number, pixels: Pixels) => TextureHandle, kinds?: Kinds, materials?: Materials, plain?: TextureHandle) {
    this.#upload = upload;
    this.#plain = plain;
    this.kinds = kinds;
    this.materials = materials;
  }

  /** Whether something is drawn as a shape, now or once its pictures have arrived. */
  makes({ material, cap, drawn }: Make): boolean {
    const has = (name: string) => this.materials?.has(name) === true;
    return (drawn !== undefined || has(material)) && (cap === 'own' || cap === 'none' || has(cap));
  }

  /** Whether those have arrived. Until then, it shows the picture it had before. */
  ready({ material, cap, drawn }: Make): boolean {
    // All are asked for at once.
    return [...(drawn === undefined ? [material] : []), ...(cap === 'own' || cap === 'none' ? [] : [cap])].map((name) => this.materials?.get(name)).every((found) => found !== undefined);
  }

  /** `foot` is how high the wall starts above the ground of the map, so that its pattern runs on from below; it is darker at its foot only if it `stands` there. */
  wall({ make, south, east, thickness, battlements }: Piece, height: number, foot: number, joins: Joins, above: Above, ends: Ends, at: Spot, stands = true): { readonly shapes?: readonly [WallShapeInput]; readonly faces: readonly FaceInput[] } {
    const side = (what: Side, joined: boolean) => (what === undefined ? joined ? 'joined' : 'open' : what === 'wall' ? 'solid' : this.#hole(what, make));
    const crowned = above === 'nothing' && battlements;
    const capped = above === 'nothing' && !battlements && make.cap !== 'none';
    const high = crowned ? height - BATTLEMENTS.low : capped ? height - CAP.high : height;
    const faces: FaceInput[] = [];
    if (above !== 'wall' && !crowned) this.#under(south !== undefined, east !== undefined, high, make, UNDER[above], faces);
    if (crowned) this.#crown(make, south !== undefined, east !== undefined, high, foot, thickness, at, faces);
    if (capped) this.#cap(make, south !== undefined, east !== undefined, high, thickness, joins, ends, at, faces);
    const [soften, base] = [height < LOW || !stands ? 0 : SOFTEN, over(foot, REPEAT.rise)];
    // A shape has a top, which the slab hides. In a town that was a twelfth of all faces, so walls with a slab and without openings are faces of their own.
    if (capped && [south, east].every((what) => what === undefined || what === 'wall')) {
      const sides = this.#sides(make, soften), end = 1 - thickness;
      const stand = (way: 'south' | 'east', whole: boolean) => faces.unshift(...upright(sides, high, base, way === 'south'
        ? { from: [whole ? 0 : end, 1], to: [1, 1], along: at[0] + (whole ? 0 : end), low: 0, way, normals: [[0, 1], [0, 1]], lights: [1, 1], lightTile: [0, 1] }
        : { from: [1, 1], to: [1, whole ? 0 : end], along: -at[1] - 1, low: 0, way, normals: [[1, 0], [1, 0]], lights: [1, 1], lightTile: [1, 0] }));
      if (east || !joins.east) stand('east', east !== undefined);
      if (south || !joins.south) stand('south', south !== undefined);
      return { faces };
    }
    return {
      shapes: [{ kind: 'wall', south: side(south, joins.south), east: side(east, joins.east), height: high, thickness, material: this.#stone(make), soften, base }],
      faces,
    };
  }

  /** A block, without what the blocks before it hide. Its top shows the light of the tile `light`, from its own. */
  block(solid: Solid, height: number, foot: number, hidden: Hidden, at: Spot, light: Spot = [0, 0], stands = true, rimLight?: Spot): readonly FaceInput[] {
    const { make } = solid;
    const sides = this.#sides(make, height < LOW || !stands ? 0 : SOFTEN);
    return block(solid, height, over(foot, REPEAT.rise), hidden, sides, { art: this.#slab(make, false), uv: (x, y) => slabUv(at, x, y), lightTile: light }, at, rimLight);
  }

  /** The top of a wall's slab, at height 0, to lie on a floor at whose edge the wall ends. It has the light of that floor. */
  rim({ make, south, east, thickness }: Piece, ends: Ends, at: Spot): readonly FaceInput[] {
    const faces: FaceInput[] = [];
    this.#cap(make, south !== undefined, east !== undefined, -CAP.high, thickness, { south: true, east: true }, { ...ends, behind: { south: true, east: true } }, at, faces);
    return faces.filter(({ wallTop }) => wallTop);
  }

  /** The soft shade that a cap or a roof throws on the wall below it. */
  #under(south: boolean, east: boolean, top: number, make: Make, { high, dark }: { readonly high: number; readonly dark: number }, out: FaceInput[]): void {
    const art = this.#art(make, `under ${dark}`);
    const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;
    const low = Math.max(0, top - high);
    if (south) out.push({ ...art, uvs, corners: [[0, 1, top], [1, 1, top], [1, 1, low], [0, 1, low]], lightTile: [0, 1] });
    if (east) out.push({ ...art, uvs, corners: [[1, 1, top], [1, 0, top], [1, 0, low], [1, 1, low]], lightTile: [1, 0] });
  }

  /** The slab on a wall, a little wider than that. Its picture lies by its place in the world, so slabs that overlap look like one. */
  #cap(make: Make, south: boolean, east: boolean, low: number, thickness: number, joins: Joins, ends: Ends, at: Spot, out: FaceInput[]): void {
    const high = low + CAP.high;
    const [back, front] = [1 - thickness - CAP.out, 1 + CAP.out];
    // Planks lie along the wall.
    const level = (x0: number, y0: number, x1: number, y1: number, turned: boolean, lightTile: Spot) => out.push({
      ...this.#slab(make, turned), corners: [[x0, y0, high], [x1, y0, high], [x1, y1, high], [x0, y1, high]], uvs: [slabUv(at, x0, y0), slabUv(at, x1, y0), slabUv(at, x1, y1), slabUv(at, x0, y1)], normal: [0, 0, 1], wallTop: true, lightTile,
    });
    const [toSouth, toEast]: readonly [Spot, Spot] = [ends.behind?.south ? [0, 0] : [0, 1], ends.behind?.east ? [0, 0] : [1, 0]];
    const upright = (way: 'south' | 'east', from: number, to: number) => {
      const light = UPRIGHT[way];
      const [a, b] = way === 'south' ? [[from, front], [to, front]] as const : [[front, to], [front, from]] as const;
      // Along the wall, and a strip of the picture across.
      const on = (along: number, across: number) => (way === 'south' ? slabUv(at, along, across) : slabUv([-at[1] - 1, at[0]], 1 - along, across));
      const [start, end] = way === 'south' ? [from, to] : [to, from];
      out.push({
        ...this.#slab(make, true), corners: [[...a, high], [...b, high], [...b, low], [...a, low]], uvs: [on(start, 0), on(end, 0), on(end, EDGE), on(start, EDGE)],
        normal: way === 'south' ? [0, 1, 0] : [1, 0, 0], shade: [light, light, light, light], lightTile: way === 'south' ? [0, 1] : [1, 0],
      });
    };
    const [start, end] = [ends.west ? 0 : -CAP.out, ends.right && !ends.turns ? 1 : front];
    const [far, near] = [ends.far ? 0 : -CAP.out, ends.near && !ends.turns ? 1 : front];
    if (south && east) {
      level(start, back, front, front, true, toSouth);
      level(back, far, front, back, false, toEast);
      upright('south', start, front);
      upright('east', far, front);
    } else if (south) {
      level(start, back, end, front, true, toSouth);
      upright('south', start, front);
      if (!ends.right || ends.turns) upright('east', back, front);
    } else if (east) {
      level(back, far, front, near, false, toEast);
      upright('east', far, front);
      if (!ends.near || ends.turns) upright('south', back, front);
    } else {
      level(back, back, front, front, true, toSouth);
      if (!joins.south) upright('south', back, front);
      if (!joins.east) upright('east', back, front);
    }
  }

  /** The bare top of the wall over a door, which shows once the roof on it is away. The tile of a door has the light from outside, so it takes that of the room. */
  lid({ make, south, thickness }: Piece, height: number): FaceInput {
    const [x, y] = south === undefined ? [1 - thickness, 0] : [0, 1 - thickness];
    const [along, across] = [1 / REPEAT.tiles, (thickness * 48) / (2 * REPEAT.rise)];
    return {
      ...this.#art(make, 'top'), corners: [[x, y, height], [1, y, height], [1, 1, height], [x, 1, height]], normal: [0, 0, 1], wallTop: true,
      uvs: south === undefined ? [[0, 0], [0, across], [along, across], [along, 0]] : [[0, 0], [along, 0], [along, across], [0, across]], lightTile: south === undefined ? [-1, 0] : [0, -1],
    };
  }

  /** What rises from a wall with battlements: at both ends of each side, so that those of two tiles are one. */
  #crown(make: Make, south: boolean, east: boolean, low: number, foot: number, thickness: number, [x, y]: Spot, out: FaceInput[]): void {
    const high = low + BATTLEMENTS.low + BATTLEMENTS.high;
    const [back, [from, to]] = [1 - thickness, BATTLEMENTS.gap];
    const { tiles, rise } = REPEAT;
    const [into, tall] = [Math.min(over(foot + low, rise), rise - high + low), high - low];
    const [v0, v1] = [1 - (into + tall) / rise, 1 - into / rise];
    const box = (x0: number, y0: number, x1: number, y1: number, front: Spot, gap = false) => {
      const stone = { south: this.#art(make, 'south'), east: this.#art(make, 'east'), top: this.#art(make, 'crown') };
      const [left, right] = [(over(x, tiles) + x0) / tiles, (over(x, tiles) + x1) / tiles];
      const [near, far] = [(over(-y - 1, tiles) + 1 - y1) / tiles, (over(-y - 1, tiles) + 1 - y0) / tiles];
      const flat = (z: number) => out.push({ ...stone.top, corners: [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], uvs: [[left, v0], [right, v0], [right, v1], [left, v1]], normal: [0, 0, 1], wallTop: true, lightTile: front });
      if (gap) return flat(low);
      flat(high);
      out.push(
        { ...stone.south, corners: [[x0, y1, high], [x1, y1, high], [x1, y1, low], [x0, y1, low]], uvs: [[left, v0], [right, v0], [right, v1], [left, v1]], normal: [0, 1, 0], lightTile: front },
        { ...stone.east, corners: [[x1, y1, high], [x1, y0, high], [x1, y0, low], [x1, y1, low]], uvs: [[near, v0], [far, v0], [far, v1], [near, v1]], normal: [1, 0, 0], lightTile: front },
      );
    };
    if (south) box(0, back, from, 1, [0, 1]);
    if (east) box(back, 0, 1, from, [1, 0]);
    // What is between them has the light from the same side.
    if (south) box(from, back, to, 1, [0, 1], true);
    if (east) box(back, from, 1, to, [1, 0], true);
    if (south) box(to, back, 1, 1, [0, 1]);
    if (east) box(back, to, 1, 1, [1, 0]);
    if (!south && !east) box(back, back, 1, 1, [0, 1]);
  }

  get #version(): number { return this.materials?.version ?? 0; }

  /** What was made under a name, or makes it. */
  texture(name: string, make: () => Pixels): TextureHandle {
    const known = this.#textures.get(name);
    if (known !== undefined) return known;
    if (this.#plain && this.#refused.get(name) === this.#version) return this.#plain;
    try {
      const texture = this.#upload(TEXTURES + this.#textures.size, make());
      this.#textures.set(name, texture);
      this.#refused.delete(name);
      return texture;
    } catch (error) {
      if (!(error instanceof NoRoom && this.#plain)) throw error;
      this.#refused.set(name, this.#version);
      return this.#plain;
    }
  }

  #found({ material, drawn }: Make): Found {
    if (drawn !== undefined) {
      let pixels = this.#drawn.get(drawn);
      if (pixels === undefined) this.#drawn.set(drawn, (pixels = masonry(DRAWN[drawn]!, 5 + drawn.length)));
      return { pixels, size: 0 };
    }
    return this.materials!.get(material)!;
  }

  /** What its pictures go by: those of the wall and of its cap come one by one, each in two sizes. */
  #key(make: Make): string {
    const cap = make.cap === 'own' ? undefined : this.materials?.get(make.cap);
    return `${make.drawn ?? make.material} ${this.#found(make).size} ${make.dye ?? ''} ${make.cap} ${cap?.size ?? ''}`;
  }

  /** A picture of what a wall is made of. All of them are one texture: each change of texture between two faces costs a draw call. */
  #art(make: Make, name: string): Art {
    const key = this.#key(make);
    let sheet = this.#sheets.get(key);
    if (sheet === undefined) {
      // Its pictures take long to make, and each face asks for them.
      if (this.#plain && this.#refused.get(`wall ${key}`) === this.#version) return { texture: this.#plain };
      const { pixels } = this.#found(make);
      const own = make.cap === 'own';
      const cap = own ? undefined : this.materials?.get(make.cap);
      const [side, slab] = [(by: number) => dyed(pixels, make.dye, by), (art: Pixels) => {
        const [across, down] = [art.width, art.height].map((length) => Math.round((length / SLAB.tiles) * SLAB.margin)) as [number, number];
        return framed(art, [across, down, across, down]);
      }];
      const pictures = Object.entries({
        south: side(UPRIGHT.south), east: side(UPRIGHT.east), crown: side(1.1), ...(own && { top: side(1), slab: slab(dyed(halved(pixels, true), make.dye)), turned: slab(dyed(halved(pixels, false), make.dye)) }),
        ...(cap && { slab: slab(dyed(cap.pixels)) }), ...Object.fromEntries(Object.values(UNDER).map(({ dark }) => [`under ${dark}`, shadeDown(dark)])),
      });
      const { pixels: all, frames } = stacked(pictures.map(([, picture]) => picture));
      const texture = this.texture(`wall ${key}`, () => all);
      if (texture === this.#plain) return { texture };
      this.#sheets.set(key, (sheet = new Map(pictures.map(([each], at) => [each, { texture, frame: frames[at]! }]))));
    }
    return sheet.get(name) ?? sheet.get(name === 'top' ? 'crown' : 'slab')!;
  }

  #sides(make: Make, soften: number): Sides {
    return { south: this.#art(make, 'south'), east: this.#art(make, 'east'), tiles: REPEAT.tiles, rise: REPEAT.rise, bright: UPRIGHT, soften };
  }

  /** What lies on a wall, from above: pale stone, or the wall's own planks, across the picture or `turned` along it. */
  #slab(make: Make, turned: boolean): Art {
    return this.#art(make, turned ? 'turned' : 'slab');
  }

  #stone(make: Make): MaterialInput {
    const { tiles, rise } = REPEAT;
    return { ...this.#art(make, 'south'), east: this.#art(make, 'east'), top: this.#art(make, 'top'), tiles: [tiles, rise / 24], rise };
  }

  #fitting(name: Fitting): MaterialInput {
    return { texture: this.texture(name, FITTINGS[name]), rise: 24 };
  }

  #hole(what: Opening, make: Make): OpeningInput {
    const key = what === 'framed' ? `${what} ${this.#key(make)}` : what;
    let hole = this.#holes.get(key);
    if (hole === undefined) {
      const glass = [{ material: this.#fitting('glow'), alpha: 0.3, shade: 1.6, inside: true }, { material: this.#fitting('glass'), alpha: 0.5, shade: 1.4 }];
      hole = {
        window: () => ({ span: [0.06, 0.94], heights: [20, 47], depth: 0.07, panes: glass, frame: { material: this.#fitting('oak'), width: 2.5, bars: true } } as const),
        framed: () => ({ span: [0.2, 0.8], heights: [20, 45], depth: 0.1, panes: glass, frame: { material: this.#stone(make), width: 2 } } as const),
        grille: () => ({ span: [0.2, 0.8], heights: [20, 45], arch: 12, depth: 0.12, panes: [{ material: this.#fitting('glass'), alpha: 0.01 }, { material: this.#fitting('iron') }] } as const), // What nobody sees between the bars is for clicks.
        open: () => ({ span: [0.2, 0.8], heights: [20, 45], arch: 12 } as const),
      }[what]();
      // One with a plain texture is made anew with the walls.
      if (this.#refused.size === 0) this.#holes.set(key, hole);
    }
    return hole;
  }
}

/** Where a point of a tile is in the picture of what lies on walls. */
function slabUv([x, y]: Spot, px: number, py: number): Spot {
  const on = (at: number, along: number) => (over(at, SLAB.tiles) + SLAB.margin + along) / (SLAB.tiles + 2 * SLAB.margin);
  return [on(x, px), on(y, py)];
}
