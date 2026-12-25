import type { FaceInput, MaterialInput, OpeningInput, TextureHandle, WallShapeInput } from '@seraphinastudios/tilewright-render';
import type { Pixels } from '../assets/art.ts';
import { brighter, FITTINGS, masonry, REPEAT, type Fitting, type Masonry } from '../assets/masonry.ts';
import { STOREY, TILE_WIDTH } from './grid.ts';
import { LayerKind, type MapObject } from './map.ts';

/** How high a wall is that the server does not send as doubled. */
const LOWERED = 24;
/** What a window stops of the light, 0 to 255. */
const GLASS = 70;
const SOLID = 255;
/** Tilewright shades upright sides. Their art is this much brighter, to look as bright as the pictures of other walls beside them, but not white. */
const UPRIGHT = { south: 1.3, east: 1.75 } as const;
const WHITEST = 235;
/** How much darker a wall is at its foot. */
const SOFTEN = 0.14;
/** Below the numbers of the server's own faces, above those of the atlases. */
const TEXTURES = 900;

/** The kinds of stone the maps know, by the number in the names of their pieces. */
const STONES: Readonly<Record<string, Masonry>> = {
  '': { stone: [128, 110, 91], joint: [78, 64, 45], rows: [13, 12, 13, 12], lengths: [16, 20, 24, 28] },
  1: { stone: [140, 115, 88], joint: [92, 76, 52], rows: [16, 17, 17], lengths: [16, 17, 18], carved: 3 },
  2: { stone: [104, 106, 104], joint: [64, 65, 64], rows: [8, 9, 8, 8, 9, 8], lengths: [12, 14, 16, 18], moss: [70, 98, 52] },
  3: { stone: [122, 111, 100], joint: [96, 88, 78], rows: [25, 25], lengths: [32, 40, 48], veins: 0.4, vary: 0.04 },
  4: { stone: [124, 107, 88], joint: [84, 67, 40], rows: [13, 12, 13, 12], lengths: [14, 18, 22, 26], some: { stone: [122, 92, 54], share: 0.35 } },
  5: { stone: [122, 108, 92], joint: [66, 60, 49], rows: [7, 7, 7, 8, 7, 7, 7], lengths: [7, 8, 9, 10], vary: 0.1 },
  6: { stone: [128, 113, 98], joint: [54, 48, 38], rows: [17, 16, 17], lengths: [20, 26, 32], veins: 0.45 },
  7: { stone: [122, 111, 99], joint: [82, 74, 64], rows: [16, 18, 16], lengths: [22, 28, 34], grain: 0.2, veins: 0.5 },
  8: { stone: [96, 96, 96], joint: [44, 44, 44], rows: [16, 18, 16], lengths: [22, 28, 34], grain: 0.28, veins: 0.8 },
  9: { stone: [148, 129, 111], joint: [98, 88, 74], rows: [12, 13, 12, 13], lengths: [14, 18, 22, 26], veins: 0.4 },
  10: { stone: [178, 178, 178], joint: [126, 126, 126], rows: [13, 12, 13, 12], lengths: [16, 20, 24, 28], veins: 0.35 },
  11: { stone: [134, 135, 136], joint: [90, 97, 101], rows: [13, 12, 13, 12], lengths: [14, 18, 24], some: { stone: [104, 124, 138], share: 0.2 }, veins: 0.4 },
  12: { stone: [62, 62, 62], joint: [34, 34, 34], rows: [13, 12, 13, 12], lengths: [16, 20, 24, 28], veins: 0.4 },
  13: { stone: [140, 140, 140], joint: [100, 100, 100], rows: [13, 12, 13, 12], lengths: [18, 24, 30], some: { stone: [186, 186, 186], share: 0.35 } },
  14: { stone: [184, 184, 184], joint: [92, 92, 92], rows: [25, 25], lengths: [24], vary: 0.03, veins: 0.15, carved: 2 },
  15: { stone: [140, 104, 72], joint: [112, 102, 90], rows: [7, 7, 7, 8, 7, 7, 7], lengths: [12, 14, 16] },
  16: { stone: [154, 121, 90], joint: [94, 79, 59], rows: [12, 13, 12, 13], lengths: [12], carved: 2 },
  17: { stone: [72, 75, 68], joint: [38, 46, 36], rows: [8, 9, 8, 8, 9, 8], lengths: [12, 14, 16, 18], moss: [48, 74, 38] },
};

type Hole = 'window' | 'grille' | 'framed' | 'open';
/** What stands on one side of a tile. */
export type Side = 'wall' | Hole | undefined;

/** A piece of wall, which stands on the two front edges of its tile, or as a post on the corner between them. */
export interface Piece {
  readonly stone: string;
  readonly south: Side;
  readonly east: Side;
}

/** The last number of a piece's name says which sides it has. */
const SIDES: Readonly<Record<string, readonly [south: boolean, east: boolean]>> = { 1: [true, false], 3: [false, true], 4: [true, true], 8: [false, false] };

/** The wall that a face shows, or nothing for all others, which stay pictures. */
export function pieceOf(face: string): Piece | undefined {
  const match = /^wall_stone(\d*)(?:\.d\.1([1348])1|_w([12]?)\.1([13])1)$/.exec(face);
  if (!match || !Object.hasOwn(STONES, match[1]!)) return undefined;
  const [, stone, solid, hole, side] = match;
  const what = solid ? 'wall' : hole === '' ? 'window' : hole === '1' ? 'grille' : stone === '9' ? 'framed' : 'open';
  const [south, east] = SIDES[solid ?? side!]!;
  return { stone: stone!, south: south ? what : undefined, east: east ? what : undefined };
}

/** Whether an object is nothing but a wall. Whatever else it is or does has to show as the server sent it. */
export const isPlain = (object: MapObject): boolean => object.layer % 7 === LayerKind.WALL && object.flags === 0
  && !(object.animated || object.part !== undefined || object.name || object.align || object.alpha !== undefined || object.rotate || object.zoom
    || object.target || object.glow || object.roof || object.door || object.exit || object.emitter);

/** Whether a face is a door in a wall. The server calls other things doors too, such as the flap of a bar. */
export const isDoor = (face: string): boolean => /^(?:door_wood|door_lock|gate_lock|curtain)\d/.test(face);

/** How high above its foot the wall goes on over a door. */
export const LINTEL = 45;

/** Windows are always as high as a storey. */
export const heightOf = (piece: Piece, object: MapObject): number =>
  (object.double || (piece.south ?? 'wall') !== 'wall' || (piece.east ?? 'wall') !== 'wall' ? STOREY : LOWERED);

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

/** Whether the wall of a neighbour hides the end of this one, on each side. */
export interface Joins { readonly south: boolean; readonly east: boolean }

/** Makes walls out of pieces, and the stone for them when it is first seen. */
export class Mason {
  readonly #upload: (id: number, pixels: Pixels) => TextureHandle;
  readonly #textures = new Map<string, TextureHandle>();
  readonly #holes = new Map<string, OpeningInput>();

  constructor(upload: (id: number, pixels: Pixels) => TextureHandle) {
    this.#upload = upload;
  }

  /** `foot` is how high the wall starts above the ground of the map, so that its pattern runs on from below. */
  wall(piece: Piece, height: number, foot: number, joins: Joins): WallShapeInput {
    const side = (what: Side, joined: boolean) => (what === undefined ? joined ? 'joined' : 'open' : what === 'wall' ? 'solid' : this.#hole(what, piece.stone));
    return {
      kind: 'wall', south: side(piece.south, joins.south), east: side(piece.east, joins.east), height, material: this.#stone(piece.stone), soften: SOFTEN,
      base: ((foot % REPEAT.rise) + REPEAT.rise) % REPEAT.rise,
    };
  }

  /** What was made under a name, or makes it. */
  texture(name: string, make: () => Pixels): TextureHandle {
    let texture = this.#textures.get(name);
    if (texture === undefined) this.#textures.set(name, (texture = this.#upload(TEXTURES + this.#textures.size, make())));
    return texture;
  }

  #stone(name: string): MaterialInput {
    const { tiles, rise } = REPEAT;
    let drawn: Pixels | undefined;
    const kind = STONES[name]!;
    const art = (by: number) => ({ texture: this.texture(`stone ${name} ${by}`, () => brighter((drawn ??= masonry(kind, 5 + Number(name))), Math.min(by, WHITEST / Math.max(...kind.stone)))) });
    return { ...art(UPRIGHT.south), east: art(UPRIGHT.east), top: art(1), tiles: [tiles, rise / 24], rise };
  }

  #fitting(name: Fitting): MaterialInput {
    return { texture: this.texture(name, FITTINGS[name]), rise: 24 };
  }

  #hole(what: Hole, stone: string): OpeningInput {
    const key = `${what} ${what === 'framed' ? stone : ''}`;
    let hole = this.#holes.get(key);
    if (hole === undefined) {
      const glass = [{ material: this.#fitting('glow'), alpha: 0.3, shade: 1.6, inside: true }, { material: this.#fitting('glass'), alpha: 0.5, shade: 1.4 }];
      hole = {
        window: () => ({ span: [0.06, 0.94], heights: [20, 47], depth: 0.07, panes: glass, frame: { material: this.#fitting('oak'), width: 2.5, bars: true } } as const),
        framed: () => ({ span: [0.2, 0.8], heights: [20, 45], depth: 0.1, panes: glass, frame: { material: this.#stone(stone), width: 2 } } as const),
        grille: () => ({ span: [0.2, 0.8], heights: [20, 45], arch: 12, depth: 0.12, panes: [{ material: this.#fitting('iron') }] } as const),
        open: () => ({ span: [0.2, 0.8], heights: [20, 45], arch: 12 } as const),
      }[what]();
      this.#holes.set(key, hole);
    }
    return hole;
  }
}
