import type { Gear } from '../assets/looks.ts';

/** Levels the server sends above and below the player's. */
export const MAXIMUM_DEPTH = 6;
export const SUB_LAYERS = 7;
/** What a layer holds: `layer % 7`. The sub-layer is `layer / 7`. */
export const LayerKind = { FLOOR: 0, FLOOR_MASK: 1, ITEM: 2, ITEM2: 3, WALL: 4, LIVING: 5, EFFECT: 6 } as const;

export interface Emitter {
  /** Tiles; negative for darkness. */
  readonly radius: number;
  readonly flicker: boolean;
  /** Authored sRGB, 0 to 255. */
  readonly color: readonly [number, number, number];
}

/** How far something is from the middle of its tile, along x and y: from -0.5 to just below 0.5, since its tile is the nearest one. */
export type Off = readonly [number, number];

export interface MapObject {
  readonly layer: number;
  /** Where it is on its tile; nothing for the middle. Walls, roofs, rocks and floors have none. */
  readonly off?: Off;
  /** A face number, or an animation number if `animated`. */
  readonly face: number;
  readonly flags: number;
  readonly animated?: { readonly speed: number; readonly direction: number; readonly flags: number; readonly state: number };
  /** Which part of a larger object stands here. */
  readonly part?: number;
  readonly name?: string;
  /** What somebody wears, if the server tells; the same one while that does not change. */
  readonly gear?: Gear;
  /** They have just shot, and still hold what they shoot with. */
  readonly shoots?: boolean;
  /** They draw a bow, or an arrow has just left it. */
  readonly aims?: 'draw' | 'shoot';
  /** What they do is casting a spell, and no blow: each spell has another number. The own character has 0 if it knows any. */
  readonly casts?: number;
  /** A creature that has just been hit, and one that has died and is only a picture. */
  readonly hurts?: boolean;
  readonly falls?: boolean;
  /** The picture of what is left of one that lies there, if it has none of itself. Without it the creature is only on its way down. */
  readonly remains?: number;
  readonly nameColor?: string;
  readonly height?: number;
  readonly align?: number;
  readonly infravision?: boolean;
  readonly double?: boolean;
  readonly alpha?: number;
  /** Degrees anticlockwise, on both kinds of server. */
  readonly rotate?: number;
  /** Percent of its size across and up; 0 is as drawn, and below 0 it is mirrored. */
  readonly zoom?: readonly [number, number];
  readonly target?: { readonly id: number; readonly friend: boolean };
  /** Percent of its health. */
  readonly health?: number;
  readonly glow?: { readonly color: string; readonly speed: number };
  readonly priority?: boolean;
  readonly secondPass?: boolean;
  readonly roof?: boolean;
  readonly door?: boolean;
  readonly exit?: boolean;
  readonly emitter?: Emitter;
  /** The emitter is remembered; the server says nothing of it out of sight. */
  readonly remembered?: boolean;
}

export interface Occluder {
  /** Bit 0 blocks view, 1 floor, 2 roof, 3 closed door, 8 to 13 closed faces. */
  readonly bits: number;
  /** What the north, east, south and west faces stop, 0 to 15, a nibble each from bit 0. */
  readonly sides: number;
  /** What the downward face stops, 0 to 15. */
  readonly down: number;
}

/** One cell of one level. Never changed in place: an update makes a new one. */
export interface Tile {
  /** Height of the ground, sent even for cells whose ground is not. */
  readonly height: number;
  /** Seen before, but not now. */
  readonly fog: boolean;
  /** Signed environment light of each sub-layer; 2048 is daylight. */
  readonly light: readonly number[];
  /** Coarse local light, one byte a sub-layer; the last one repeats. */
  readonly local: readonly number[];
  readonly occluder: Occluder;
  readonly objects: ReadonlyMap<number, MapObject>;
  /** Lights without a lamp to see; only map pieces tell of them. */
  readonly lights?: readonly Emitter[];
  /** The server has said that it is in sight. Others may have come with no more than their light. */
  readonly inSight?: boolean;
  /** It has left the view, so the server will send it whole again. */
  readonly stale?: boolean;
  /** It is out of sight, so the next record with a fog byte lists all of its objects. */
  readonly cleared?: boolean;
}

export interface MapInfo {
  readonly name: string;
  readonly music: string;
  readonly weather: string;
  /** The region whose map shows this place: its name for the player, and the one its files have. Empty without any. */
  readonly region: string;
  readonly regionId: string;
  readonly path: string;
}

/**
 * Damage shown on a tile, or the mark of a kill, for one update. `isOwn` tells whether it is on the player, where the place does
 * not. Without a sub-layer, it is on whoever stands on the highest floor there.
 */
export interface Hit { readonly isOwn?: boolean; readonly x: number; readonly y: number; readonly level: number; readonly subLayer?: number; readonly kind: 'damage' | 'kill' | 'miss' | 'heal'; readonly value: number }

export type Level = ReadonlyMap<number, Tile>;

/**
 * The world as last published. Its coordinates never shift while the player
 * walks, crosses to a neighbouring map or changes level; only `map` changing
 * to a new `generation` starts them afresh.
 */
export interface MapState {
  readonly generation: number;
  readonly info: MapInfo;
  readonly width: number;
  readonly height: number;
  /** The player's tile and level, and where they are on that tile, as their own object says too. */
  readonly player: { readonly x: number; readonly y: number; readonly off?: Off; readonly level: number; readonly subLayer: number };
  /** The level of the open ground, 0 if nothing is said: storeys stand on it, and cellars and caves are below. */
  readonly ground?: number;
  /** The player's place in the server's own coordinates of this map. */
  readonly position: readonly [number, number];
  readonly levels: ReadonlyMap<number, Level>;
  /** Whole maps are part of it, so also what the player does not see now is known. */
  readonly whole?: boolean;
}

/** A published update: the new state and the tiles that differ from the last one. */
export interface MapUpdate {
  readonly state: MapState;
  /** Everything is new: forget the state before. */
  readonly reset: boolean;
  /** Per level, the keys of its changed or forgotten tiles. A level not in the state is gone. */
  readonly changed: ReadonlyMap<number, ReadonlySet<number>>;
  readonly hits: readonly Hit[];
}

const HALF = 1 << 20;
const SPAN = 1 << 21;
/** One number for a tile; `tileX` and `tileY` take it apart. */
export const tileKey = (x: number, y: number): number => (y + HALF) * SPAN + x + HALF;
/** The cell of the view that shows a tile, as commands name it; undefined outside the view. */
export function cellOf({ player, width, height }: Pick<MapState, 'player' | 'width' | 'height'>, x: number, y: number): readonly [number, number] | undefined {
  const [column, row] = [x - player.x + (width >> 1), y - player.y + (height >> 1)];
  return column >= 0 && row >= 0 && column < width && row < height ? [column, row] : undefined;
}
export const tileX = (key: number): number => (key % SPAN) - HALF;
export const tileY = (key: number): number => Math.floor(key / SPAN) - HALF;
