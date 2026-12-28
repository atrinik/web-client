import type { AnimationInput, World, WorldObjectInput } from '@seraphinastudios/tilewright-render';
import { framesOf, type AnimationEntry } from '../assets/animations.ts';
import type { Outline, Pieces, Pixels, Sprite } from '../assets/art.ts';
import type { Figures } from '../assets/figures.ts';
import type { Gear } from '../assets/looks.ts';
import type { Sheets } from '../assets/sheets.ts';
import type { Soils } from '../assets/soils.ts';
import { cornerOf, type Part } from '../assets/pieces.ts';
import { EDGE } from '../assets/outline.ts';
import { Buildings } from './buildings.ts';
import { changeOf, type Size } from './changes.ts';
import type { Cover } from './cover.ts';
import { hides } from './covers.ts';
import type { Spot } from './overlay.ts';
import { Fades } from './fades.ts';
import { floorOf, floorsOf, footingOf, footingOfEnd, frontOf, groundOf, hasFloor, isDeck, SLOPE, topOf, type Footing } from './ground.ts';
import type { Drawn, Stand } from './finds.ts';
import { Hidden, type Side } from './hidden.ts';
import { fogAround, FOUND, WATER } from './look.ts';
import { Lighting } from './light.ts';
import type { At } from './magic/magic.ts';
import { spellNamed, type Spell } from './magic/names.ts';
import { SpellLights } from './magic/lights.ts';
import type { Amount, Ground, Stage } from './magic/stage.ts';
import type { Land, Weather } from './magic/weather.ts';
import type { SkyTime } from './sky.ts';
import type { Label } from './names.ts';
import type { Posture } from './poses.ts';
import { OWN_SIGN } from './signs.ts';
import type { Figure, Live } from './source.ts';
import { Grid, KEPT, Sent, STOREY, TILE_HEIGHT, TILE_WIDTH } from './grid.ts';
import { heightOfRoof, isRoof, Roofer, roofOf, type Fall, type Roof } from './roofs.ts';
import { Quarry, rockOf, type Rock } from './rocks.ts';
import { People } from './people.ts';
import { isOnTable, pick, whereOf, type Kind } from './objects.ts';
import { pivotOf } from './pivot.ts';
import { Turf } from './turf.ts';
import { hang, heightOf, isDoor, isPlain, isShut, type Mason, type Piece } from './walls.ts';
import { LayerKind, SUB_LAYERS, tileKey, tileX, tileY, type MapObject, type MapState, type MapUpdate, type Off, type Tile } from './map.ts';

export { TILE_HEIGHT, TILE_WIDTH };
const TICK_MS = 125;
const LAYER_KINDS = 7;
/** The occluder bits of a floor and a roof. */
const COVERS = 6;
/** So many objects of storeys that come into view are drawn in a frame: more would not fit into one at the smallest zoom. */
const STOREYS = 80;
/** They wait for a frame without new land or light, but no longer than this: with few frames there may be none. */
const STOREYS_MS = 100;
/** The second copy of a half-height wall stands this much higher; window walls are as tall as both. */
const HALF_WALL = 24;
/** Floors and masks as tall as this lie on the ground with the grass, reeds or railings in them; what is taller, such as rock, stands there. */
const FLAT = 40;
/** Tiles along x and y of the numbered shapes of larger objects. */
const SHAPES: Readonly<Record<number, readonly [number, number]>> = {
  1: [1, 2], 2: [2, 1], 3: [2, 2], 4: [2, 3], 5: [3, 2], 6: [3, 3], 15: [4, 4],
};
/** Of everything else. */
const ONE = [1, 1] as const;
/** The most tiles along a side. */
const LARGEST = 4;
/** In the fog by tile: shown, unlike 0 for what was never seen. */
const KNOWN = 2;
/** The renderer's limit. */
const MAXIMUM_SCALE = 16;
const State = { INVISIBLE: 32, ETHEREAL: 64 } as const;
/** An actor that moved further than this did not walk. */
const STRIDE = 3;
/** How long a step takes until an actor has shown its own pace. */
const PACE_MS = 200;
/** After so long without a frame, as in a background tab, nothing fades that happened meanwhile. */
const UNSEEN_MS = 1000;
/** After so long, somebody who goes up or down a step has gone most of the way. */
const CLIMB_MS = 60;
/** How high a head is, for somebody without a picture yet. */
const HEAD = 34;
/** And the hands of somebody of whom no picture says where they are. */
const HANDS = 16;
/** The part of a weapon, from the middle of the handle, that is still handle. */
const HANDLE = 0.3;
/** So many tiles before something that was found, small things can still hide it. */
const REACH = 5;
/** The time of day waits for so many frames at most, where all of them bring something new. */
const PATIENCE = 15;
/** Light no longer waits once the player is more tiles than this from where they were: what came beyond the edge of the screen may be on it. */
const AWAY = 2;
/** More art pixels than this from one frame to the next are a step, and no slope. */
const STEP = 4;

/** The part of `Art` a scene needs. */
export interface Sprites {
  get(face: number): Sprite | undefined;
  loading(face: number): boolean;
  outline(face: number): Outline | undefined;
  name(face: number): string;
  /** A picture cut into one for each part of its tiles. */
  pieces(face: number, tiles: readonly [number, number], pivot: readonly [number, number], parts: readonly Part[]): Pieces | 'loading' | undefined;
  /** The picture of a floor of one tile without gaps. */
  whole?(face: number): Pixels | undefined;
}

/** The black floor where nobody can go. On the new ground there is nothing instead. */
const BLOCKED = 'blocked.111';

/** What a drawn object is, for clicking on it. */
export interface Placed {
  readonly id: number;
  readonly level: number;
  readonly x: number;
  readonly y: number;
  readonly object: MapObject;
}

interface Point3 { x: number; y: number; height: number }
interface Actor {
  readonly id: number;
  /** The tile that it is on, or walks to. */
  tile: readonly [number, number];
  from: Point3;
  to: Point3;
  start: number;
  duration: number;
  /** When it last changed tiles, and how long its steps take lately. */
  stepped: number;
  pace: number;
  settled: boolean;
  /** Its own offset, besides the walking. */
  align: number;
  /** What it stands on there, with the front one of its tiles. */
  footing: Footing;
  size: readonly [number, number] | undefined;
}

/** Where somebody is drawn, and how high the ground is there. */
interface Climber { readonly height: number; readonly ground: number; readonly at: number }

/** How high somebody is above what they stand on: `lean` art pixels because they are between two tiles of a slope, and their shadow with them. */
interface Up { readonly up: number; readonly lean: number }

/** Somebody who is drawn apart from the tiles, as they were drawn last. */
interface Drawing {
  readonly id: number;
  figure: Figure;
  readonly height: number;
  /** How high the ground is there, and on which surface. */
  readonly ground: number;
  readonly surface: number;
  /** Its height above the ground that the renderer knows there. */
  readonly z: number;
  at: number;
  /** They were on their way in the last frame, so they are drawn with the view, see `#along`. */
  readonly moves: boolean;
  /** The picture is of an earlier look, since the one for this is on its way. */
  readonly waits: boolean;
  /** How high the picture of this face is, in art pixels. */
  readonly tall: { readonly face: number; readonly height: number } | undefined;
}

/** A piece of roof that is drawn as a shape. */
interface Roofed {
  readonly roof: Roof;
  /** Its foot above the ground of the map, and how high it stands: only pieces with about the same join. */
  readonly foot: number;
  readonly rest: WorldObjectInput;
  /** The pieces around it when it was drawn. */
  around?: string;
}
/** Which new picture something has. */
interface New { readonly kind: Kind; readonly variant: number }
/** Pieces of roof or rock whose feet differ by no more art pixels than this belong together. */
const UNEVEN = 8;
/** A piece of rock that is drawn as a shape. */
interface Rocky {
  readonly rock: Rock;
  readonly foot: number;
  readonly rest: WorldObjectInput;
  around?: string;
}
const AROUND = [[-1, -1], [0, -1], [1, -1], [-1, 0], [0, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;

const MIDDLE: Off = [0, 0];
/** The key of the player's own name; those of figures count up from 1. */
const OWN = 0;

/** The art pixels, right and down, of so many tiles along x and y. */
const onScreen = (x: number, y: number): readonly [number, number] => [(x - y) * (TILE_WIDTH / 2), (x + y) * (TILE_HEIGHT / 2)];
/** Art pixels that somebody is high at most, and what stands on a tile of a storey, with the roof on it. */
const [PERSON, HOUSE] = [60, 75];
/** The tiles so many art pixels higher up that somebody on a tile may be behind. */
function* inFront(x: number, y: number, rise: number): Iterable<number> {
  const row = TILE_HEIGHT / 2;
  for (let down = Math.max(0, Math.ceil((rise - PERSON) / row) - 1); down * row <= rise + HOUSE + row; down += 1) {
    for (let right = down % 2 === 0 ? 0 : -1; right <= 1; right += 2) yield tileKey(x + (down + right) / 2, y + (down - right) / 2);
  }
}

/** Which of several people on one tile stands before the others: 0 for its far corner, up to 13 for the near one. Lintels of doors come after that. */
const depthOf = ({ x, y }: { readonly x: number; readonly y: number }, tile: readonly [number, number]): number =>
  Math.max(0, Math.min(2 * SUB_LAYERS - 1, Math.floor((x + y - tile[0] - tile[1] + 1) * SUB_LAYERS)));

/**
 * The point above the head of somebody who stands at a spot, for names and whatever else belongs there. It is over the middle
 * of the tile, where the bodies in the pictures are, and at the top of the highest frame, so that it does not nod with their steps.
 */
const headOf = ({ x, y, height }: Spot, tall: Drawing['tall']): Spot =>
  // A picture stands on the near corner of its tile, not on the middle.
  ({ x, y, height: height + (tall?.height ?? 0) - TILE_HEIGHT / 2 });

type Loose = Map<string, { actor: Actor; object: MapObject }>;
/** An item that was on a tile before an update. */
interface Lost { readonly id: number; readonly spot: string; readonly object: MapObject }

/** Items come and go gently, as creatures do. Ground, walls and spells do not. */
const isItem = ({ layer, double }: MapObject) => !double && (layer % LAYER_KINDS === LayerKind.ITEM || layer % LAYER_KINDS === LayerKind.ITEM2);

/** So many tiles around the player have weather: a little more than the round fog leaves clear. */
const WEATHER = 24;

/** Keeps a Tilewright world equal to the map: every object, height, fog and light. */
export class Scene implements Drawn {
  readonly #world: World;
  readonly #art: Sprites;
  readonly #animations: readonly AnimationEntry[];
  readonly #cover: Cover;
  readonly #lighting: Lighting;
  readonly #buildings: Buildings;
  readonly #mason: Mason;
  #look = 0;
  #lost = 0;
  readonly #roofer: Roofer;
  readonly #quarry: Quarry;
  readonly #grid = new Grid();
  readonly #tiles = new Map<number, Map<number, Map<number, number>>>();
  readonly #placed = new Map<number, Placed>();
  /** What lies around, and could be found or taken. */
  readonly #lying = new Set<number>();
  /** What shows through its cover, with the object that is its outline, or 0. */
  readonly #revealed = new Map<number, number>();
  /** The upper halves of walls by their lower ones, and the other pieces of what is cut into some by the first. */
  readonly #upper = new Map<number, readonly number[]>();
  /** The pieces of roof that are shapes, by their objects. */
  readonly #roofed = new Map<number, Roofed>();
  /** The pieces of rock that are shapes, by their objects. */
  readonly #rocky = new Map<number, Rocky>();
  /** Pictures that may hang on walls, as they look anywhere else, and whether they do. */
  readonly #hung = new Map<number, { readonly input: WorldObjectInput; text: string }>();
  readonly #actors = new Map<string, Actor>();
  readonly #figures = new Map<number, Drawing>();
  /** Everybody, who shows as an outline behind things. */
  readonly #hidden: Hidden;
  /** The small things before something that was found, which count as covers for as long as it shows through them. */
  readonly #before = new Map<number, readonly number[]>();
  /** When the figures were last drawn. After a pause, or in a new world, nobody saw who came and went. */
  #figured = -Infinity;
  /** Tiles with art still on its way. */
  readonly #waiting = new Map<number, Set<number>>();
  /** What each tile was drawn on. */
  readonly #ground = new Map<number, Map<number, string>>();
  readonly #levels = new Set<number>();
  /** The surfaces that each level has besides its own ground. */
  readonly #surfaces = new Map<number, Set<number>>();
  /** The shadows that people cast in the light, also while they cast none. */
  readonly #shadows = new Map<number, NonNullable<WorldObjectInput['shadow']>>();
  /** Tiles that had something that goes by the ground before it, by level: a part of a larger object, or what is sunk. */
  readonly #large = new Map<number, Set<number>>();
  readonly #sent = new Sent();
  readonly #fades: Fades;
  /** Those who are drawn as new people; nobody where there are no pictures of any. */
  readonly #people: People | undefined;
  /** Shows magic as effects; without it spells are pictures. */
  #stage: Stage | undefined;
  readonly #shine: SpellLights;
  #weather: Weather | undefined;
  /** The name that the server has for it, and whether it has to be put anew. */
  #sky = '';
  #isStale = true;
  /** How high the heads of creatures are, by their pictures. */
  readonly #heads = new Map<string, number>();
  #state: MapState | undefined;
  /** How high the open ground was where it was last known. It does not move, but goes out of sight below whoever is upstairs. */
  readonly #seen = new Map<number, number>();
  /** How high the ground is below storeys where nobody knows it, such as in rooms not seen yet: as the nearest known below the same building. */
  #guessed: ReadonlyMap<number, number> = new Map();
  /** Which whole maps the storeys were last put on the ground with. */
  #version = 0;
  /** The highest level that is drawn: with a roof or the ground over the player, their own. */
  #top = Infinity;
  /** With which frame from now on the light is worked out for land that came; 0 if it is. */
  #unlit = 0;
  /** Whether that light has already waited for more land. */
  #isPutOff = false;
  /** Where the player was when it began to wait. */
  #litAt: readonly [number, number] = [0, 0];
  /** Whether the next frame has new land or new light to draw, and for how many frames on end the time of day has waited for that. */
  #isBusy = false;
  #waited = 0;
  /** Whether the light of a storey's return is in this frame. */
  #isFirst = false;
  #next = 1;

  constructor(world: World, art: Sprites, animations: readonly AnimationEntry[], cover: Cover, mason: Mason, figures?: Figures) {
    this.#world = world;
    this.#fades = new Fades(world);
    this.#hidden = new Hidden(world);
    this.#people = figures && new People(world, figures, animations);
    this.#art = art;
    this.#animations = animations;
    this.#cover = cover;
    this.#buildings = new Buildings(world, mason, {
      next: () => this.#next++, name: (face) => art.name(face), floor: (level, surface, key) => this.#floor(level, surface, key),
      on: (level, x, y) => this.#on(level, x, y),
      door: (level, x, y) => [...this.#on(level, x, y)].some((id) => {
        const { object } = this.#placed.get(id)!;
        return object.door === true && isDoor(this.#name(object));
      }),
      roofs: (level, x, y) => [...this.#on(level, x, y)].flatMap((id) => this.#roofed.get(id)?.foot ?? []),
      covered: (level, x, y) => ((this.#state?.levels.get(level + 1)?.get(tileKey(x, y))?.occluder.bits ?? 0) & COVERS) !== 0,
      floorAt: (level, x, y, height) => this.#floorAt(level, tileKey(x, y), height),
      walled: (level, x, y) => [...(this.#shown(level)?.get(tileKey(x, y))?.objects.values() ?? [])].some(({ layer }) => layer % LAYER_KINDS === LayerKind.WALL),
    });
    this.#mason = mason;
    this.#roofer = new Roofer((name, make) => mason.texture(name, make), (material) => mason.materials?.get(material));
    this.#quarry = new Quarry((name, make) => mason.texture(name, make));
    this.#lighting = new Lighting(world, cover);
    this.#shine = new SpellLights(world);
  }

  get state(): MapState | undefined { return this.#state; }
  get lights(): number { return this.#lighting.count; }

  /** What was drawn with an ID that `pick` gave. */
  find(id: number): Placed | undefined { return this.#placed.get(id) ?? this.#placed.get(this.#buildings.over(id)!); }

  /** Where a creature is drawn now, by its target number. */
  actor(target: number): Spot | undefined {
    const actor = this.#actors.get(`${target}`);
    if (actor) return this.#along(this.#at(actor, performance.now()), !actor.settled);
    for (const { figure, height, moves } of this.#figures.values()) if (figure.who === target) return this.#along({ x: figure.x, y: figure.y, height }, moves);
    return undefined;
  }

  /** The faces that show one after the other. */
  #framesOf({ animated, face }: MapObject): readonly number[] { return animated ? framesOf(this.#animations[face], animated.direction, animated.flags) : [face]; }

  /** The pictures of a creature, as far as they are there; one that stands in for them if they are put together for each frame. */
  #picturesOf(object: MapObject): readonly (Sprite | undefined)[] {
    const still = this.#people?.still(object);
    return still ? [still] : this.#framesOf(object).map((face) => this.#art.get(face));
  }

  /** The old picture of somebody who has no new one, once it is there. */
  #old(object: MapObject): AnimationInput | undefined {
    const sprites = this.#framesOf(object).map((face) => this.#art.get(face));
    if (sprites.length === 0 || sprites.includes(undefined)) return undefined;
    return { frames: sprites.map((sprite) => ({ ...sprite!, pivot: pivotOf(sprite!.frame), millis: Math.max(1, object.animated!.speed) * TICK_MS })) };
  }

  /** Gives the new people their pictures; see `People.frame`. Then everybody has their outline, whose costs go by the picture. */
  dress(clock: number, zoom: number, gear?: Gear, shoots?: boolean, seats?: ReadonlyMap<number, Posture>): void {
    this.#people?.frame(clock, zoom, (id) => this.#fades.hold(id), gear, shoots, seats && seats.size > 0 ? this.#seated(seats) : undefined);
    if (this.#state) this.#hidden.frame(zoom, [this.#state.player.x, this.#state.player.y]);
  }

  /** Has the pictures loaded that others need who are to show as soon as the game begins. */
  expect(others: readonly Figure[], zoom: number): void { this.#people?.expect(others.map(({ object }) => object), zoom); }

  /** The same by the numbers of what is drawn. */
  #seated(seats: ReadonlyMap<number, Posture>): ReadonlyMap<number, Posture> {
    const drawn = new Map<number, Posture>();
    const [self, own] = [this.#actors.get('self'), seats.get(OWN_SIGN)];
    if (self && own) drawn.set(self.id, own);
    for (const { id, figure: { who } } of this.#figures.values()) {
      const posture = who === undefined ? undefined : seats.get(who);
      if (posture) drawn.set(id, posture);
    }
    return drawn;
  }

  /** The point above a head, which is lower while somebody sits. */
  #overHead(id: number, at: Spot, tall: Drawing['tall']): Spot {
    const head = headOf(at, tall);
    return { ...head, height: head.height - (this.#people?.lower(id) ?? 0) };
  }

  /** Pictures of what the player's character wears are on their way. */
  get dressing(): boolean { return this.#people?.dressing ?? false; }

  /** How many pictures of people are on their way. */
  get pending(): number { return this.#people?.pending ?? 0; }

  /** The names and the health of the figures and of the player, above their heads. */
  *labels(): Generator<Label> {
    for (const [key, { id, figure, height, tall, moves }] of this.#figures) if (figure.label || figure.health !== undefined || figure.canTalk) yield { key, who: figure.who, text: figure.label, health: figure.health, spot: this.#overHead(id, this.#along({ ...figure, height }, moves), tall) };
    const [own, live, self] = [this.#own?.object, this.#live, this.#actors.get('self')];
    if (!own || !live || (!live.label && live.health === undefined) || !self) return;
    if (this.#ownTall?.face !== own.face) {
      const sprites = this.#picturesOf(own);
      if (sprites.length > 0 && sprites.every((sprite) => sprite !== undefined)) this.#ownTall = { face: own.face, height: Math.max(...sprites.map(({ frame }) => frame.height)) };
    }
    if (this.#ownTall) yield { key: OWN, text: live.label, health: live.health, spot: this.#overHead(self.id, this.#along(live), this.#ownTall) };
  }

  /** Where people stand on a tile, or between tiles, or where things of one of its sub-layers do, such as below a deck. */
  spot(x: number, y: number, level: number, subLayer?: number): Spot {
    const at = [Math.round(x), Math.round(y)] as const;
    const key = tileKey(...at);
    const tile = this.#state?.levels.get(level)?.get(key);
    if (!tile || subLayer === undefined) return { x, y, height: this.#under({ level, x, y }, at).height };
    return { x, y, height: this.#above(level, ...at, this.#based(level, key, tile, footingOf(tile, subLayer))) + level * STOREY };
  }

  *lying(): Generator<Placed> {
    const { player, levels } = this.#state!;
    const tiles = levels.get(player.level);
    for (const id of this.#lying) {
      const placed = this.#placed.get(id)!;
      if (placed.level === player.level && tiles?.get(tileKey(placed.x, placed.y))?.fog === false) yield placed;
    }
  }

  *living(): Generator<Placed> {
    for (const { id, figure } of this.#figures.values()) {
      const placed = figure.canBeAttacked && this.#placed.get(id);
      if (placed) yield placed;
    }
  }

  stand(id: number): Stand | undefined {
    const [drawn, placed] = [this.#world.get(id), this.#placed.get(id)];
    const { frame, pivot } = (drawn && pictureOf(drawn)) ?? {};
    if (!drawn || !placed || !frame || !pivot) return undefined;
    const [[x, y], [across, down]] = [drawn.tile, drawn.footprint ?? [1, 1]];
    const height = this.#above(placed.level, x + across - 1, y + down - 1, { surface: drawn.surface ?? 0, lift: drawn.z ?? 0 }) + placed.level * STOREY;
    // Art stands on the front corner of its tiles. A spot is the middle of one.
    const [[right, low], [wide, high]] = [drawn.offset ?? [0, 0], drawn.scale ?? [1, 1]];
    return {
      foot: { x: x + across - 0.5, y: y + down - 0.5, height }, width: frame.width * wide, height: frame.height * high,
      offset: [right + (frame.width / 2 - pivot[0]) * wide, low + (frame.height - pivot[1]) * high],
    };
  }

  outline(id: number): Outline | undefined {
    const object = this.#placed.get(id)?.object;
    const face = object && this.#framesOf(object)[0];
    const instead = this.#news.get(id);
    if (instead) return this.#sheets!.outline(instead.kind, instead.variant);
    return face === undefined ? undefined : this.#art.outline(face);
  }

  reveal(id: number, shown: { readonly outline: Outline | undefined } | undefined): void {
    const before = this.#revealed.get(id);
    if (!shown) {
      if (before === undefined) return;
      this.#world.update(id, { showThrough: 0 });
      return this.#conceal(id);
    }
    this.#uncover(id);
    if (before === undefined) this.#world.update(id, { showThrough: FOUND });
    if (before || (before === 0 && !shown.outline)) return;
    const drawn = this.#world.get(id)!;
    const shownBy = this.#placed.get(id)?.object;
    // The outline of a new picture of an item is always that of the smaller size, whose pixels are as large as the world's.
    const instead = this.#news.get(id);
    const sprite = instead ? this.#sheets!.get(instead.kind, instead.variant) : shownBy && this.#art.get(this.#framesOf(shownBy)[0]!);
    const half = typeof sprite === 'object' ? sprite.half : undefined;
    const small = half && this.#fine(half, sizeOf(shownBy?.zoom));
    const [line, pivot, scale] = [shown.outline ? this.#next++ : 0, small?.pivot ?? pictureOf(drawn)?.pivot, small ? small.scale : drawn.scale];
    this.#revealed.set(id, line);
    if (shown.outline) this.#world.put({
      id: line, level: drawn.level ?? 0, surface: drawn.surface ?? 0, tile: drawn.tile, anchor: 'standing', rank: drawn.rank!, subLayer: drawn.subLayer! + 1,
      ...shown.outline.sprite, ...(pivot && { pivot: [pivot[0] + EDGE, pivot[1] + EDGE] }), z: drawn.z ?? 0, offset: drawn.offset ?? [0, 0], showThrough: 1, hides: false, emissive: true, pickable: false,
      ...(drawn.footprint && { footprint: drawn.footprint }), ...(scale && { scale }), ...(drawn.rotation && { rotation: drawn.rotation }),
    });
  }

  /** Lets something that was found show through the small things before it as well. They may have been drawn anew since the last time. */
  #uncover(id: number): void {
    const { level, x, y } = this.#placed.get(id)!;
    const [small, already] = [[] as number[], [...this.#before.values()].flat()];
    for (let dy = -1; dy <= REACH; dy += 1) for (let dx = -1; dx <= REACH; dx += 1) {
      if (dx + dy < 0 || Math.abs(dx - dy) > 2) continue;
      for (const main of this.#tiles.get(level)?.get(tileKey(x + dx, y + dy))?.values() ?? []) for (const each of [main, ...this.#upper.get(main) ?? []]) {
        if (each === id) continue;
        if (this.#world.get(each)?.hides === false) this.#world.update(each, { hides: undefined });
        else if (!already.includes(each)) continue;
        small.push(each);
      }
    }
    this.#shrink(id, small);
    if (small.length > 0) this.#before.set(id, small);
  }

  /** Those before something that was found hide nobody again, except for `still`. */
  #shrink(id: number, still: readonly number[] = []): void {
    const before = this.#before.get(id) ?? [];
    this.#before.delete(id);
    for (const each of before) if (!still.includes(each) && this.#world.get(each) && ![...this.#before.values()].some((others) => others.includes(each))) this.#world.update(each, { hides: false });
  }

  /** Takes an outline away. */
  #conceal(id: number): void {
    this.#shrink(id);
    const line = this.#revealed.get(id);
    if (line) this.#world.remove(line);
    this.#revealed.delete(id);
  }

  set stage(stage: Stage) { this.#stage = stage; }
  /** The new pictures of furniture, trees and other things. Without them, all keep the old ones. */
  #sheets: Sheets | undefined;
  set sheets(sheets: Sheets) { this.#sheets = sheets; }
  /** What has one of them, or shows them one after the other from this one on. */
  readonly #news = new Map<number, New>();

  /** The new picture for an old one at a place, and which version of it; nothing if the old one stays. */
  #instead(face: number, level: number, x: number, y: number, lift: number): New | undefined {
    const found = this.#sheets?.instead(this.#art.name(face));
    if (!found) return undefined;
    const kind = lift > 0 && found.raised ? found.raised : found.kind;
    const { length } = kind.variants;
    return { kind, variant: length === 1 ? 0 : pick(0, kind.variants.map(() => 1), whereOf(this.#state!, level, x, y)) };
  }

  /** The new pictures for all that something shows one after the other, unless one of them has none. */
  #renewed(frames: readonly number[], level: number, key: number, lift: number): { readonly sprites: readonly Sprite[]; readonly first: New; readonly lies: boolean } | 'loading' | undefined {
    if (!this.#sheets || frames.length === 0) return undefined;
    const sprites: Sprite[] = [];
    let [lies, loads] = [true, false];
    let first: New | undefined;
    for (const face of frames) {
      const found = this.#instead(face, level, tileX(key), tileY(key), lift);
      const sprite = found && this.#sheets.get(found.kind, found.variant);
      if (!sprite) return undefined;
      if (sprite === 'loading') loads = true;
      else sprites.push(sprite);
      first ??= found;
      lies &&= found.kind.lies;
    }
    return loads ? 'loading' : { sprites, first: first!, lies };
  }

  /** How much lower the new table of a tile is than the old one, for what stands on it. */
  #lowered({ objects }: Tile): number {
    let most = 0;
    if (this.#sheets) for (const object of objects.values()) most = Math.max(most, this.#sheets.instead(this.#name(object))?.lowers ?? 0);
    return most;
  }
  /** The new ground and what grows on it. Without it, floors are pictures. */
  #turf: Turf | undefined;
  set soils(soils: Soils) {
    const scene = this;
    this.#turf = new Turf(this.#world, soils, {
      get state() { return scene.#state; }, get screen() { return scene.screen; },
      next: () => this.#next++, name: (face) => this.#art.name(face), whole: (face) => this.#art.whole?.(face), shows: (level) => this.shows(level),
      get up() { return scene.#state ? scene.#height(scene.#state.player.level, scene.#state.player.x, scene.#state.player.y) + scene.#state.player.level * STOREY : 0; },
      isEmpty: (object) => this.#isEmpty(object), floor: (level, surface, key) => this.#floor(level, surface, key),
      isReplaced: (face) => this.#sheets?.instead(this.#art.name(face)) !== undefined,
      isLaid: (object) => !object.align && !object.off && !object.zoom && this.#sheets?.instead(this.#name(object))?.kind.lies === true,
    });
  }
  /** Makes what the new ground needs for the first picture, before anybody sees one. */
  prepare(limit: number): void {
    this.#turf?.frame(limit);
    this.#turf?.drawn();
  }
  /** The world shows as it is now. */
  drawn(): void { this.#turf?.drawn(); }
  /** What shows the weather, if the source has any. */
  set weather(weather: Weather) { this.#weather = weather; }

  /** Which spell an object is, if there is an effect for it. This alone decides whose picture is left out. A trap in a wall, or a thing to pick up, which may have a name, keeps its own. */
  #spell(object: MapObject): Spell | undefined {
    const kind = object.layer % LAYER_KINDS;
    return kind === LayerKind.EFFECT || (kind === LayerKind.ITEM2 && object.name === undefined) ? this.#stage?.known(spellNamed(this.#called(object))) : undefined;
  }

  /** The name of what an object shows: that of its animation, or of its picture without one. */
  #called({ animated, face }: MapObject): string { return animated ? this.#animations[face]?.name ?? '' : this.#art.name(face); }

  /** Shows effects as the player wants them, and the pictures of spells again without any. */
  enchant(amount: Amount, now: number): void {
    if (!this.#stage?.show(amount) || !this.#state) return;
    const spells = new Map<number, Set<number>>();
    for (const [level, tiles] of this.#state.levels) for (const [key, { objects }] of tiles) for (const object of objects.values()) {
      if (this.#spell(object)) spells.set(level, (spells.get(level) ?? new Set<number>()).add(key));
    }
    this.#draw(spells, now, true, true);
  }

  /** Puts the effects where they are in this frame, after `frame` has moved everybody. `clock` is that of the next submit. */
  cast(clock: number, now: number): void {
    // There may be hundreds of people, and many of them with effects.
    const figures = new Map<string, Drawing>();
    if (this.#stage?.isOn) for (const drawn of this.#figures.values()) if (drawn.figure.who !== undefined) figures.set(`${drawn.figure.who}`, drawn);
    this.#stage?.frame(clock, now, (at) => this.#place(at, now, clock, figures));
    const { x, y } = this.#state?.player ?? { x: 0, y: 0 };
    this.#shine.frame(now, this.#stage?.glows ?? [], this.#lighting.strength, [x, y]);
  }

  /** Shows the weather of the place by its name. `clock` is that of the next submit. */
  blow(name: string, clock: number): void {
    const now = this.#stage?.isFull ? name : '';
    if (!this.#weather || !this.#state || (now === this.#sky && !this.#isStale)) return;
    [this.#sky, this.#isStale] = [now, false];
    const falls = this.#weather.falls(now);
    this.#weather.show(now, falls === undefined ? [] : this.#lands(this.#state, falls), clock);
  }

  /** Where there can be weather; what `falls` only under the open sky. What is not known of seems open, or the squares would change with each step. */
  *#lands({ levels, player }: MapState, falls: boolean): Iterable<Land> {
    const { x, y } = player;
    for (const [level, tiles] of levels) if (this.shows(level) && (falls ? this.#cover.open(level) : level === player.level)) {
      yield { level, x, y, reach: WEATHER, has: (x, y) => (tiles.get(tileKey(x, y))?.objects.size ?? 0) > 0, isCovered: (x, y) => falls && (this.#cover.get(level, tileKey(x, y)) ?? 0) > 0 };
    }
  }

  /** Where something magical is in what is drawn; nothing for a place or somebody that is not. */
  #place(at: At, now: number, clock: number, figures: ReadonlyMap<string, Drawing>): Ground | undefined {
    if ('who' in at) {
      const actor = this.#actors.get(at.who);
      const figure = actor ? undefined : figures.get(at.who);
      const id = actor?.id ?? figure?.id;
      const [drawn, placed] = id === undefined ? [] : [this.#world.get(id), this.#placed.get(id)];
      if (!drawn || !placed) return undefined;
      const { x, y } = actor ? this.#along(this.#at(actor, now), at.who === 'self' || !actor.settled) : this.#along(figure!.figure, figure!.moves);
      const { level = 0, surface = 0, subLayer = 0, z = 0 } = drawn;
      const feet = { level, surface, x, y, up: z, subLayer };
      return at.on ? this.#held(feet, drawn, id!, at.on, clock) : { ...feet, tall: this.#head(placed.object) - (this.#people?.lower(id!) ?? 0), inSight: true };
    }
    const tile: readonly [number, number] = [Math.round(at.x), Math.round(at.y)];
    const here = this.#shown(at.level)?.get(tileKey(...tile));
    if (!here || this.#coming.get(at.level)?.has(tileKey(...tile))) return undefined;
    const { surface, lift } = this.#based(at.level, tileKey(...tile), here, at.subLayer === undefined ? topOf(here) : footingOf(here, at.subLayer));
    return { level: at.level, surface, x: at.x, y: at.y, up: lift + (at.height ?? 0), subLayer: depthOf(at, tile), inSight: !here.fog && here.objects.size > 0 };
  }

  /** Where the thing in somebody's hand is, from the hand to its end; nothing while it does not show. */
  #held(feet: Ground, { tile, offset: [, down] = [0, 0] }: WorldObjectInput, id: number, thing: 'weapon' | 'bow', clock: number): Ground | undefined {
    const held = this.#people?.held(id, thing, clock) ?? (thing === 'bow' ? 'away' : undefined);
    if (held === 'away') return undefined;
    const { level, x, y, subLayer = 0 } = feet;
    // Between two heights the offset has a part of it.
    const up = feet.up + onScreen(x - tile[0], y - tile[1])[1] - down;
    // Without pictures that say where it is, it is about where the hands are.
    if (!held) return { ...feet, up: up + HANDS, subLayer: subLayer + 1 };
    const { grip, tip } = held;
    // What is magical is the blade, and not the handle.
    const root = { x: grip.x + (tip.x - grip.x) * HANDLE, y: grip.y + (tip.y - grip.y) * HANDLE };
    const right = (point: number) => point / TILE_WIDTH;
    const under = [Math.round(x + right(root.x)), Math.round(y - right(root.x))] as const;
    // The renderer counts from the floor of the same surface there, or from 0 without one, as beside a bridge.
    const floor = (x: number, y: number) => frontOf((column, row) => this.#floor(level, feet.surface, tileKey(column, row)), x, y);
    const step = floor(tile[0], tile[1]) - floor(...under);
    const spot = (point: { readonly x: number; readonly y: number }) => {
      const height = up + step - point.y;
      // Nothing can be below the ground, but a little nearer to the viewer it looks the same.
      const near = Math.max(0, -height) / TILE_HEIGHT;
      return { x: x + right(point.x) + near, y: y - right(point.x) + near, up: Math.max(0, height) };
    };
    // Grip and tip may be on two sides of the body. The tip is what one sees.
    return { ...feet, ...spot(root), to: spot(tip), subLayer: subLayer + (tip.front ? 1 : -1) };
  }

  /** How high the head of a creature is above its feet, or of somebody of common size until its picture is there. */
  #head(object: MapObject): number {
    // Animations and pictures have numbers of their own.
    const key = `${object.animated ? 'animation' : 'picture'} ${object.face}`;
    const known = this.#heads.get(key);
    if (known !== undefined) return known;
    const sprites = this.#picturesOf(object);
    const heights = sprites.flatMap((sprite) => sprite?.frame.height ?? []);
    if (heights.length === 0) return HEAD;
    const head = Math.max(...heights) - TILE_HEIGHT / 2;
    if (heights.length === sprites.length) this.#heads.set(key, head);
    return head;
  }

  /** Tiles of storeys above that have just come into view and are not drawn yet, by level. */
  readonly #coming = new Map<number, Set<number>>();
  /** The same in the order they are drawn, if that is known. */
  #queue: [level: number, key: number][] | undefined;
  /** When some of them were drawn, or none were waiting. */
  #cameAt = -Infinity;

  /** How much of the world shows, in art pixels. */
  screen: Size = [Infinity, Infinity];

  /** May be set in every frame. Another sky is work for the renderer, as new land is, so it waits for a frame without any. */
  set time(time: SkyTime) {
    if ((this.#isBusy || this.#unlit > 0) && (this.#waited += 1) <= PATIENCE) return;
    this.#waited = 0;
    this.#lighting.setTime(time);
  }

  /** Sets the time for a new place, right before the update that resets the scene. Nothing of the old one is worth waiting for. */
  arrive(time: SkyTime): void {
    [this.#isBusy, this.#unlit] = [false, 0];
    this.time = time;
  }

  /** Whether a level is drawn at all. */
  shows(level: number): boolean { return level <= this.#top; }

  /** The highest level to draw: the player's own under a roof or the ground, however many levels up that is. */
  #highest({ player, levels }: MapState): number {
    const key = tileKey(player.x, player.y);
    if (this.#cover.over(player.level, key)) return player.level;
    // A cave or a hall may be higher than one level. What covers the player is mostly cut away from the view, which can leave a level out.
    for (let level = player.level + 1; level <= Math.max(...levels.keys()); level += 1) {
      const tiles = levels.get(level);
      const tile = tiles?.get(key);
      if (!tiles || (this.#cover.get(level, key) ?? 0) > 0 || (tile && (hasFloor(tile) || tile.occluder.bits & COVERS))) return player.level;
    }
    return Infinity;
  }

  /** Shows an update. `covered` are the levels whose roofs changed with it. */
  apply(update: MapUpdate, covered: ReadonlySet<number>, now: number): void {
    const before = this.#state;
    const state = update.state;
    if (update.reset) this.#clear();
    this.#state = state;
    this.#stage?.magic.told(update, (object) => this.#spell(object), (object) => this.#called(object), now);
    const { player } = state;
    const top = this.#highest(state);
    const moved = before?.player.level !== player.level || top !== this.#top;
    const returns = !update.reset && before !== undefined && before.player.level === player.level && before.ground === state.ground;
    const rises = returns && top > this.#top;
    this.#top = top;
    // Anywhere else all is drawn at once, also what was still waiting.
    if (!returns) this.#coming.clear();
    // Storeys stand on the ground, also where only a whole map that has just come tells how high that is.
    const { version } = this.#cover;
    const rests = version !== this.#version;
    this.#version = version;
    const still = !update.reset && before && before.player.x === state.player.x && before.player.y === state.player.y;
    if (still && !moved && !rests && covered.size === 0 && before.levels.size === state.levels.size && [...before.levels.keys()].every((level) => state.levels.has(level)) && [...update.changed.values()].every((keys) => keys.size === 0)) return;
    // Upper levels show only under the open sky, so a change of that concerns them all.
    const everything = update.reset || moved || before === undefined || before.ground !== state.ground;
    const learned = this.#learn(update, before);
    const dirty = new Map<number, Set<number>>();
    const mark = (level: number, keys: Iterable<number>) => {
      const set = dirty.get(level) ?? new Set<number>();
      for (const key of keys) set.add(key);
      dirty.set(level, set);
    };
    for (const level of this.#tiles.keys()) if (!state.levels.has(level)) mark(level, this.#tiles.get(level)!.keys());
    for (const [level, tiles] of state.levels) {
      // Whole storeys that come into view are drawn from the player outwards, some in each frame.
      if (returns && level > player.level && this.shows(level) && (rises || !before.levels.has(level))) this.#coming.set(level, new Set(tiles.keys()));
      // What is above the player makes no difference to what is not.
      const isNew = everything && !(returns && level <= player.level);
      mark(level, isNew ? tiles.keys() : (update.changed.get(level) ?? []));
      if (isNew && this.#tiles.has(level)) mark(level, this.#tiles.get(level)!.keys());
      if (!isNew && level > (state.ground ?? 0)) mark(level, rests ? tiles.keys() : learned);
    }
    // Knowing more of the ground may lift tiles far from there.
    const guessed = this.#guess(state);
    const other = [...new Set([...guessed.keys(), ...this.#guessed.keys()])].filter((key) => guessed.get(key) !== this.#guessed.get(key));
    this.#guessed = guessed;
    if (other.length > 0) for (const [level, tiles] of state.levels) if (level > (state.ground ?? 0)) mark(level, other.filter((key) => tiles.has(key)));
    for (const [level, keys] of this.#coming) {
      const tiles = this.#shown(level);
      for (const key of keys) if (!tiles?.has(key)) keys.delete(key);
      if (keys.size === 0) this.#coming.delete(level);
      for (const key of keys) dirty.get(level)?.delete(key);
    }
    this.#queue = undefined;
    // A tab in the background draws no frames, but what went meanwhile is gone.
    this.#fades.frame(now, this.#isBehind);
    const ownBefore = this.#own?.object;
    this.#draw(dirty, now, false, before === undefined || update.reset, this.#covers(update, before));
    for (const [key, { id, figure: { level } }] of this.#figures) if (!this.#shown(level)) {
      this.#remove(id);
      this.#placed.delete(id);
      this.#figures.delete(key);
    }
    this.#fades.drop((level) => !state.levels.has(level) || !this.shows(level));
    const isGone = (level: number) => !state.levels.has(level) || !this.shows(level);
    this.#stage?.drop(isGone);
    this.#shine.drop(isGone);
    this.#weather?.drop(isGone);
    this.#isStale = true;
    const shifted = this.#grid.follow(state);
    const isSame = !everything && !rests && [...state.levels.keys()].every((level) => before.levels.has(level)) && [...before.levels.keys()].every((level) => state.levels.has(level));
    const isAtOnce = !isSame || this.#cover.isTurned || !this.#lighting.suits(state, this.#ownEmitter());
    const change = isAtOnce ? 'now' : changeOf(update, before, [ownBefore, this.#own?.object], this.screen);
    // Tiles near the edge of what is kept are forgotten with each step, which only matters where a storey stands on them.
    const lifts = other.length > 0 || (learned.size > 0 && [...state.levels].some(([level, tiles]) => level > (state.ground ?? 0) && [...learned].some((key) => tiles.has(key))));
    // Somebody who only walks about changes neither the land nor its light.
    const isLit = change === 'none' && !shifted && !lifts && covered.size === 0 && (still || !this.#lighting.isCrowded);
    if (change !== 'now') this.#lighting.keep(state, this.#ownEmitter());
    if (!isLit) this.#settings();
    // The ground before those who stand still may have changed, and they are as high as it is drawn there.
    for (const [who, { id, tile, to, footing, size }] of this.#actors) if (who !== 'self' || !this.#live) {
      const { level } = this.#placed.get(id)!;
      to.height = this.#above(level, ...frontTile(tile, size), footing) + level * STOREY;
    }
    // Land and light together would make for a long frame, so the light waits for the next one where nobody sees that. If more
    // land comes for that one, it waits once more, and then no longer.
    if (!isLit && change === 'now') this.#light();
    else if (!isLit && (this.#unlit === 0 || (this.#unlit === 1 && !this.#isPutOff))) {
      this.#isPutOff = this.#unlit === 1;
      if (!this.#isPutOff) this.#litAt = [player.x, player.y];
      this.#unlit = 2;
    }
    // Where all is new, the frame is a long one anyway, and nobody is to see the light of another time first.
    if (!isLit && !everything) this.#isBusy = true;
    if (rises) this.#isFirst = true;
    this.#world.setCutaway({ tile: [state.player.x, state.player.y], level: state.player.level });
  }

  /** Whether somebody or something is on a tile of a storey, which shows until the roof over it is there. */
  #isLivedIn(level: number, key: number): boolean {
    return [...this.#state!.levels.get(level)!.get(key)!.objects.values()].some((object) => object.layer % LAYER_KINDS === LayerKind.LIVING || isItem(object));
  }

  /** Whether something that is still to come stands before an object. What is just appearing there does not show yet. */
  readonly #isBehind = (id: number): boolean => {
    if (this.#coming.size === 0) return false;
    const { level, x, y } = this.#placed.get(id)!;
    return [...this.#coming].some(([above, keys]) => [...inFront(x, y, (above - level) * STOREY)].some((key) => keys.has(key)));
  };

  /** Draws some of the storeys that have come into view: the nearest first, and what a roof hides last. After a time without frames nobody has seen the last one, so all of them come at once. */
  #arrive(now: number, isFull: boolean): void {
    const since = now - this.#cameAt;
    if (this.#coming.size > 0 && isFull && since < STOREYS_MS) return;
    this.#cameAt = now;
    if (this.#coming.size === 0) return;
    const { levels, player } = this.#state!;
    if (!this.#queue) {
      const far = (key: number) => Math.max(Math.abs(tileX(key) - player.x), Math.abs(tileY(key) - player.y));
      const all = [...this.#coming].flatMap(([level, keys]) => [...keys].map((key) => ({ level, key, late: this.#isLivedIn(level, key), far: far(key) })));
      // Backwards, as they are taken from its end.
      this.#queue = all.sort((a, b) => Number(b.late) - Number(a.late) || b.far - a.far || a.level - b.level).map(({ level, key }) => [level, key]);
    }
    const dirty = new Map<number, Set<number>>();
    for (let left = since > UNSEEN_MS ? Infinity : STOREYS; left > 0 && this.#queue.length > 0;) {
      const [level, key] = this.#queue.pop()!;
      const coming = this.#coming.get(level)!;
      coming.delete(key);
      if (coming.size === 0) this.#coming.delete(level);
      left -= levels.get(level)!.get(key)!.objects.size;
      dirty.set(level, (dirty.get(level) ?? new Set<number>()).add(key));
    }
    this.#draw(dirty, now);
  }

  #light(): void {
    this.#unlit = 0;
    this.#lighting.apply(this.#state!, this.#grid, this.#ownEmitter(), this.#top, (tile) => this.#buildings.pieces(tile));
  }

  /** Whether the new pictures of items show in full. From far away every second one of their pixels would be left out. */
  #isFine = false;
  /** Lets them be drawn anew if that is another now. */
  #fit(): void {
    const { fine = false } = this.#mason.materials ?? {};
    if (this.#isFine === fine) return;
    this.#isFine = fine;
    for (const { level, x, y, object } of this.#placed.values()) if (object.layer % LAYER_KINDS !== LayerKind.LIVING && (this.#sheets?.instead(this.#name(object)) || this.#art.get(this.#framesOf(object)[0]!)?.fine)) this.#wait(level, tileKey(x, y));
  }

  /** Draws what was waiting for art that has arrived. */
  refresh(now: number): void {
    if (this.#state === undefined) return;
    this.#fit();
    if (this.#waiting.size > 0) {
      const dirty = new Map([...this.#waiting].map(([level, keys]) => [level, new Set([...keys].filter((key) => !this.#coming.get(level)?.has(key)))]));
      this.#waiting.clear();
      this.#draw(dirty, now, true);
    }
    const { version, lost } = this.#mason.materials ?? { version: 0, lost: 0 };
    if (version !== this.#look) {
      this.#look = version;
      this.#renew();
    }
    // Light no longer goes by the edges of walls that stay pictures after all.
    if (lost !== this.#lost) {
      this.#lost = lost;
      this.#light();
    }
  }

  /** Where the player is drawn, for a source that says so for each frame, and at which height. */
  #ownTall: Drawing['tall'];
  #live: (Live & Climber) | undefined;
  /** How far the view is beside where it should be, in tiles, to be on whole pixels. */
  #shift: readonly [number, number] = [0, 0];

  /** Where somebody is drawn who moves: as far beside their place as the view is, or whoever keeps pace with it would tremble in it. Those who stand still do so on the ground. */
  #along<T extends { readonly x: number; readonly y: number }>(at: T, moves = true): T {
    return moves ? { ...at, x: at.x + this.#shift[0], y: at.y + this.#shift[1] } : at;
  }

  /** Draws the player's character where it is right now. The ground may have steps, but nobody jumps there. */
  #follow(live: Live, now: number): Point3 {
    const { level, x, y } = live;
    const tile: readonly [number, number] = [Math.round(x), Math.round(y)];
    const before = this.#live;
    const ground = this.#under(live, tile);
    const height = this.#climb(ground.height, before?.jump === live.jump ? before : undefined, now);
    this.#live = { ...live, height, ground: ground.height, at: now };
    const own = this.#actors.get('self');
    if (own) {
      own.from = own.to = { x, y, height };
      own.settled = true;
      this.#people?.at(own.id, x, y);
      const { surface, up, lean } = ground;
      this.#world.update(own.id, {
        tile, level, surface, subLayer: depthOf(live, tile), ...this.#stands(live, tile, { up: up + height - ground.height, lean }, own.align), ...this.#shade(own.id, level, tile, surface),
      });
    }
    return { x, y, height };
  }

  /** Where the highest ground is at a point between tiles, and what somebody there stands on. On a slope it is as high as it is drawn there. */
  #under({ level, x, y }: Omit<Live, 'jump'>, tile: readonly [number, number]): Up & { readonly surface: number; readonly height: number } {
    const tiles = this.#state?.levels.get(level);
    const [here, height] = [tiles?.get(tileKey(...tile)), this.#height(level, ...tile)];
    const { surface, lift } = here ? this.#based(level, tileKey(...tile), here, topOf(here)) : { surface: 0, lift: 0 };
    let lean = 0;
    const [left, top] = [Math.floor(x), Math.floor(y)];
    for (const [column, across] of [[left, left + 1 - x], [left + 1, x - left]] as const) for (const [row, down] of [[top, top + 1 - y], [top + 1, y - top]] as const) {
      if (across * down === 0 || (column === tile[0] && row === tile[1]) || !tiles?.has(tileKey(column, row))) continue;
      const rise = this.#height(level, column, row) - height;
      if (Math.abs(rise) <= 2 * SLOPE) lean += across * down * rise;
    }
    return { surface, up: lift + lean, lean, height: height + lean + level * STOREY };
  }

  /** Where somebody is drawn who may be between tiles and between heights. Tilewright takes only whole heights, so the offset has the rest. The offset moves the shadow at the feet too, and `z` does not. */
  #stands({ x, y }: Pick<Live, 'x' | 'y'>, tile: readonly [number, number], { up, lean }: Up, align: number): { z: number; offset: readonly [number, number] } {
    // Rounding may give -0, which is not the same to a comparison.
    const z = Math.round(up - lean) || 0;
    const [right, down] = onScreen(x - tile[0], y - tile[1]);
    return { z, offset: [right + align, down - (up - z)] };
  }

  /** On a deck nobody casts a shadow in the light, which would fall on what is below as well. The one at the feet is always there. */
  #shade(id: number, level: number, [x, y]: readonly [number, number], surface: number): { shadow?: WorldObjectInput['shadow'] | undefined } {
    const [shadow, tile] = [this.#shadows.get(id), this.#state!.levels.get(level)?.get(tileKey(x, y))];
    const none = tile !== undefined && isDeck(tile, surface);
    return !shadow || none === (this.#world.get(id)?.shadow === undefined) ? {} : { shadow: none ? undefined : shadow };
  }

  /** How high somebody is drawn: on the ground, but for a step that they have just gone up or down. */
  #climb(ground: number, before: Climber | undefined, now: number): number {
    if (!before) return ground;
    const step = Math.abs(ground - before.ground) > STEP ? before.ground - ground : 0;
    const left = (before.height - before.ground + step) * Math.exp((before.at - now) / CLIMB_MS);
    return Math.abs(left) > 0.05 ? ground + left : ground;
  }

  /** Draws the others where they are right now, and lets those go who are not among them. */
  #others(figures: readonly Figure[], now: number): void {
    const atOnce = now - this.#figured > UNSEEN_MS;
    this.#figured = now;
    const gone = new Map(this.#figures);
    for (const figure of figures) {
      const { key, level, x, y, object, flies } = figure;
      // An effect shows it.
      if (flies !== undefined && this.#stage?.isOn && this.#spell(object)?.kind === 'flies') continue;
      const tile: readonly [number, number] = [Math.round(x), Math.round(y)];
      const [at, known] = [tileKey(...tile), this.#figures.get(key)];
      const isKnown = this.#shown(level)?.has(at);
      // Where nothing is known, nobody can appear. Whoever walks there stays as high as they were.
      if (isKnown === undefined || (!known && !isKnown)) continue;
      gone.delete(key);
      const { surface, up, lean, height: ground } = isKnown ? this.#under(figure, tile) : { surface: 0, up: known!.height - level * STOREY, lean: 0, height: known!.height };
      const height = this.#climb(ground, known, now);
      const before = known?.figure;
      const moves = before !== undefined && (before.x !== x || before.y !== y);
      // The height that is kept is that of the ground: where none is known, it is taken from there again.
      const { z, offset } = this.#stands(this.#along(figure, moves), tile, { up: up + height - ground + (flies ?? 0), lean }, object.align ?? 0);
      const looks = known !== undefined && before!.object === object && !known.waits;
      const id = known?.id ?? this.#next++;
      if (flies === undefined) this.#hidden.add(id, sideOf(figure.canBeAttacked === true));
      // The ground may also change under somebody who stands still.
      if (looks && !moves && !known.moves && known.height === height && known.z === z && known.surface === surface) {
        // Their health may be another.
        [known.at, known.figure] = [now, figure];
        continue;
      }
      const place = { tile, level, surface, z, subLayer: depthOf(figure, tile), offset };
      let [waits, tall] = [false, known?.tall];
      if (!looks) {
        const frames = this.#framesOf(object);
        const pictures = this.#picturesOf(object);
        const sprites = pictures.filter((sprite) => sprite !== undefined);
        waits = sprites.length === 0 || sprites.length < pictures.length;
        if (!waits) {
          // It stays the same while they walk, or the name above would nod.
          if (tall?.face !== object.face) tall = { face: object.face, height: Math.max(...sprites.map(({ frame }) => frame.height)) };
          const input = this.#dressed(this.#input(level, surface, ...tile, z, object, frames, sprites, undefined, at, id, ONE, { first: [0, 0], size: ONE }, false), object, false);
          // A pack of them does not march in step: neighbours are far apart in rounds of 1, 1.5 and 2 seconds.
          const { animation } = input;
          this.#fades.put(`figure ${key}`, { ...input, ...(animation && { animation: { ...animation, phaseMillis: (key * 618) % 6000 } }), ...place }, known || atOnce || flies !== undefined ? 1 : 0, now);
        } else if (!known) continue;
      }
      if (looks || waits) this.#world.update(id, { ...place, ...this.#shade(id, level, tile, surface) });
      this.#people?.at(id, x, y);
      this.#figures.set(key, { id, figure, height, ground, surface, z, at: now, moves, waits, tall });
      const placed = this.#placed.get(id);
      if (placed?.x !== tile[0] || placed.y !== tile[1] || placed.object !== object) this.#placed.set(id, { id, level, x: tile[0], y: tile[1], object });
    }
    for (const [key, { id, figure: { flies } }] of gone) {
      if (atOnce || flies !== undefined) this.#remove(id);
      else this.#fades.leave(`figure ${key}`, id, now);
      this.#placed.delete(id);
      this.#figures.delete(key);
    }
  }

  /** Moves walking actors, and gives the camera's centre at this zoom, on whole pixels of the screen. `live` is where the player is, if that is known better than by tiles. */
  frame(now: number, live?: Live, others?: readonly Figure[], zoom = 1): readonly [number, number] {
    const state = this.#state;
    if (state === undefined) return [0, 0];
    const busy = this.#isBusy || this.#isFirst;
    [this.#isBusy, this.#isFirst] = [false, false];
    const own = this.#actors.get('self');
    const { x, y, off: [dx, dy] = MIDDLE } = state.player;
    // Far away after steps without frames, as in a background tab.
    const isAway = Math.max(Math.abs(x - this.#litAt[0]), Math.abs(y - this.#litAt[1])) > AWAY;
    const isFull = busy || this.#unlit > 0;
    if (this.#unlit > 0 && ((this.#unlit -= 1) === 0 || isAway)) this.#light();
    this.#arrive(now, isFull);
    const at = live ? this.#follow(live, now) : own ? this.#at(own, now) : { x: x + dx, y: y + dy, height: this.#height(state.player.level, state.player.x, state.player.y) + state.player.level * STOREY };
    this.#lighting.frame(now, at.x + 0.5, at.y + 0.5);
    // The camera looks at the flat ground, so it climbs with the player.
    const up = at.height / TILE_HEIGHT;
    const exact = [at.x + 0.5 - up, at.y + 0.5 - up] as const;
    // So the whole view moves at once, and Tilewright keeps what it has drawn.
    const { center } = this.#world.onWholePixels({ center: exact, zoom });
    this.#shift = [center[0] - exact[0], center[1] - exact[1]];
    // With each frame anew, also the player who stands still, or the shifts would add up.
    for (const actor of this.#actors.values()) if (actor === own || !actor.settled) {
      if (actor !== own || !live) this.#glide(actor, now);
      if (actor !== own && actor.settled) continue;
      const [right, down] = this.#world.get(actor.id)!.offset!;
      const [across, along] = onScreen(...this.#shift);
      this.#world.update(actor.id, { offset: [right + across, down + along] });
    }
    if (others) this.#others(others, now);
    this.#fades.frame(now, this.#isBehind);
    this.#turf?.frame();
    this.#world.setRoundFog(fogAround(center, state.width, state.whole));
    return center;
  }

  #clear(): void {
    this.#world.clear();
    this.#turf?.clear();
    this.#stage?.clear();
    this.#shine.clear();
    this.#weather?.clear();
    [this.#sky, this.#isStale] = ['', true];
    this.#fades.clear();
    this.#hidden.clear();
    this.#lighting.clear();
    for (const level of this.#levels) {
      this.#world.setFog(level, null);
      if (level !== 0) this.#world.setLevel(level, null);
    }
    for (const [level, surfaces] of this.#surfaces) for (const surface of surfaces) this.#world.setSurface(level, surface, null);
    for (const map of [this.#surfaces, this.#shadows, this.#tiles, this.#placed, this.#upper, this.#roofed, this.#rocky, this.#hung, this.#actors, this.#figures, this.#waiting, this.#ground, this.#lying, this.#revealed, this.#before, this.#large, this.#news]) map.clear();
    this.#buildings.clear();
    this.#mason.materials?.forget();
    this.#levels.clear();
    this.#seen.clear();
    this.#figured = -Infinity;
    this.#sent.forget();
  }

  /** The tiles to draw of a level. */
  #shown(level: number): ReadonlyMap<number, Tile> | undefined {
    return this.shows(level) ? this.#state!.levels.get(level) : undefined;
  }

  /** How high people stand on a tile, above the plain of its level, in art pixels. */
  #height(level: number, x: number, y: number): number {
    const key = tileKey(x, y);
    const tile = this.#state?.levels.get(level)?.get(key);
    return tile ? this.#above(level, x, y, this.#based(level, key, tile, topOf(tile))) : this.#rest(level, key);
  }

  /** How high something is that stands on a tile, or on the front one of its tiles, above the plain of its level. */
  #above(level: number, x: number, y: number, { surface, lift }: Footing): number {
    return lift + frontOf((column, row) => this.#floor(level, surface, tileKey(column, row)), x, y);
  }

  /** Where a surface has no floor on a tile, the renderer does not know how high the ground below its level is. */
  #based(level: number, key: number, tile: Tile, { surface, lift }: Footing): Footing {
    return { surface, lift: floorsOf(tile)[surface] === undefined ? lift + this.#rest(level, key) : lift };
  }

  /** The height that the renderer knows of a tile's floor. */
  #floor(level: number, surface: number, key: number): number | undefined {
    const tile = this.#state?.levels.get(level)?.get(key);
    const floor = tile && floorsOf(tile)[surface];
    return floor === undefined ? undefined : this.#rest(level, key) + floor;
  }

  /** The surface of a tile that is a floor with a picture, at a height above the ground of the map. */
  #floorAt(level: number, key: number, height: number): number | undefined {
    const tile = this.#shown(level)?.get(key);
    const found = tile ? floorsOf(tile).findIndex((floor, sub) => floor !== undefined && Math.abs(this.#rest(level, key) + floor + level * STOREY - height) < 1
      && !this.#isEmpty(tile.objects.get(sub * LAYER_KINDS + LayerKind.FLOOR)!)) : -1;
    return found < 0 ? undefined : found;
  }

  /** Whether an object is a floor with an empty picture. */
  #isEmpty({ layer, face }: MapObject): boolean {
    return layer % LAYER_KINDS === LayerKind.FLOOR && (/^trans\./.test(this.#art.name(face)) || (this.#turf !== undefined && this.#art.name(face) === BLOCKED));
  }

  /** Whatever the height of a tile's objects depends on besides themselves. */
  #footing(level: number, key: number): string | undefined {
    const tile = this.#shown(level)?.get(key);
    return tile && `${this.#rest(level, key)} ${floorsOf(tile)} ${this.#lowered(tile)}`;
  }

  /** Storeys stand on the open ground below them, wherever the player is, so that a house keeps its shape on the stairs. */
  #rest(level: number, key: number): number {
    const { ground = 0 } = this.#state!;
    return level <= ground ? 0 : Math.max(0, this.#open(ground, key) ?? this.#guessed.get(key) ?? 0);
  }

  /** Remembers the open ground that an update shows, near the player. Returns the tiles where it is another now. */
  #learn({ state, changed }: MapUpdate, before: MapState | undefined): Set<number> {
    const { ground = 0, levels, player } = state;
    const learned = new Set<number>();
    const forget = (gone: (key: number) => boolean) => {
      for (const key of this.#seen.keys()) if (gone(key)) {
        this.#seen.delete(key);
        learned.add(key);
      }
    };
    const other = (before?.ground ?? 0) !== ground;
    if (other) forget(() => true);
    else if (before?.player.x !== player.x || before.player.y !== player.y) forget((key) => Math.max(Math.abs(tileX(key) - player.x), Math.abs(tileY(key) - player.y)) > KEPT);
    const tiles = levels.get(ground);
    for (const key of (other || !before?.levels.has(ground) ? tiles?.keys() : changed.get(ground)) ?? []) {
      const tile = tiles?.get(key);
      if (!tile || (tile.objects.size === 0 && tile.height === 0)) continue;
      const height = groundOf(tile);
      if (this.#seen.get(key) === height) continue;
      this.#seen.set(key, height);
      learned.add(key);
    }
    return learned;
  }

  /** How high the open ground is, if that is known. It does not show under a floor, but the whole map may tell it. */
  #open(ground: number, key: number): number | undefined {
    return this.#cover.height(ground, key) ?? this.#seen.get(key);
  }

  /** The ground below every storey where it is not known, from the nearest place that the building reaches; the higher one of two as near. */
  #guess({ ground = 0, levels }: MapState): Map<number, number> {
    const above = [...levels].flatMap(([level, tiles]) => (level > ground ? [tiles] : []));
    const unknown = new Set<number>();
    for (const tiles of above) for (const [key, { objects }] of tiles) if (objects.size > 0 && this.#open(ground, key) === undefined) unknown.add(key);
    const guessed = new Map<number, number>();
    // Mostly few tiles are unknown, so this begins with what is known around them.
    const around = new Map<number, number>();
    for (const key of unknown) for (const beside of besides(key)) {
      if (unknown.has(beside) || around.has(beside) || !above.some((tiles) => (tiles.get(beside)?.objects.size ?? 0) > 0)) continue;
      around.set(beside, this.#open(ground, beside)!);
    }
    const queue = [...around].sort(([, a], [, b]) => b - a);
    for (let next = 0; next < queue.length && unknown.size > 0; next += 1) {
      const [key, height] = queue[next]!;
      for (const beside of besides(key)) {
        if (!unknown.delete(beside)) continue;
        guessed.set(beside, height);
        queue.push([beside, height]);
      }
    }
    return guessed;
  }

  /** Tiles with larger or sunk objects near those whose ground moved: these go by the tiles before them, not only by the one that names them. */
  #lifted(dirty: ReadonlyMap<number, ReadonlySet<number>>): Map<number, Set<number>> {
    const all = new Map<number, Set<number>>();
    for (const [level, keys] of dirty) {
      const [tiles, drawn, found] = [this.#shown(level), this.#tiles.get(level), new Set<number>()];
      all.set(level, found);
      const large = this.#large.get(level);
      if (!tiles || !drawn || !large) continue;
      for (const key of keys) {
        if (this.#ground.get(level)?.get(key) === this.#footing(level, key)) continue;
        for (let dy = 0; dy < LARGEST; dy += 1) for (let dx = 0; dx < LARGEST; dx += 1) {
          const near = tileKey(tileX(key) - dx, tileY(key) - dy);
          if (large.has(near)) found.add(near);
        }
      }
    }
    return all;
  }

  /** Where a floor or a roof came or went, also one that is not drawn or went with its level: the light on top of the walls below goes by that. */
  #covers({ state, reset, changed }: MapUpdate, before: MapState | undefined): Map<number, Set<number>> {
    const found = new Map<number, Set<number>>();
    // With all of a map, every wall is drawn anyway.
    if (reset || !before) return found;
    const over = ({ levels }: MapState, level: number, key: number) => ((levels.get(level)?.get(key)?.occluder.bits ?? 0) & COVERS) !== 0;
    for (const level of new Set([...before.levels.keys(), ...state.levels.keys()])) {
      const [old, now] = [before.levels.get(level), state.levels.get(level)];
      const keys = [...(old && now ? changed.get(level) ?? [] : (old ?? now)!.keys())].filter((key) => over(before, level, key) !== over(state, level, key));
      if (keys.length > 0) found.set(level, new Set(keys));
    }
    return found;
  }

  /** `covers` are tiles where what covers the storey below came or went. */
  #draw(changed: ReadonlyMap<number, ReadonlySet<number>>, now: number, again = false, atOnce = false, covers: ReadonlyMap<number, ReadonlySet<number>> = new Map()): void {
    const state = this.#state!;
    const lifted = this.#lifted(changed);
    const dirty = new Map([...changed].map(([level, keys]) => [level, new Set([...keys, ...lifted.get(level)!])]));
    const loose: Loose = new Map();
    const lost: Lost[] = [];
    const redraw: [number, number, Tile | undefined][] = [];
    /** Where something came or went that others go on from. */
    const joins = new Map([...dirty.keys()].map((level) => [level, new Set<number>()]));
    /** Where a floor or a roof did, which the walls below may end at. */
    const floors = new Map([...dirty.keys(), ...covers.keys()].map((level) => [level, new Set(covers.get(level))]));
    for (const [level, keys] of dirty) {
      const tiles = this.#shown(level);
      if (level !== 0 && state.levels.has(level) && !this.#levels.has(level)) this.#world.setLevel(level, { elevation: level * STOREY });
      if (state.levels.has(level)) this.#levels.add(level);
      const drawn = this.#tiles.get(level);
      for (const key of keys) {
        const tile = tiles?.get(key);
        const ground = this.#footing(level, key);
        const moved = this.#ground.get(level)?.get(key) !== ground;
        // Also a floor whose picture never came.
        if (moved) floors.get(level)!.add(key);
        for (const [layer, id] of drawn?.get(key) ?? []) {
          const object = tile?.objects.get(layer);
          const placed = this.#placed.get(id)!;
          if (object === placed.object && !moved && !again && !(lifted.get(level)!.has(key) && (object.part !== undefined || this.#isSunk(level, key, tile!, object)))) continue;
          drawn!.get(key)!.delete(layer);
          if (this.#isJoined(id, placed.object)) joins.get(level)!.add(key);
          this.#placed.delete(id);
          this.#lying.delete(id);
          this.#conceal(id);
          const who = this.#identify(placed.object, placed.level, placed.x, placed.y);
          const actor = who === undefined ? undefined : this.#actors.get(who);
          if (actor?.id === id) loose.set(who!, { actor, object: placed.object });
          // What is cut into pieces goes at once: they would show through each other. So does ground, as its floor may be gone.
          else if (isItem(placed.object) && this.#world.get(id)?.anchor !== 'ground' && !this.#upper.has(id) && !this.#buildings.has(id)) lost.push({ id, spot: spotOf(level, key, placed.object), object: placed.object });
          else this.#remove(id);
        }
        if (drawn?.get(key)?.size === 0) drawn.delete(key);
        const heights = this.#ground.get(level) ?? new Map<number, string>();
        this.#ground.set(level, heights);
        if (ground === undefined) heights.delete(key);
        else heights.set(key, ground);
        redraw.push([level, key, tile]);
      }
    }
    for (const [level, key, tile] of redraw) {
      for (const object of tile?.objects.values() ?? []) {
        if (this.#tiles.get(level)?.get(key)?.has(object.layer)) continue;
        this.#put(level, key, tile!, object, loose, lost, now, atOnce);
        const id = this.#tiles.get(level)?.get(key)?.get(object.layer);
        if (id !== undefined && this.#isJoined(id, object)) joins.get(level)!.add(key);
        if (object.layer % LAYER_KINDS === LayerKind.FLOOR) floors.get(level)!.add(key);
      }
      // What hangs there goes by all of the tile's walls, also those that have no picture.
      for (const id of this.#tiles.get(level)?.get(key)?.values() ?? []) if (this.#hung.has(id)) joins.get(level)!.add(key);
    }
    for (const { id, spot, object } of lost) this.#fades.leave(`${spot} ${object.face}`, id, now);
    for (const [who, { actor }] of loose) {
      if (who === 'self') this.#remove(actor.id);
      else this.#fades.leave(who, actor.id, now);
      if (this.#actors.get(who) === actor) this.#actors.delete(who);
    }
    this.#join(joins, floors);
    if (this.#turf) for (const [level, keys] of dirty) this.#turf.mark(level, keys);
    for (const level of dirty.keys()) {
      if (state.levels.has(level)) continue;
      this.#tiles.delete(level);
      this.#ground.delete(level);
      this.#large.delete(level);
    }
  }

  /** Whether an object looks as what is around it lets it, or the other way round. */
  #isJoined(id: number, { layer, roof, door }: MapObject): boolean {
    return roof === true || door === true || layer % LAYER_KINDS === LayerKind.WALL || this.#buildings.has(id) || this.#roofed.has(id) || this.#rocky.has(id) || this.#hung.has(id);
  }

  /** Creatures keep their identity from tile to tile; the player's own has none on the wire. */
  #identify(object: MapObject, level: number, x: number, y: number): string | undefined {
    if (object.layer % LAYER_KINDS !== LayerKind.LIVING) return undefined;
    if (object.target) return `${object.target.id}`;
    return this.#own?.object === object || this.#isOwn(object, level, x, y) ? 'self' : undefined;
  }

  #own: { object: MapObject } | undefined;

  #isOwn(object: MapObject, level: number, x: number, y: number): boolean {
    const player = this.#state!.player;
    const own = level === player.level && x === player.x && y === player.y && Math.floor(object.layer / LAYER_KINDS) === player.subLayer;
    if (own) this.#own = { object };
    return own;
  }

  #ownEmitter() { return this.#own?.object.emitter; }

  /** Prepares a wall or a roof whose piece is known; how it looks depends on its neighbours. */
  #build(level: number, key: number, tile: Tile, object: MapObject): boolean {
    const shape = this.#buildings.shape(object);
    const roof = isRoof(object) ? this.#roof(object) : undefined;
    const rock = !shape && !roof && isPlain(object) ? rockOf(this.#buildings.kind(object)) : undefined;
    if (!shape && !roof && !rock) return false;
    // Blocks that lie in the ground are cut off there as pictures.
    if (shape && !('thickness' in shape) && this.#isSunk(level, key, tile, object)) return false;
    if (shape ? !this.#buildings.ready(shape) : roof && !this.#mason.ready({ ...roof, cap: 'none' })) {
      this.#wait(level, key);
      return false;
    }
    this.#art.get(object.face); // The small map takes its colour from the picture.
    const subLayer = Math.floor(object.layer / LAYER_KINDS);
    const bottom = (shape && 'bottom' in shape && shape.bottom) || 0;
    const above = floorOf(tile, subLayer) + (object.height ?? 0) + bottom;
    const foot = this.#rest(level, key) + above + level * STOREY;
    const { surface, lift } = bottom > 0 ? this.#based(level, key, tile, footingOfEnd(tile, above)) : this.#footingOf(level, key, tile, object);
    const id = this.#next++;
    const rest: WorldObjectInput = {
      id, level, surface, tile: [tileX(key), tileY(key)], anchor: 'standing', rank: object.layer % LAYER_KINDS, subLayer: subLayer * 2, z: lift, ...(object.align && { offset: [object.align, 0] }),
    };
    const up = shape && 'thickness' in shape ? this.#roadOver(level, tile, key, surface, lift) : Infinity;
    const over = up < (shape ? heightOf(shape, object) : 0) ? { id: this.#next++, up } : undefined;
    // What stands below ends along the front edges of a tile, but the cut front of a tower ends before them, and it would show inside.
    if (shape) this.#buildings.add(id, shape, object, foot, { ...rest, ...(object.roof && !('without' in shape && shape.without === 'front') && { overhead: true }) }, over);
    else if (rock) this.#rocky.set(id, { rock, foot, rest });
    else this.#roofed.set(id, { roof: roof!, foot, rest: { ...rest, overhead: true } });
    const placed = { id, level, x: tileX(key), y: tileY(key), object };
    this.#placed.set(id, placed);
    if (over) {
      this.#placed.set(over.id, placed);
      this.#upper.set(id, [over.id]);
    }
    const layers = this.#tiles.get(level) ?? new Map<number, Map<number, number>>();
    this.#tiles.set(level, layers);
    layers.set(key, (layers.get(key) ?? new Map<number, number>()).set(object.layer, id));
    return true;
  }

  /** What an object is as a piece of roof, if there is a picture for that. */
  #roof(object: MapObject): Roof | undefined {
    const roof = roofOf(this.#buildings.kind(object));
    return roof && this.#mason.makes({ ...roof, cap: 'none' }) ? roof : undefined;
  }

  /** The name of an object's first picture. */
  #name(object: MapObject): string {
    const face = object.animated ? framesOf(this.#animations[object.face], object.animated.direction, object.animated.flags)[0] : object.face;
    return face === undefined ? '' : this.#art.name(face);
  }

  /** What is drawn on a tile. */
  #on(level: number, x: number, y: number): Iterable<number> { return this.#tiles.get(level)?.get(tileKey(x, y))?.values() ?? []; }

  /** The piece of the same roof on a tile, or what else belongs to a roof there, and how much higher its foot is. */
  #roofAt({ foot, roof }: Roofed, level: number, x: number, y: number): { readonly fall: Fall; readonly above: number } | undefined {
    let nearest: { fall: Fall; above: number } | undefined;
    let picture = false;
    for (const id of this.#tiles.get(level)?.get(tileKey(x, y))?.values() ?? []) {
      const found = this.#roofed.get(id);
      if (!found) picture ||= this.#placed.get(id)!.object.roof === true;
      else if (heightOfRoof(found.roof) === heightOfRoof(roof)) {
        const above = found.foot - foot;
        if (Math.abs(above) <= UNEVEN && !(nearest && Math.abs(nearest.above) <= Math.abs(above))) nearest = { fall: found.roof.fall, above };
      }
    }
    return nearest ?? (picture ? { fall: 'picture', above: 0 } : undefined);
  }

  /** Draws all walls and roofs anew, for their pictures now have another size. */
  #renew(): void {
    this.#buildings.renew();
    for (const roofed of this.#roofed.values()) delete roofed.around;
    const all = new Map<number, Set<number>>();
    for (const [id, { level, x, y }] of this.#placed) if (this.#buildings.has(id) || this.#roofed.has(id)) all.set(level, (all.get(level) ?? new Set<number>()).add(tileKey(x, y)));
    this.#join(all);
  }

  /** Draws the walls and roofs on these tiles, those that end there, and the walls below these floors. */
  #join(changed: ReadonlyMap<number, ReadonlySet<number>>, floors: ReadonlyMap<number, ReadonlySet<number>> = new Map()): void {
    // A wall also looks as what stands on it lets it, and is darker at its foot if it stands on none.
    const all = new Map<number, Set<number>>();
    const on = (level: number) => {
      const around = all.get(level) ?? new Set<number>();
      all.set(level, around);
      return around;
    };
    for (const [level, keys] of changed) for (const key of keys) {
      on(level + 1).add(key);
      for (const around of [on(level), on(level - 1)]) for (const [dx, dy] of AROUND) around.add(tileKey(tileX(key) + dx, tileY(key) + dy));
    }
    for (const [level, keys] of floors) if (this.#tiles.has(level - 1)) for (const key of keys) {
      for (const [dx, dy] of AROUND) on(level - 1).add(tileKey(tileX(key) + dx, tileY(key) + dy));
    }
    for (const [level, around] of all) {
      for (const key of around) {
        const [x, y] = [tileX(key), tileY(key)];
        this.#buildings.join(level, x, y);
        for (const id of this.#tiles.get(level)?.get(key)?.values() ?? []) {
          const roofed = this.#roofed.get(id);
          if (roofed) this.#roofOver(roofed, level, x, y);
          const rocky = this.#rocky.get(id);
          if (rocky) this.#carve(rocky, level, x, y);
          const { object } = this.#placed.get(id)!;
          const wall = object.door && isDoor(this.#name(object)) ? this.#buildings.frame(id, this.#name(object), this.#world.get(id)?.surface ?? 0, level, x, y) : undefined;
          const hung = this.#hung.get(id);
          if (hung) this.#hang(hung, object.door ? wall ? [wall] : [] : this.#buildings.pieces(this.#state!.levels.get(level)!.get(key)!) ?? []);
        }
      }
    }
  }

  /** The rock that stands on about the same foot on a tile, and how much higher that is. */
  #rockAt({ foot }: Rocky, level: number, x: number, y: number): { readonly rock: Rock; readonly above: number } | undefined {
    let nearest: { rock: Rock; above: number } | undefined;
    for (const id of this.#tiles.get(level)?.get(tileKey(x, y))?.values() ?? []) {
      const found = this.#rocky.get(id);
      const above = found ? found.foot - foot : Infinity;
      if (found && Math.abs(above) <= UNEVEN && !(nearest && Math.abs(nearest.above) <= Math.abs(above))) nearest = { rock: found.rock, above };
    }
    return nearest;
  }

  /** Draws a piece of rock as it goes on around it. */
  #carve(rocky: Rocky, level: number, x: number, y: number): void {
    const near = AROUND.map(([dx, dy]) => this.#rockAt(rocky, level, x + dx, y + dy));
    const around = near.map((each) => (each ? `${each.rock.join('')} ${each.above}` : '')).join();
    if (rocky.around === around) return;
    rocky.around = around;
    const at = (dx: number, dy: number) => near[(dy + 1) * 3 + dx + 1];
    this.#world.put({ ...rocky.rest, ...this.#quarry.rock(rocky.rock, x, y, (dx, dy) => at(dx, dy)?.rock, (dx, dy) => at(dx, dy)?.above ?? 0) });
  }

  /** Draws a piece of roof as it goes on around it. */
  #roofOver(roofed: Roofed, level: number, x: number, y: number): void {
    const near = AROUND.map(([dx, dy]) => this.#roofAt(roofed, level, x + dx, y + dy));
    const around = near.map((each) => (each ? `${each.fall} ${each.above}` : '')).join();
    if (roofed.around === around) return;
    roofed.around = around;
    const at = (dx: number, dy: number) => near[(dy + 1) * 3 + dx + 1];
    this.#world.put({ ...roofed.rest, faces: this.#roofer.faces(roofed.roof, x, y, (dx, dy) => at(dx, dy)?.fall, (dx, dy) => at(dx, dy)?.above ?? 0) });
  }

  /** Shows what hangs on a wall in the light before it. */
  #hang(hung: { readonly input: WorldObjectInput; text: string }, pieces: readonly Piece[]): void {
    const { texture, frame, pivot, scale, ...rest } = hung.input;
    const faces = hang(pieces, texture as Sprite['texture'], frame!, pivot!, scale);
    const text = faces.map(({ lightTile }) => lightTile!.join()).join(' ');
    if (text === hung.text) return;
    hung.text = text;
    this.#world.put(faces.length > 0 ? { ...rest, faces } : hung.input);
  }

  #put(level: number, key: number, tile: Tile, object: MapObject, loose: Loose, lost: Lost[], now: number, atOnce: boolean): void {
    if (object.face === 0) return; // Another part carries the picture.
    // An empty picture that marks a floor nobody sees. What stands below would end at it.
    if (this.#isEmpty(object) || this.#turf?.takes(tile, object)) return;
    if (!object.animated && this.#sheets?.list.isNothing(this.#art.name(object.face))) {
      // Until all sheets are there, nobody knows whether the old one stays.
      this.#sheets.rest();
      if (this.#sheets.pending > 0) this.#wait(level, key);
      if (!this.#sheets.isBroken) return;
    }
    if (this.#stage?.isOn && this.#spell(object)) return;
    if (this.#build(level, key, tile, object)) return;
    const frames = object.animated
      ? framesOf(this.#animations[object.face], object.animated.direction, object.animated.flags) : [object.face];
    const kind = object.layer % LAYER_KINDS;
    let footing = this.#footingOf(level, key, tile, object);
    const below = kind === LayerKind.LIVING || !(footing.lift > 0) ? 0 : this.#lowered(tile);
    if (below > 0 && isOnTable(this.#name(object)) && !this.#sheets!.instead(this.#name(object))?.lowers) footing = { ...footing, lift: Math.max(0, footing.lift - below) };
    const renewed = kind === LayerKind.LIVING ? undefined : this.#renewed(frames, level, key, footing.lift);
    if (renewed === 'loading') {
      this.#wait(level, key);
      return;
    }
    // The small map takes its colours from the old picture.
    const sprites = renewed ? (this.#art.get(object.animated ? frames[0]! : object.face), renewed.sprites) : this.#picturesOf(object);
    if (!renewed && !this.#people?.still(object) && frames.some((face) => this.#art.loading(face))) this.#wait(level, key);
    const shown = sprites.filter((sprite) => sprite !== undefined);
    const ready = shown.length > 0 && shown.length === sprites.length;
    const subLayer = Math.floor(object.layer / LAYER_KINDS);
    const shape = object.part === undefined ? undefined : SHAPES[object.part >> 4];
    if (object.part !== undefined || this.#isSunk(level, key, tile, object)) this.#large.set(level, (this.#large.get(level) ?? new Set<number>()).add(key));
    const box = shape ?? ONE;
    const foot = this.#foot(object, box);
    const first = firstTile(key, object);
    const [x, y] = [first[0] + foot.first[0], first[1] + foot.first[1]];
    const footprint = foot.size[0] * foot.size[1] > 1 ? foot.size : undefined;
    const { surface } = footing;
    // Tilewright adds the height of the tile the art stands on, its front one.
    const z = shape ? footing.lift + (this.#floor(level, surface, key) ?? 0) - (this.#floor(level, surface, tileKey(...frontTile([x, y], footprint))) ?? 0) : footing.lift;
    const living = kind === LayerKind.LIVING;
    const who = living ? this.#identify(object, level, tileX(key), tileY(key)) : undefined;
    const known = who === undefined ? undefined : loose.get(who)?.actor;
    // An actor whose new picture is still on its way walks on with the old one.
    if (!ready && !known) return;
    if (known) loose.delete(who!);
    const id = known?.id ?? this.#next++;
    const looks = ready && this.#input(level, surface, x, y, z, object, frames, shown, footprint, key, id, box, foot, renewed !== undefined);
    const lain = looks && renewed?.lies && z === 0 && looks.texture && !footprint && !object.align && !object.off && !object.zoom && !looks.rotation && !looks.glow ? this.#lain(looks, renewed.first) : undefined;
    const input = lain ? lain[0] : looks;
    if (input && !lain && input.anchor === 'ground' && this.#art.loading(object.face)) this.#wait(level, key);
    const whole = input && living ? this.#dressed(input, object, who === 'self') : input;
    const pieces = whole && shape && this.#split(whole, object, first, shape);
    if (pieces === 'loading') {
      this.#wait(level, key);
      return;
    }
    if (pieces) {
      if (pieces.length === 0) return;
      const placed = { id, level, x: tileX(key), y: tileY(key), object };
      pieces.forEach((piece) => {
        this.#world.put(piece);
        this.#placed.set(piece.id, placed);
      });
      this.#upper.set(id, pieces.slice(1).map((piece) => piece.id));
      this.#hold(level, key, object.layer, id);
      return;
    }
    const drawn = whole && !living && !object.double ? this.#cut(whole, level, x, y, renewed !== undefined) : whole;
    if (whole && !drawn) return;
    if (drawn) {
      const part = this.#shows(level, key, tile!, object, who, known !== undefined || atOnce, lost);
      this.#fades.put(who ?? '', drawn, lain ? 1 : part, now);
    }
    // Faces can have neither several pictures nor another size.
    if (drawn && (object.door ? isShut(this.#name(object)) : kind === LayerKind.EFFECT) && drawn.anchor === 'standing' && drawn.frame && !footprint && !object.double && !object.off && !renewed?.lies
      && !((drawn.scale && !renewed) || drawn.rotation || drawn.glow || drawn.showThrough || drawn.emissive || drawn.overhead)) this.#hung.set(id, { input: drawn, text: '' });
    const placed = { id, level, x: tileX(key), y: tileY(key), object };
    this.#placed.set(id, placed);
    if (renewed) this.#news.set(id, renewed.first);
    if (living) this.#hidden.add(id, who === 'self' ? 'own' : sideOf(object.target?.friend === false));
    if (drawn && drawn.anchor === 'standing' && isItem(object) && !object.exit) this.#lying.add(id);
    if (drawn && object.double && drawn.anchor === 'standing' && !living) {
      const upper = this.#next++;
      this.#world.put({ ...drawn, id: upper, z: drawn.z! + HALF_WALL, subLayer: subLayer * 2 + 1 });
      this.#placed.set(upper, placed);
      this.#upper.set(id, [upper]);
    }
    if (lain?.[1]) {
      this.#world.put(lain[1]);
      this.#placed.set(lain[1].id, placed);
      this.#upper.set(id, [lain[1].id]);
    }
    const parapet = drawn && !lain && kind === LayerKind.WALL && !shape && !object.double && this.#parapet(drawn, level, tile, key, this.#next);
    if (parapet) {
      this.#next += 1;
      this.#world.put(parapet);
      this.#placed.set(parapet.id, placed);
      this.#upper.set(id, [parapet.id]);
    }
    this.#hold(level, key, object.layer, id);
    if (who !== undefined) this.#walk(who, id, known, [x, y], object.off, this.#above(level, ...frontTile([x, y], footprint), { surface, lift: z }) + level * STOREY, object.align ?? 0, { surface, lift: z }, footprint, now);
  }

  /**
   * What people walk on, such as planks or the edge of a hole: ground, and whatever of it reaches over its tile, such as a rail, as an object of its own.
   * Whole, it would cut off the feet of whoever is on the tiles behind it. What is higher or lower than its floor, or beside its place, stands all the same.
   */
  #lain({ id, level = 0, surface = 0, tile, rank, subLayer = 0, alpha, emissive, pickable, ...rest }: WorldObjectInput, { kind, variant }: New): readonly [ground: WorldObjectInput, above?: WorldObjectInput] | undefined {
    const parts = this.#sheets!.laid(kind, variant, this.#mason.materials?.fine ? 2 : 1);
    if (!parts || this.#floor(level, surface, tileKey(...tile as [number, number])) === undefined) return undefined;
    const [both, { above }] = [{ level, surface, tile, ...(alpha !== undefined && { alpha }), ...(emissive && { emissive }), ...(pickable === false && { pickable }) }, parts];
    const ground: WorldObjectInput = { ...both, id, anchor: 'ground', picture: parts.pictures[Math.abs(tile[0]! + tile[1]!) % 2]!, rank: LayerKind.FLOOR_MASK, subLayer: subLayer + (rank === LayerKind.FLOOR ? 0 : 1) };
    return above ? [ground, { ...rest, ...both, id: this.#next++, rank: rank!, subLayer, texture: above.texture, frame: above.frame }] : [ground];
  }

  /** Draws a tile again once its art has arrived. */
  #wait(level: number, key: number): void {
    this.#waiting.set(level, (this.#waiting.get(level) ?? new Set<number>()).add(key));
  }

  /** Remembers what an object of a tile is drawn as. */
  #hold(level: number, key: number, layer: number, id: number): void {
    let layers = this.#tiles.get(level);
    if (layers === undefined) this.#tiles.set(level, (layers = new Map()));
    layers.set(key, (layers.get(key) ?? new Map<number, number>()).set(layer, id));
  }

  /** On which of its tiles an object stands: on all of them, except for trees, whose crown alone spreads over all. Their foot is in the middle. */
  #foot({ face, animated }: MapObject, box: readonly [number, number]): Part {
    if (box === ONE || animated || !/tree/.test(this.#art.name(face))) return { first: [0, 0], size: box };
    return { first: [1, 1], size: [Math.ceil(box[0] / 2), Math.ceil(box[1] / 2)] };
  }

  /**
   * What Tilewright cannot put in order as a whole: a mask over several tiles is ground, one picture for each, and a wide
   * bed is two narrow ones, so that whoever is on it is not under it. Undefined for anything else.
   */
  #split(whole: WorldObjectInput, object: MapObject, [x, y]: readonly [number, number], box: readonly [number, number]): readonly WorldObjectInput[] | 'loading' | undefined {
    if (whole.animation || !whole.pivot || whole.scale || whole.rotation || object.off) return undefined;
    const kind = object.layer % LAYER_KINDS;
    const [flat, bed] = [(kind === LayerKind.FLOOR || kind === LayerKind.FLOOR_MASK) && whole.z === 0 && !object.align, /^bed_/.test(this.#art.name(object.face)) && box[0] === 2 && box[1] === 2];
    if (!flat && !bed) return undefined;
    const parts: Part[] = flat ? Array.from({ length: box[0] * box[1] }, (_, at) => ({ first: [at % box[0], Math.floor(at / box[0])], size: [1, 1] }))
      : [0, 1].map((column) => ({ first: [column, 0], size: [1, 2] }));
    const pieces = this.#art.pieces(object.face, box, whole.pivot, parts);
    if (!pieces || pieces === 'loading') return pieces;
    const { level, surface, rank, subLayer, alpha, emissive, hides } = whole;
    // Of the front one of some tiles, on which Tilewright puts what stands on them.
    const floor = (tile: readonly [number, number], size: readonly [number, number]) => this.#floor(level!, surface!, tileKey(...frontTile(tile, size))) ?? 0;
    return pieces.flatMap((piece, at) => {
      const { first, size } = parts[at]!;
      const tile = [x + first[0], y + first[1]] as const;
      // Ground needs a height below it, which may not be known yet.
      if (!piece || (flat && this.#floor(level!, surface!, tileKey(...tile)) === undefined)) return [];
      const input = {
        id: whole.id, level: level!, surface: surface!, tile,
        // A bed reaches a little over the tiles beside its rear one, and walls stand there: it goes after them, but before people.
        ...(flat ? { rank: rank!, subLayer: subLayer! } : { rank: LayerKind.WALL, subLayer: subLayer! + 2 }),
        texture: piece.texture, frame: piece.frame, pivot: piece.pivot, ...(alpha !== undefined && { alpha }), ...(emissive && { emissive }),
      };
      return [flat ? { ...input, anchor: 'ground' as const } : { ...input, ...(hides === false && { hides }), anchor: 'standing' as const, footprint: size, underfoot: true, z: whole.z! + floor([x, y], box) - floor(tile, size), offset: whole.offset! }];
    }).map((piece, at) => (at === 0 ? piece : { ...piece, id: this.#next++ }));
  }

  /** Whether an object that stays where it is has its foot below its floor. */
  #isSunk(level: number, key: number, tile: Tile, object: MapObject): boolean {
    return object.layer % LAYER_KINDS !== LayerKind.LIVING && this.#footingOf(level, key, tile, object).lift < 0;
  }

  /**
   * A standing picture without what is below its floor, or nothing if nothing is left: the maps hide things in the ground or in the water,
   * some for their light alone. Tilewright covers no more than what the ground before it covers of anything that stands there.
   * Where that ground is lower or not known, as at the foot of a platform, the picture stays whole.
   */
  #cut(input: WorldObjectInput, level: number, x: number, y: number, isNew: boolean): WorldObjectInput | undefined {
    const { z = 0, surface = 0, animation, glow, scale: [, high] = [1, 1] } = input;
    const floor = this.#floor(level, surface, tileKey(x, y));
    if (z >= 0 || floor === undefined || input.anchor !== 'standing' || input.footprint || (input.scale && !isNew) || input.rotation) return input;
    if ([[1, 0], [0, 1], [1, 1]].some(([dx, dy]) => (this.#floor(level, surface, tileKey(x + dx!, y + dy!)) ?? -Infinity) < floor)) return input;
    const cut = (picture: Pick<WorldObjectInput, 'frame' | 'pivot'>) => {
      const [{ height, ...rest }, [right, down]] = [picture.frame!, picture.pivot!];
      return { frame: { ...rest, height: Math.min(height, Math.floor(down + z / high)) }, pivot: [right, down + z / high] as const };
    };
    const rows = Math.min(...(animation?.frames ?? [input]).map((each) => cut(each).frame.height));
    if (rows <= 0) return undefined;
    return {
      ...input, z: 0,
      // Tilewright takes no glow that is wider than a picture.
      ...(glow && { glow: { ...glow, radius: Math.min(glow.radius, rows) } }),
      ...(animation ? { animation: { ...animation, frames: animation.frames.map((each) => ({ ...each, ...cut(each) })) } } : cut(input)),
    } as WorldObjectInput;
  }

  /**
   * The part of a wall above the road over its own tile, such as the parapet of a bridge, or undefined if there is none. Tilewright ends
   * the wall at the road, so this part is drawn once more from there. It keeps its surface: what is on the road stands before it.
   * No map has such a wall that is animated, scaled, see-through or double; one would end at the road.
   */
  #parapet(input: WorldObjectInput, level: number, tile: Tile, key: number, id: number): WorldObjectInput | undefined {
    const { surface = 0, z = 0, frame, pivot } = input;
    if (input.anchor !== 'standing' || !frame || !pivot || input.scale || input.rotation || input.alpha !== undefined || input.glow) return undefined;
    const up = this.#roadOver(level, tile, key, surface, z);
    const height = pivot[1] - up;
    if (!(height > 0)) return undefined;
    return { ...input, id, z: z + up, frame: { ...frame, height: Math.min(frame.height, height) }, pivot: [pivot[0], height] };
  }

  /** How far above the foot of what stands on a surface the next road over its own tile is. */
  #roadOver(level: number, tile: Tile, key: number, surface: number, z: number): number {
    if (!isOver(tile, surface)) return Infinity;
    const foot = (this.#floor(level, surface, key) ?? 0) + z;
    return Math.min(...floorsOf(tile).flatMap((_, at) => (at > surface ? this.#floor(level, at, key) ?? [] : [])).filter((road) => road > foot)) - foot;
  }

  /** What an object stands on. A floor is a surface itself. */
  #footingOf(level: number, key: number, tile: Tile, { layer, height = 0 }: MapObject): Footing {
    const subLayer = Math.floor(layer / LAYER_KINDS);
    if (layer % LAYER_KINDS === LayerKind.FLOOR) return { surface: subLayer, lift: 0 };
    return this.#based(level, key, tile, footingOf(tile, subLayer, height));
  }

  /** How much of an object shows at first: all of it, unless it has just come into sight. */
  #shows(level: number, key: number, tile: Tile, object: MapObject, who: string | undefined, atOnce: boolean, lost: Lost[]): number {
    if (who !== undefined) {
      const part = this.#fades.recall(who);
      return atOnce || who === 'self' ? 1 : part;
    }
    if (!isItem(object)) return 1;
    // The server names things by their place only, so what lies where something lay takes its place.
    const spot = spotOf(level, key, object);
    const same = lost.findIndex((each) => each.spot === spot && each.object.face === object.face);
    const moved = (face: number) => [...tile.objects.values()].some((each) => each.face === face && isItem(each));
    const at = same >= 0 ? same : lost.findIndex((each) => each.spot === spot && each.object.layer === object.layer && !moved(each.object.face));
    const [before] = at >= 0 ? lost.splice(at, 1) : [];
    const ghost = this.#fades.recall(`${spot} ${object.face}`);
    if (!before) return atOnce ? 1 : ghost;
    const part = this.#fades.part(before.id);
    this.#remove(before.id);
    return part;
  }

  /** The same, with the picture of a new one of the people if it is somebody like that. */
  #dressed(input: WorldObjectInput, object: MapObject, isOwn: boolean): WorldObjectInput {
    return this.#people?.dress(input, object, isOwn, () => this.#old(object)) ?? input;
  }

  /** How an object looks. */
  #input(
    level: number, surface: number, x: number, y: number, z: number, object: MapObject, frames: readonly number[], shown: readonly Sprite[],
    footprint: readonly [number, number] | undefined, key: number, id: number, box: readonly [number, number], foot: Part, isNew: boolean,
  ): WorldObjectInput {
    const kind = object.layer % LAYER_KINDS;
    const subLayer = Math.floor(object.layer / LAYER_KINDS);
    const living = kind === LayerKind.LIVING;
    const zoom = sizeOf(object.zoom);
    const fines = (isNew ? shown : shown[0]!.fine ? [shown[0]!] : [])
      .map((sprite) => this.#fine(sprite.half && !(this.#mason.materials?.fine ?? false) ? sprite.half : sprite, zoom));
    const [fine] = fines;
    if (fine) shown = fines.map(({ sprite }) => sprite);
    const first = shown[0]!;
    const tile = this.#state!.levels.get(level)?.get(tileKey(x, y));
    const flat = (kind === LayerKind.FLOOR || kind === LayerKind.FLOOR_MASK) && z === 0 && tile !== undefined && floorsOf(tile)[surface] !== undefined && !footprint && !object.align && !object.off
      && !object.rotate && !object.zoom && !fine && first.frame.width <= TILE_WIDTH + 4 && first.frame.height <= FLAT
      // Boulders are no taller than bridges and reeds, but they are round and stand on a slope.
      && !/^rock/.test(this.#art.name(frames[0]!));
    let alpha = (object.alpha ?? 255) / 255;
    if (object.flags & (State.INVISIBLE | State.ETHEREAL)) alpha *= 0.5;
    const [right, down] = onScreen(...object.off ?? MIDDLE);
    const size = footprint ?? [1, 1];
    const [aside, below] = cornerOf(box, foot);
    const pivot = ({ frame }: Sprite, at = 0): readonly [number, number] => {
      if (fine) return fines[at]!.pivot;
      const [across, down] = pivotOf(frame, box, zoom, object.rotate);
      return [across + aside / (zoom?.[0] ?? 1), down + below / (zoom?.[1] ?? 1)];
    };
    const shadow = { height: Math.min(60, Math.max(...shown.map(({ frame }) => frame.height)) * 0.9), radius: 0.22 * Math.max(...size) };
    if (living) this.#shadows.set(id, shadow);
    const picture = flat ? this.#turf?.picture(object) : undefined;
    const least = Math.min(...shown.map(({ frame }) => Math.min(frame.width, frame.height)));
    return {
      id, level, surface, tile: [x, y], anchor: flat ? 'ground' : 'standing', rank: kind, subLayer: subLayer * 2,
      ...(picture !== undefined ? { picture } : shown.length === 1 ? { texture: first.texture, frame: first.frame, pivot: pivot(first) } : {
        animation: {
          frames: shown.map((sprite, at) => ({ texture: sprite.texture, frame: sprite.frame, pivot: pivot(sprite, at), millis: Math.max(1, object.animated!.speed) * TICK_MS })),
          ...(!living && { phaseMillis: (key * 7919) % 10_000 }),
        },
      }),
      ...(alpha < 1 && { alpha }),
      ...(kind !== LayerKind.LIVING && object.emitter && object.emitter.radius > 0 && { emissive: true }),
      ...(kind === LayerKind.EFFECT && { pickable: false }),
      // What stands below ends along the front edges of a tile, but the flat front of a tower ends before them, and it would show inside.
      ...(object.roof && !/^fwall_\w*d\./.test(this.#art.name(frames[0]!)) && { overhead: true }),
      ...(flat && /^water_/.test(this.#art.name(frames[0]!)) && { water: WATER }),
      ...(!flat && {
        z, offset: [right + (object.align ?? 0), down],
        ...(footprint && { footprint }),
        ...(!hides(object, this.#art.name(frames[0]!)) && { hides: false }),
        ...(fine ? { scale: fine.scale } : zoom && { scale: zoom }),
        // The game counts degrees anticlockwise, and Tilewright clockwise.
        ...(object.rotate && { rotation: -object.rotate }),
        ...(object.glow && /^[0-9a-f]{6}$/i.test(object.glow.color) && {
          glow: { color: [...hex(object.glow.color), 0.8], radius: Math.min(3, least / (fine ? first.fine!.detail : 1)), ...(object.glow.speed && { pulseMillis: object.glow.speed * TICK_MS }) },
        }),
        ...(living && {
          // Tilewright takes no more than half of the shorter side.
          contact: { radius: Math.min(0.3 * Math.max(...size), Math.min(...size) / 2), strength: 0.6 },
          ...(!(tile && isDeck(tile, surface)) && { shadow }),
        }),
      }),
    };
  }

  /**
   * How one of the new pictures of items stands on the middle of its tile. Other pictures have their pivot on the front corner of it as well.
   * Those that a map shrinks shrink towards that corner and the left edge of the tile, and the map puts them back where they belong.
   */
  #fine(sprite: Sprite, [wide, high]: readonly [number, number] = [1, 1]): { readonly sprite: Sprite; readonly pivot: readonly [number, number]; readonly scale: readonly [number, number] } {
    const { foot, detail } = sprite.fine!;
    return { sprite, pivot: [foot[0] + (TILE_WIDTH / 2) * detail * Math.max(0, 1 / wide - 1), foot[1] + (TILE_HEIGHT / 2) * detail * Math.min(1, 1 / high)], scale: [wide / detail, high / detail] };
  }

  #remove(id: number): void {
    this.#fades.forget(id);
    this.#news.delete(id);
    this.#world.remove(id);
    this.#buildings.remove(id);
    this.#roofed.delete(id);
    this.#rocky.delete(id);
    this.#hung.delete(id);
    this.#shadows.delete(id);
    for (const upper of this.#upper.get(id) ?? []) {
      this.#world.remove(upper);
      this.#placed.delete(upper);
    }
    this.#upper.delete(id);
  }

  #walk(who: string, id: number, known: Actor | undefined, tile: readonly [number, number], [dx, dy]: Off = MIDDLE, height: number, align: number, footing: Footing, size: Actor['size'], now: number): void {
    const to = { x: tile[0] + dx, y: tile[1] + dy, height };
    if (who === 'self' && this.#live) {
      this.#actors.set(who, { id, tile, from: this.#live, to: this.#live, start: now, duration: 1, stepped: now, pace: PACE_MS, settled: true, align, footing, size });
      return;
    }
    if (known === undefined || Math.max(Math.abs(known.to.x - to.x), Math.abs(known.to.y - to.y)) > STRIDE) {
      this.#actors.set(who, { id, tile, from: to, to, start: now, duration: 1, stepped: now, pace: PACE_MS, settled: true, align, footing, size });
      return;
    }
    known.tile = tile;
    known.align = align;
    known.footing = footing;
    known.size = size;
    known.settled = false;
    if (known.to.x !== to.x || known.to.y !== to.y || known.to.height !== to.height) {
      known.from = this.#at(known, now);
      known.to = to;
      known.start = now;
      const took = now - known.stepped;
      known.pace = took > 3 * PACE_MS ? PACE_MS : known.pace * 0.6 + Math.max(TICK_MS, took) * 0.4;
      // The server skips a tick now and then, so a step lasts longer than usual to have no pause then.
      known.duration = known.pace * 1.5;
      known.stepped = now;
    }
    this.#glide(known, now);
  }

  #at({ from, to, start, duration }: Actor, now: number): Point3 {
    const part = Math.max(0, Math.min(1, (now - start) / duration));
    const at = (a: number, b: number) => a + (b - a) * part;
    return { x: at(from.x, to.x), y: at(from.y, to.y), height: at(from.height, to.height) };
  }

  #glide(actor: Actor, now: number): void {
    const { x, y, height } = this.#at(actor, now);
    actor.settled = now >= actor.start + actor.duration;
    this.#people?.at(actor.id, x, y);
    const { to, tile: own, footing } = actor;
    // They change tiles halfway: earlier, they would be before what stands there; later, its ground would cover their feet.
    const near: readonly [number, number] = [Math.round(x), Math.round(y)];
    const there = actor.settled || (near[0] === own[0] && near[1] === own[1]);
    const tile = there ? own : near;
    const { level } = this.#placed.get(actor.id)!;
    const { surface, lift } = there ? { surface: footing.surface, lift: footing.lift + height - to.height } : this.#beside(level, tile, actor.size, height - level * STOREY);
    // On a slope they lean with it, and off a step they fall.
    const lean = Math.abs(actor.from.height - to.height) <= 2 * SLOPE ? lift - footing.lift : 0;
    this.#world.update(actor.id, { tile, level, surface, ...this.#stands({ x, y }, tile, { up: lift, lean }, actor.align), ...this.#shade(actor.id, level, tile, surface) });
  }

  /** What somebody between two tiles stands on: the surface nearest to them on the first of their tiles, measured from the front one. */
  #beside(level: number, tile: readonly [number, number], size: Actor['size'], height: number): Footing {
    const { surface } = this.#nearest(level, tile, height);
    return { surface, lift: height - this.#above(level, ...frontTile(tile, size), { surface, lift: 0 }) };
  }

  /** The surface of a tile that is the nearest to a height, and how far above it that is. */
  #nearest(level: number, [x, y]: readonly [number, number], height: number): Footing {
    const tile = this.#state!.levels.get(level)?.get(tileKey(x, y));
    let nearest: Footing | undefined;
    for (const [surface, floor] of (tile ? floorsOf(tile) : []).entries()) {
      if (floor === undefined) continue;
      const lift = height - this.#above(level, x, y, { surface, lift: 0 });
      if (!nearest || Math.abs(lift) <= Math.abs(nearest.lift)) nearest = { surface, lift };
    }
    return nearest ?? { surface: 0, lift: height };
  }

  /** Sends the heights and fog that changed. */
  #settings(): void {
    const state = this.#state!;
    const grid = this.#grid;
    for (const [level, tiles] of state.levels) {
      const part = grid.part(tiles);
      const place = [...part.origin, part.width];
      const heights = new Array<number | null>(part.width * part.height).fill(null);
      const fog = new Uint8Array(grid.size);
      const tall = new Uint8Array(grid.size);
      const decks = new Map<number, number[]>();
      for (const [key, tile] of tiles) {
        floorsOf(tile).forEach((floor, surface) => {
          if (floor === undefined || surface === 0) return;
          const keys = decks.get(surface);
          if (keys) keys.push(key);
          else decks.set(surface, [key]);
        });
        const at = grid.at(key);
        if (at < 0) continue;
        const [floor] = floorsOf(tile);
        if (floor !== undefined) heights[(tileY(key) - part.origin[1]) * part.width + tileX(key) - part.origin[0]] = this.#rest(level, key) + floor;
        if (tile.objects.size === 0) continue;
        this.#see(fog, at, key, tile);
        for (const layer of tile.objects.keys()) if (layer % LAYER_KINDS > LayerKind.FLOOR_MASK) tall[at] = 1;
      }
      const values = { ...part, values: heights };
      if (!this.#sent.changed(`${level}`, place, heights)) {
        // The same ground as before.
      } else if (level === 0) this.#world.setHeights(values);
      else this.#world.setLevel(level, { elevation: level * STOREY, heights: values });
      this.#lay(level, decks);
      // Open ground fades out where the known ends; trees, walls and upper floors do not.
      const spread = grid.spread(fog, part, 1, level === state.player.level && level <= (state.ground ?? 0) ? tall : undefined);
      if (this.#sent.changed(`fog ${level}`, place, spread)) this.#world.setFog(level, { ...part, tiles: spread });
    }
    for (const level of [...this.#levels]) {
      if (state.levels.has(level)) continue;
      this.#levels.delete(level);
      for (const surface of this.#surfaces.get(level) ?? []) {
        this.#world.setSurface(level, surface, null);
        this.#sent.forget(`${level} surface ${surface}`);
      }
      this.#surfaces.delete(level);
      this.#sent.forget(`${level}`);
      this.#sent.forget(`fog ${level}`);
      this.#world.setFog(level, null);
      if (level === 0) this.#world.setHeights({ origin: [0, 0], width: 0, height: 0, values: [] });
      else this.#world.setLevel(level, null);
    }
  }

  /** Sends the surfaces of a level over its own ground. One that has gone stays without any tiles, since something on it may still be fading out. */
  #lay(level: number, decks: ReadonlyMap<number, readonly number[]>): void {
    const known = this.#surfaces.get(level) ?? new Set<number>();
    if (decks.size > 0) this.#surfaces.set(level, known);
    for (const surface of decks.keys()) known.add(surface);
    for (const surface of known) {
      const keys = decks.get(surface) ?? [];
      const [[left, width], [top, height]] = [extent(keys.map(tileX)), extent(keys.map(tileY))];
      const values = new Array<number | null>(width * height).fill(null);
      for (const key of keys) values[(tileY(key) - top) * width + tileX(key) - left] = this.#floor(level, surface, key)!;
      if (this.#sent.changed(`${level} surface ${surface}`, [left, top, width], values)) this.#world.setSurface(level, surface, { origin: [left, top], width, height, values });
    }
  }

  /**
   * What is known shows, and the round fog dims what is far away; only what was never seen is dark.
   * A larger object shows with any part known, so all of its tiles count, except for a tree, which shows once the foot of its trunk is known.
   */
  #see(fog: Uint8Array, at: number, key: number, tile: Tile): void {
    fog[at] = KNOWN;
    for (const object of tile.objects.values()) {
      const shape = object.part === undefined || object.face === 0 ? undefined : SHAPES[object.part >> 4];
      if (!shape) continue;
      const part = object.part! & 15;
      const front = this.#grid.at(tileKey(tileX(key) - (part % shape[0]) + shape[0] - 1, tileY(key) - Math.floor(part / shape[0]) + shape[1] - 1));
      if (front >= 0) fog[front] = KNOWN;
    }
  }
}

/** The eight tiles around one. */
function besides(key: number): number[] {
  const [x, y] = [tileX(key), tileY(key)];
  return [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]].map(([dx, dy]) => tileKey(x + dx!, y + dy!));
}

/** The lowest of some whole numbers, and how many there are from it to the highest. */
function extent(values: readonly number[]): readonly [number, number] {
  const [low, high] = values.reduce(([low, high], value) => [Math.min(low, value), Math.max(high, value)], [Infinity, -Infinity]);
  return low > high ? [0, 0] : [low, high - low + 1];
}
/** The front tile of those that a larger object covers from its first one on. */
const frontTile = ([x, y]: readonly [number, number], [across, down]: readonly [number, number] = [1, 1]): readonly [number, number] => [x + across - 1, y + down - 1];

/** Whether another floor of a tile is over a surface. */
const isOver = (tile: Tile, surface: number): boolean => floorsOf(tile).some((floor, at) => floor !== undefined && at > surface);

/** The first tile of an object, on which its picture stands; the wire names it on any that is in sight. */
function firstTile(key: number, { part }: MapObject): readonly [number, number] {
  const shape = part === undefined ? undefined : SHAPES[part >> 4];
  if (!shape) return [tileX(key), tileY(key)];
  return [tileX(key) - ((part! & 15) % shape[0]), tileY(key) - Math.floor((part! & 15) / shape[0])];
}
/** How much larger something is than its picture. Below 0 it is mirrored, which Tilewright cannot do yet, so only the size counts. */
const sizeOf = (zoom: MapObject['zoom']): readonly [number, number] | undefined =>
  zoom?.map((percent) => (percent === 0 ? 1 : Math.min(MAXIMUM_SCALE, Math.abs(percent) / 100))) as [number, number] | undefined;
/** The picture of an object, or the first of several. */
const pictureOf = ({ frame, pivot, animation }: WorldObjectInput) => (frame ? { frame, pivot } : animation?.frames[0]);
const sideOf = (isEnemy: boolean): Side => (isEnemy ? 'enemy' : 'other');
const spotOf = (level: number, key: number, object: MapObject) => `${level} ${firstTile(key, object)}`;

const hex = (color: string): [number, number, number] =>
  [0, 2, 4].map((at) => parseInt(color.slice(at, at + 2), 16) / 255) as [number, number, number];
