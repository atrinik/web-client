import type { World, WorldObjectInput } from '@seraphinastudios/tilewright-render';
import { hides, towards } from './blocks.ts';
import { STOREY } from './grid.ts';
import type { Corner, Kind } from './kinds.ts';
import { LayerKind, SUB_LAYERS, tileKey, type MapObject, type Tile } from './map.ts';
import { isRoof } from './roofs.ts';
import { heightOf, isBare, isMasonry, isShut, LINTEL, pieceOf, solidOf, type Above, type Ends, type Mason, type Piece, type Solid } from './walls.ts';

const LAYER_KINDS = 7;
/** Art pixels by which what stands on a wall may miss its top, where the ground is uneven. */
const UNEVEN = 8;

/** A wall or a block that is drawn as a shape and not as its picture. */
interface Built {
  readonly what: Piece | Solid;
  /** Where it starts and ends, above the ground of the map. */
  readonly foot: number;
  readonly top: number;
  /** All but its shape. */
  readonly rest: WorldObjectInput;
  /** What was around it when it was drawn. */
  around?: string;
  /** Whether it belongs to a roof, so that light passes over it. */
  readonly roof?: true;
  /** The part of it above a road over its own tile, and how far up that starts: Tilewright ends what stands below a road there. */
  readonly over?: { readonly id: number; readonly up: number };
}

/** A floor that ends with the wall below it, and at which of its sides; at neither for a post in a corner. */
interface Edge { readonly surface: number; readonly south: boolean; readonly east: boolean }

/** What walls need to know of the scene they stand in. */
export interface Site {
  /** A number for another object of the world. */
  next(): number;
  /** The name of a face. */
  name(face: number): string;
  /** What is drawn on a tile. */
  on(level: number, x: number, y: number): Iterable<number>;
  /** Whether a door is on a tile. */
  door(level: number, x: number, y: number): boolean;
  /** At which heights above the ground of the map roofs lie on a tile. */
  roofs(level: number, x: number, y: number): readonly number[];
  /** Whether a floor or a roof is over a tile, a level above it. */
  covered(level: number, x: number, y: number): boolean;
  /** Which surface of a tile is a floor that shows, at a height above the ground of the map. */
  floorAt(level: number, x: number, y: number, height: number): number | undefined;
  /** Whether a wall, a fence or the like stands on a tile, drawn as whatever it is. */
  walled(level: number, x: number, y: number): boolean;
  /** The height that the renderer knows of a tile's floor. */
  floor(level: number, surface: number, key: number): number | undefined;
}

/** The other tiles around one. */
const BEHIND = [[1, 1], [0, -1], [-1, 0], [1, -1], [-1, 1], [-1, -1]] as const;

const shiftOf = (what: Piece | Solid): number => ('thickness' in what && what.shift) || 0;

/** The walls and blocks of a scene that are shapes, which look as the walls beside them let them. */
export class Buildings {
  readonly #world: World;
  readonly #mason: Mason;
  readonly #site: Site;
  /** All of them, by their objects. */
  readonly #built = new Map<number, Built>();
  /** What walls were found on a tile. */
  #known = new WeakMap<Tile, readonly Piece[] | undefined>();
  #lost = 0;
  /** The walls over doors, by the doors, and which walls they go on from. */
  readonly #frames = new Map<number, { readonly id: number; readonly text: string; readonly wall: number }>();

  /** The rims on the floors above, by the walls and doors that they belong to. */
  readonly #rims = new Map<number, number>();

  constructor(world: World, mason: Mason, site: Site) {
    this.#world = world;
    this.#mason = mason;
    this.#site = site;
  }

  has(id: number): boolean { return this.#built.has(id); }

  /** The wall beside a door that goes on over it as this object. */
  over(id: number): number | undefined {
    for (const frame of this.#frames.values()) if (frame.id === id) return frame.wall;
    return undefined;
  }

  /** Forgets all of them; the world does so itself. */
  clear(): void {
    this.#built.clear();
    this.#frames.clear();
    this.#rims.clear();
  }

  /** Forgets what an object was, and takes the wall over it away if it was a door. */
  remove(id: number): void {
    this.#built.delete(id);
    this.#unrim(id);
    this.unframe(id);
  }

  /** What the picture of an object is of, if the table of walls and roofs tells it. */
  kind({ face }: MapObject): Kind | undefined { return this.#mason.kinds?.of(this.#site.name(face)); }

  /** What an object is as a shape, though its pictures may still be on their way. */
  shape(object: MapObject): Piece | Solid | undefined {
    const shape = this.#shape(object);
    // The upper end of a wall has no height as a doubled one.
    return shape && 'bottom' in shape && object.double ? undefined : shape;
  }

  #shape(object: MapObject): Piece | Solid | undefined {
    if (object.align) {
      const moved = isBare(object) ? pieceOf(this.kind(object)) : undefined;
      return moved && this.#mason.makes(moved.make) ? { ...moved, shift: object.align } : undefined;
    }
    // The tops of towers are blocks that belong to a roof. Unlike a piece of roof, a block may be doubled.
    if (!(isBare(object) && isMasonry(object)) && !isRoof({ ...object, double: false })) return undefined;
    const kind = this.kind(object);
    const what = (object.roof ? undefined : pieceOf(kind)) ?? solidOf(kind);
    return what && this.#mason.makes(what.make) ? what : undefined;
  }

  /** Whether a shape can be drawn. */
  ready({ make }: Piece | Solid): boolean { return this.#mason.ready(make); }

  /** Prepares a wall or a block; `join` draws it. */
  add(id: number, what: Piece | Solid, object: MapObject, foot: number, rest: WorldObjectInput, over?: Built['over']): void {
    this.#built.set(id, { what, foot, top: foot + heightOf(what, object), rest, ...(object.roof && { roof: true }), ...(over && { over }) });
  }

  /** The walls of a tile, none if light passes over all that is there, or nothing if anything else may stop it. */
  pieces(tile: Tile): readonly Piece[] | undefined {
    const { lost = 0 } = this.#mason.materials ?? {};
    if (lost !== this.#lost) {
      this.#lost = lost;
      this.#known = new WeakMap();
    }
    if (this.#known.has(tile)) return this.#known.get(tile);
    // A block that a map calls an item fills its tile, whatever wall is on that.
    const isBlock = (object: MapObject) => !object.roof && !('thickness' in (this.shape(object) ?? { thickness: 0 }));
    const walls = [...tile.objects.values()].filter((object) => object.layer % LAYER_KINDS === LayerKind.WALL || isBlock(object));
    const pieces = walls.flatMap((object) => {
      const what = this.shape(object);
      // An upper end alone leaves the light below it as the server says.
      return what && 'thickness' in what && !what.shift && !what.bottom ? what : [];
    });
    // The blocks on top of a tower have nothing beside them to keep the light from, but it has to reach their tops.
    const flat = walls.length > 0 && walls.every((object) => object.roof && this.shape(object));
    const found = flat || (pieces.length > 0 && pieces.length === walls.length) ? pieces : undefined;
    this.#known.set(tile, found);
    return found;
  }

  /** Has all of them drawn anew by the next `join`. */
  renew(): void {
    for (const built of this.#built.values()) delete built.around;
    for (const [door, frame] of this.#frames) this.#frames.set(door, { ...frame, text: '' });
  }

  /** What stands on a tile, or is moved as far on it. */
  #on(level: number, x: number, y: number, shift = 0): Built[] {
    return [...this.#site.on(level, x, y)].flatMap((id) => this.#built.get(id) ?? []).filter(({ what }) => shiftOf(what) === shift);
  }

  #walls(level: number, x: number, y: number, shift = 0): (Built & { readonly what: Piece })[] {
    return this.#on(level, x, y, shift).filter((built): built is Built & { readonly what: Piece } => 'thickness' in built.what);
  }

  /** Draws the walls and blocks on a tile if something else is around them than before. */
  join(level: number, x: number, y: number): void {
    for (const id of this.#site.on(level, x, y)) {
      const built = this.#built.get(id);
      if (!built) continue;
      const { what, foot, top, rest, roof, over } = built;
      const stands = !this.#below(foot, level, x, y, shiftOf(what));
      if ('thickness' in what) {
        const runsOn = (dx: number, dy: number, side: 'south' | 'east') => this.#walls(level, x + dx, y + dy, what.shift).some((next) => next.what[side] !== undefined && next.foot <= foot && next.top >= top);
        const joins = { south: runsOn(0, 1, 'east'), east: runsOn(1, 0, 'south') };
        const [above, ends] = [this.#above(what, top, level, x, y), { ...this.#ends(what, top, level, x, y), behind: this.#behind(top, level, x, y) }];
        const edge = above === 'nothing' && !what.shift ? this.#edge(what, top, level, x, y) : undefined;
        const around = JSON.stringify([joins, above, ends, stands, edge]);
        if (built.around === around) continue;
        built.around = around;
        this.#rim(id, what, edge, ends, level, x, y);
        this.#world.put({ ...rest, ...this.#mason.wall(what, top - foot, foot, joins, above, ends, [x, y], stands) });
        if (over) this.#world.put({ ...rest, id: over.id, z: rest.z! + over.up, ...this.#mason.wall(what, top - foot - over.up, foot + over.up, joins, above, ends, [x, y], false) });
      } else {
        const beside = (dx: number, dy: number, side: 'south' | 'east') => Math.max(0, ...this.#on(level, x + dx, y + dy)
          .map((next) => ('thickness' in next.what || !hides(next.what, side) || next.foot > foot ? 0 : Math.min(top, next.top) - foot)));
        const hidden = { south: beside(0, 1, 'south'), east: beside(1, 0, 'east') };
        const light = roof ? [0, 0] as const : this.#lightOver(level, x, y);
        // Where its missing corner is, there may be a roof or a room, while half of its own tile is open.
        const [dx, dy] = what.without ? towards(what.without) : [0, 0];
        const own = this.#site.covered(level, x + dx, y + dy) && !this.#site.covered(level, x, y);
        const around = `${hidden.south} ${hidden.east} ${light.join()} ${own} ${stands}`;
        if (built.around === around) continue;
        built.around = around;
        this.#world.put({ ...rest, faces: this.#mason.block(what, top - foot, foot, hidden, [x, y], light, stands, own ? [0, 0] : undefined) });
      }
    }
  }

  /** Whether something of stone goes on below a foot. */
  #below(foot: number, level: number, x: number, y: number, shift: number): boolean {
    return [level, level - 1].some((below) => this.#on(below, x, y, shift).some(({ top }) => Math.abs(top - foot) <= UNEVEN));
  }

  /** What is above a wall. */
  #above({ south, east, shift = 0 }: Piece, top: number, level: number, x: number, y: number): Above {
    const near = (foot: number) => Math.abs(foot - top) <= UNEVEN;
    for (const above of [level, level + 1]) for (const { what, foot } of this.#on(above, x, y, shift)) {
      if (near(foot) && (!('thickness' in what) || (!south && !east) || (south && what.south) || (east && what.east))) return 'wall';
    }
    if (shift) return 'nothing';
    // The wall goes on over a door up there.
    if (top >= (level + 1) * STOREY - UNEVEN && this.#site.door(level + 1, x, y)) return 'wall';
    return [level, level + 1].some((above) => this.#site.roofs(above, x, y).some(near)) ? 'roof' : 'nothing';
  }

  /** On which sides of a wall as high as its storey the sky is only behind it. */
  #behind(top: number, level: number, x: number, y: number): { readonly south: boolean; readonly east: boolean } {
    const open = top >= (level + 1) * STOREY - UNEVEN && !this.#site.covered(level, x, y);
    return { south: open && this.#site.covered(level, x, y + 1), east: open && this.#site.covered(level, x + 1, y) };
  }

  /**
   * The floor above that ends with a wall, and at which of its sides. Such a floor covers the slab on the wall, as it fills its tile.
   * It is one that starts where the wall ends, with nothing on it that goes on from there.
   */
  #edge({ make, south, east, battlements }: Piece, top: number, level: number, x: number, y: number): Edge | undefined {
    if (battlements || make.cap === 'none' || this.#site.walled(level + 1, x, y)) return undefined;
    const surface = this.#site.floorAt(level + 1, x, y, top);
    if (surface === undefined) return undefined;
    const open = (dx: number, dy: number) => this.#site.floorAt(level + 1, x + dx, y + dy, top) === undefined;
    if (south === undefined && east === undefined) return open(1, 1) ? { surface, south: false, east: false } : undefined;
    const sides = { south: south !== undefined && open(0, 1), east: east !== undefined && open(1, 0) };
    return sides.south || sides.east ? { surface, ...sides } : undefined;
  }

  /** Lays the slab of a wall or of the wall over a door on the floor above, or takes it away. */
  #rim(owner: number, what: Piece, edge: Edge | undefined, ends: Ends, level: number, x: number, y: number): void {
    if (!edge) {
      this.#unrim(owner);
      return;
    }
    const id = this.#rims.get(owner) ?? this.#site.next();
    this.#rims.set(owner, id);
    const { surface } = edge;
    this.#world.put({
      id, level: level + 1, surface, tile: [x, y], anchor: 'standing', rank: LayerKind.FLOOR, subLayer: surface * 2, z: 0, pickable: false,
      faces: this.#mason.rim({ ...what, south: edge.south ? what.south : undefined, east: edge.east ? what.east : undefined }, ends, [x, y]),
    });
  }

  #unrim(owner: number): void {
    const id = this.#rims.get(owner);
    if (id === undefined) return;
    this.#world.remove(id);
    this.#rims.delete(owner);
  }

  /** Where the light on top of a block comes from: its own front, or the nearest tile without one if there are blocks before it. */
  #lightOver(level: number, x: number, y: number): readonly [number, number] {
    const free = ([dx, dy]: readonly [number, number]) => !this.#on(level, x + dx, y + dy).some(({ what }) => !('thickness' in what));
    if (free([0, 1]) || free([1, 0])) return [0, 0];
    return BEHIND.find(free) ?? [0, 0];
  }

  /** Where the top of a wall goes on into another wall, into a block or over a door. Nobody sees its end at a block, but where the corner before it is cut off. */
  #ends({ south, east, shift = 0 }: Piece, top: number, level: number, x: number, y: number): Ends {
    const at = (dx: number, dy: number, sides: readonly ('south' | 'east' | 'post')[], cut?: Corner) => (!shift && this.#site.door(level, x + dx, y + dy))
      || this.#on(level, x + dx, y + dy, shift).some(({ what, top: other }) => other >= top - 1
        && (!('thickness' in what) ? cut === undefined || what.without !== cut : sides.some((side) => (side === 'post' ? !what.south && !what.east : what[side] !== undefined))));
    const [right, near] = [at(1, 0, ['south'], 'left'), at(0, 1, ['east'], 'right')];
    return {
      west: at(-1, 0, ['south', 'east', 'post']) || at(-1, 1, ['east']), right: right || near, near: near || right,
      far: at(0, -1, ['south', 'east', 'post']) || at(1, -1, ['south']),
      turns: (south === undefined) !== (east === undefined) && (south === undefined ? right && !near : near && !right),
    };
  }

  /** Lets the wall beside a door go on over it, and behind it if it is shut. Then it is that wall that the door hangs on, so it stands `on` the same surface. */
  frame(door: number, face: string, on: number, level: number, x: number, y: number): Piece | undefined {
    const beside = (side: 'south' | 'east') => {
      const [dx, dy] = side === 'south' ? [1, 0] : [0, 1];
      const found = (step: number) => this.#walls(level, x + dx * step, y + dy * step).find(({ what, foot, top }) => what[side] !== undefined && top - foot === STOREY);
      return { side, walls: [found(-1), found(1)] as const, count: Number(found(-1) !== undefined) + Number(found(1) !== undefined) };
    };
    const [south, east] = [beside('south'), beside('east')];
    // In a corner nobody knows which way the door goes.
    const { side, walls } = south.count > east.count ? south : east;
    const wall = south.count === east.count ? undefined : walls[0] ?? walls[1];
    const ends = walls[1] !== undefined;
    const shut = isShut(face);
    if (wall === undefined) {
      this.unframe(door);
      return undefined;
    }
    const piece: Piece = { ...wall.what, south: undefined, east: undefined, [side]: 'wall' };
    const holds = shut ? piece : undefined;
    const from = shut ? 0 : LINTEL;
    const above = this.#above(wall.what, wall.top, level, x, y);
    const behind = this.#behind(wall.top, level, x, y);
    const edge = above === 'nothing' ? this.#edge(piece, wall.top, level, x, y) : undefined;
    const surface = shut ? on : wall.rest.surface!;
    const text = JSON.stringify([from, side, wall.what, wall.foot, walls[0] !== undefined, ends, above, behind, edge, surface, wall.rest.id]);
    const known = this.#frames.get(door);
    if (known?.text === text) return holds;
    const id = known?.id ?? this.#site.next();
    this.#frames.set(door, { id, text, wall: wall.rest.id });
    const around = { behind, west: walls[0] !== undefined, far: walls[0] !== undefined, right: ends, near: ends };
    const made = this.#mason.wall(piece, STOREY - from, wall.foot + from, { south: ends, east: ends }, above, around, [x, y]);
    this.#rim(door, piece, edge, around, level, x, y);
    this.#world.put({
      ...wall.rest, id, surface, tile: [x, y], rank: shut ? LayerKind.ITEM2 : LayerKind.LIVING, subLayer: SUB_LAYERS * 2, z: wall.foot + from - level * STOREY - (this.#site.floor(level, surface, tileKey(x, y)) ?? 0),
      ...made, ...(above === 'roof' && { faces: [...made.faces, this.#mason.lid(piece, STOREY - from)] }),
    });
    return holds;
  }

  unframe(door: number): void {
    this.#unrim(door);
    const frame = this.#frames.get(door);
    if (frame) this.#world.remove(frame.id);
    this.#frames.delete(door);
  }
}
