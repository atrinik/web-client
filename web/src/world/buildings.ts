import type { World, WorldObjectInput } from '@seraphinastudios/tilewright-render';
import { STOREY } from './grid.ts';
import type { Kind } from './kinds.ts';
import { LayerKind, SUB_LAYERS, tileKey, type MapObject, type Tile } from './map.ts';
import { heightOf, isPlain, LINTEL, pieceOf, type Joins, type Mason, type Piece } from './walls.ts';

const LAYER_KINDS = 7;

/** A wall that is drawn as a shape and not as its picture. */
interface Built {
  readonly piece: Piece;
  /** Where it starts and ends, above the ground of the map. */
  readonly foot: number;
  readonly top: number;
  /** All but its shape. */
  readonly rest: WorldObjectInput;
  joins?: Joins;
}

/** What walls need to know of the scene they stand in. */
export interface Site {
  /** A number for another object of the world. */
  next(): number;
  /** The name of a face. */
  name(face: number): string;
  /** What is drawn on a tile. */
  on(level: number, x: number, y: number): Iterable<number>;
  /** The height that the renderer knows of a tile's floor. */
  floor(level: number, surface: number, key: number): number | undefined;
}

/** The walls of a scene that are shapes, which look as the walls beside them let them. */
export class Buildings {
  readonly #world: World;
  readonly #mason: Mason;
  readonly #site: Site;
  /** The walls, by their objects. */
  readonly #built = new Map<number, Built>();
  /** What walls were found on a tile. */
  readonly #known = new WeakMap<Tile, readonly Piece[] | undefined>();
  /** The walls over doors, by the doors. */
  readonly #frames = new Map<number, { readonly id: number; readonly text: string }>();

  constructor(world: World, mason: Mason, site: Site) {
    this.#world = world;
    this.#mason = mason;
    this.#site = site;
  }

  has(id: number): boolean { return this.#built.has(id); }

  /** Forgets all of them; the world does so itself. */
  clear(): void {
    this.#built.clear();
    this.#frames.clear();
  }

  /** Forgets what an object was, and takes the wall over it away if it was a door. */
  remove(id: number): void {
    this.#built.delete(id);
    this.unframe(id);
  }

  /** What the picture of an object is of, if the table of walls and roofs tells it. */
  kind({ face }: MapObject): Kind | undefined { return this.#mason.kinds?.of(this.#site.name(face)); }

  piece(object: MapObject): Piece | undefined { return isPlain(object) ? pieceOf(this.kind(object)) : undefined; }

  /** Prepares a wall; `join` draws it. */
  add(id: number, piece: Piece, object: MapObject, foot: number, rest: WorldObjectInput): void {
    this.#built.set(id, { piece, foot, top: foot + heightOf(piece, object), rest });
  }

  /** The pieces of a tile, or nothing if anything else is there that may stop light. */
  pieces(tile: Tile): readonly Piece[] | undefined {
    if (this.#known.has(tile)) return this.#known.get(tile);
    const walls = [...tile.objects.values()].filter(({ layer }) => layer % LAYER_KINDS === LayerKind.WALL);
    const pieces = walls.flatMap((object) => this.piece(object) ?? []);
    const found = pieces.length > 0 && pieces.length === walls.length ? pieces : undefined;
    this.#known.set(tile, found);
    return found;
  }

  #walls(level: number, x: number, y: number): Built[] {
    return [...this.#site.on(level, x, y)].flatMap((id) => this.#built.get(id) ?? []);
  }

  /** Draws the walls on a tile if they end in another way than before. */
  join(level: number, x: number, y: number): void {
    const runsOn = (built: Built, dx: number, dy: number, side: 'south' | 'east') =>
      this.#walls(level, x + dx, y + dy).some((next) => next.piece[side] !== undefined && next.foot <= built.foot && next.top >= built.top);
    for (const built of this.#walls(level, x, y)) {
      const joins = { south: runsOn(built, 0, 1, 'east'), east: runsOn(built, 1, 0, 'south') };
      if (built.joins && built.joins.south === joins.south && built.joins.east === joins.east) continue;
      built.joins = joins;
      this.#world.put({ ...built.rest, shapes: [this.#mason.wall(built.piece, built.top - built.foot, built.foot, joins)] });
    }
  }

  /** Lets the wall beside a door go on over it. The door stays as it is. */
  frame(door: number, level: number, x: number, y: number): void {
    const beside = (side: 'south' | 'east') => {
      const [dx, dy] = side === 'south' ? [1, 0] : [0, 1];
      const found = (step: number) => this.#walls(level, x + dx * step, y + dy * step).find(({ piece, foot, top }) => piece[side] !== undefined && top - foot === STOREY);
      return { side, walls: [found(-1), found(1)] as const, count: Number(found(-1) !== undefined) + Number(found(1) !== undefined) };
    };
    const [south, east] = [beside('south'), beside('east')];
    // In a corner nobody knows which way the door goes.
    const { side, walls } = south.count > east.count ? south : east;
    const wall = south.count === east.count ? undefined : walls[0] ?? walls[1];
    if (wall === undefined) return this.unframe(door);
    const ends = walls[1] !== undefined;
    const text = `${side} ${wall.piece.stone} ${wall.foot} ${ends}`;
    const known = this.#frames.get(door);
    if (known?.text === text) return;
    const id = known?.id ?? this.#site.next();
    const piece: Piece = { ...wall.piece, south: undefined, east: undefined, [side]: 'wall' };
    this.#frames.set(door, { id, text });
    this.#world.put({
      ...wall.rest, id, tile: [x, y], rank: LayerKind.LIVING, subLayer: SUB_LAYERS * 2, z: wall.foot + LINTEL - level * STOREY - (this.#site.floor(level, wall.rest.surface!, tileKey(x, y)) ?? 0), pickable: false,
      shapes: [this.#mason.wall(piece, STOREY - LINTEL, wall.foot + LINTEL, { south: ends, east: ends })],
    });
  }

  unframe(door: number): void {
    const frame = this.#frames.get(door);
    if (frame) this.#world.remove(frame.id);
    this.#frames.delete(door);
  }
}
