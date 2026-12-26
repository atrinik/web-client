import type { World, WorldObjectInput } from '@seraphinastudios/tilewright-render';
import { hides } from './blocks.ts';
import { STOREY } from './grid.ts';
import type { Kind } from './kinds.ts';
import { LayerKind, SUB_LAYERS, tileKey, type MapObject, type Tile } from './map.ts';
import { isRoof } from './roofs.ts';
import { heightOf, isBare, isPlain, isShut, LINTEL, pieceOf, solidOf, type Above, type Ends, type Mason, type Piece, type Solid } from './walls.ts';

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
  /** The whole pictures of doors that show only a part. */
  readonly #doors = new Map<number, Pick<WorldObjectInput, 'frame' | 'pivot'>>();
  /** The walls over doors, by the doors. */
  readonly #frames = new Map<number, { readonly id: number; text: string }>();

  constructor(world: World, mason: Mason, site: Site) {
    this.#world = world;
    this.#mason = mason;
    this.#site = site;
  }

  has(id: number): boolean { return this.#built.has(id); }

  /** Forgets all of them; the world does so itself. */
  clear(): void {
    this.#built.clear();
    this.#doors.clear();
    this.#frames.clear();
  }

  /** Forgets what an object was, and takes the wall over it away if it was a door. */
  remove(id: number): void {
    this.#built.delete(id);
    this.#doors.delete(id);
    this.unframe(id);
  }

  /** What the picture of an object is of, if the table of walls and roofs tells it. */
  kind({ face }: MapObject): Kind | undefined { return this.#mason.kinds?.of(this.#site.name(face)); }

  /** What an object is as a shape, though its pictures may still be on their way. */
  shape(object: MapObject): Piece | Solid | undefined {
    if (object.align) {
      const moved = isBare(object) ? pieceOf(this.kind(object)) : undefined;
      return moved && this.#mason.makes(moved.make) ? { ...moved, shift: object.align } : undefined;
    }
    // The tops of towers are blocks that belong to a roof.
    if (!isPlain(object) && !isRoof(object)) return undefined;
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
    const walls = [...tile.objects.values()].filter(({ layer }) => layer % LAYER_KINDS === LayerKind.WALL);
    const pieces = walls.flatMap((object) => {
      const what = this.shape(object);
      return what && 'thickness' in what && !what.shift ? what : [];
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
    for (const frame of this.#frames.values()) frame.text = '';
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
        const around = JSON.stringify([joins, above, ends, stands]);
        if (built.around === around) continue;
        built.around = around;
        this.#world.put({ ...rest, ...this.#mason.wall(what, top - foot, foot, joins, above, ends, [x, y], stands) });
        if (over) this.#world.put({ ...rest, id: over.id, z: rest.z! + over.up, ...this.#mason.wall(what, top - foot - over.up, foot + over.up, joins, above, ends, [x, y], false) });
      } else {
        const beside = (dx: number, dy: number, side: 'south' | 'east') => Math.max(0, ...this.#on(level, x + dx, y + dy)
          .map((next) => ('thickness' in next.what || !hides(next.what, side) || next.foot > foot ? 0 : Math.min(top, next.top) - foot)));
        const hidden = { south: beside(0, 1, 'south'), east: beside(1, 0, 'east') };
        const light = roof ? [0, 0] as const : this.#lightOver(level, x, y);
        const around = `${hidden.south} ${hidden.east} ${light.join()} ${stands}`;
        if (built.around === around) continue;
        built.around = around;
        this.#world.put({ ...rest, faces: this.#mason.block(what, top - foot, foot, hidden, [x, y], light, stands) });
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

  /** Where the light on top of a block comes from: its own front, or the nearest tile without one if there are blocks before it. */
  #lightOver(level: number, x: number, y: number): readonly [number, number] {
    const free = ([dx, dy]: readonly [number, number]) => !this.#on(level, x + dx, y + dy).some(({ what }) => !('thickness' in what));
    if (free([0, 1]) || free([1, 0])) return [0, 0];
    return BEHIND.find(free) ?? [0, 0];
  }

  /** Where the top of a wall goes on into another wall, into a block or over a door. */
  #ends({ south, east, shift = 0 }: Piece, top: number, level: number, x: number, y: number): Ends {
    const at = (dx: number, dy: number, ...sides: ('south' | 'east' | 'post')[]) => (!shift && this.#site.door(level, x + dx, y + dy))
      || this.#on(level, x + dx, y + dy, shift).some(({ what, top: other }) => other >= top - 1
        && (!('thickness' in what) || sides.some((side) => (side === 'post' ? !what.south && !what.east : what[side] !== undefined))));
    const [right, near] = [at(1, 0, 'south'), at(0, 1, 'east')];
    return {
      west: at(-1, 0, 'south', 'east', 'post') || at(-1, 1, 'east'), right: right || near, near: near || right,
      far: at(0, -1, 'south', 'east', 'post') || at(1, -1, 'south'),
      turns: (south === undefined) !== (east === undefined) && (south === undefined ? right && !near : near && !right),
    };
  }

  /** Leaves out the part of a door that the next wall hides, so that it does not show through that, or shows all of it again. */
  #narrow(door: number, side: 'south' | 'east' | undefined): void {
    const drawn = this.#world.get(door);
    const { frame, pivot } = this.#doors.get(door) ?? drawn ?? {};
    if (!frame || !pivot || drawn!.offset?.some((by) => by !== 0) || drawn!.rotation) return;
    // What lies past the front corner of its tile, which is where art stands.
    const [corner, past] = [pivot[0], frame.width - pivot[0]];
    const part = corner <= 0 || past <= 0 ? undefined : side;
    if (part === undefined) {
      if (this.#doors.delete(door)) this.#world.update(door, { frame, pivot });
      return;
    }
    this.#doors.set(door, { frame, pivot });
    this.#world.update(door, part === 'south' ? { frame: { ...frame, width: corner }, pivot } : { frame: { ...frame, x: frame.x + corner, width: past }, pivot: [0, pivot[1]] });
  }

  /** Lets the wall beside a door go on over it, and behind it if it is shut. */
  frame(door: number, face: string, level: number, x: number, y: number): void {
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
    this.#narrow(door, wall && shut && ends ? side : undefined);
    if (wall === undefined) return this.unframe(door);
    const from = shut ? 0 : LINTEL;
    const above = this.#above(wall.what, wall.top, level, x, y);
    const behind = this.#behind(wall.top, level, x, y);
    const text = JSON.stringify([from, side, wall.what, wall.foot, walls[0] !== undefined, ends, above, behind]);
    const known = this.#frames.get(door);
    if (known?.text === text) return;
    const id = known?.id ?? this.#site.next();
    const piece: Piece = { ...wall.what, south: undefined, east: undefined, [side]: 'wall' };
    this.#frames.set(door, { id, text });
    const made = this.#mason.wall(piece, STOREY - from, wall.foot + from, { south: ends, east: ends }, above, { behind, west: walls[0] !== undefined, far: walls[0] !== undefined, right: ends, near: ends }, [x, y]);
    this.#world.put({
      ...wall.rest, id, tile: [x, y], rank: shut ? LayerKind.ITEM2 : LayerKind.LIVING, subLayer: SUB_LAYERS * 2, z: wall.foot + from - level * STOREY - (this.#site.floor(level, wall.rest.surface!, tileKey(x, y)) ?? 0), pickable: false,
      ...made, ...(above === 'roof' && { faces: [...made.faces, this.#mason.lid(piece, STOREY - from)] }),
    });
  }

  unframe(door: number): void {
    const frame = this.#frames.get(door);
    if (frame) this.#world.remove(frame.id);
    this.#frames.delete(door);
  }
}
