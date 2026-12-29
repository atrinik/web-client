import { Thing_Body, Thing_Kind, Tile_Door, UNITS_PER_TILE, Act_Kind, Hit_Result, type Arrived, type Chunk, type Fight, type Pieces as List, type Positions, type Shot, type Sight } from '@atrinik/play-protocol';
import { BOW_MS } from '../assets/looks.ts';
import { Cover, type Structured } from '../world/cover.ts';
import { STOREY, TILE_HEIGHT, TILE_WIDTH } from '../world/grid.ts';
import { LayerKind, MAXIMUM_DEPTH, tileKey, type Level, type MapInfo, type MapObject, type Hit, type MapState, type MapUpdate, type Tile } from '../world/map.ts';
import { OWN_SIGN, type Sign } from '../world/signs.ts';
import type { Posture } from '../world/poses.ts';
import { SHELTERED, type Heard, type Outside, type Strain, type Today } from '../play/outside.ts';
import type { Climes } from '../world/magic/skies.ts';
import type { SkyTime } from '../world/sky.ts';
import type { Sight as Reach } from '../world/mist.ts';
import type { Figure, Flash, Live, WorldSource } from '../world/source.ts';
import { Atlas, showsFrom, type Cell } from './atlas.ts';
import { aimOf, drawing, looses, REST, lowered } from './bow.ts';
import { Climate } from './climate.ts';
import { Flights } from './flights.ts';
import { gearAfter, gearOf } from './gear.ts';
import { Finds, type Found } from './found.ts';
import { isSameLook, Others, SPEED, type Being, type Look, type Shown } from './others.ts';
import { AtrinikMagic, type Company } from './magic.ts';
import type { Pack } from './pack.ts';
import type { Pieces } from './pieces.ts';
import { Standstill } from './standstill.ts';
import { poseOf, type Sitting } from './rest.ts';
import { clear, remembered, SIGHT } from './sight.ts';
import { eighth, tileOf, Walk, type Direction, type Floor, type Spot } from './walk.ts';
import type { Walkable } from './way.ts';

/** How wide the round view is, as in Classic's. */
const VIEW = 25;
/** How far around the player the world is drawn, in tiles. `Grid` must reach that far. */
export const REACH = 30;
/** What lies this near may change the picture: a roof there still throws its shadow. It is waited for at first. */
const NEAR = 48;
/** How much more than the screen is drawn: what is there throws shadows and light into it. The small map needs some of it as well. */
const MARGIN = 8;
const LEAST = 24;
/** How many tiles the middle of what is drawn may be behind the player, along each axis. */
const LAG = 1;
/** How many tiles down the screen one level is further up. */
const RISE = (2 * STOREY) / TILE_HEIGHT;
/** For a player of whom the server gives no picture. */
const STAND_IN = 'human_male';
/** For how many eighths of a second each picture of a player or a creature shows. The server does not say; nearly all creatures are drawn for this. */
const [PLAYER_PACE, CREATURE_PACE] = [1, 4];
/** The facing that leads along x and y. */
export const facingOf = (x: number, y: number): number => Math.round((Math.atan2(x, -y) / (2 * Math.PI)) * 256) & 255;

const EMPTY: Tile = { height: 0, fog: false, light: [0], local: [0], occluder: { bits: 0, sides: 0, down: 0 }, objects: new Map() };
const hex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/** Where the pieces come from. */
export type Stock = Pick<Pieces, 'want' | 'get' | 'settled' | 'all' | 'adopt' | 'stop'>;

/** The tile that the player is drawn on. */
interface Place { readonly level: number; readonly x: number; readonly y: number }
/** The walking pictures of an animation, and those of a strike. */
const [MOVING, ATTACKING] = [1, 2];
/** An eighth of a second, which the pace counts in. */
const EIGHTH_MS = 125;
/** A strike shows for as long as its pictures take, but no shorter or longer than this. */
const [BRIEF_MS, LONG_MS] = [250, 750];
/** Whoever dies and leaves nothing lies there until so long after, if there are pictures of that. The longest fall, that of people, takes 2.7 seconds, and
 *  its pictures may come a little late. */
const FALLEN_MS = 3500;
/** The number of a spell that was cast then. */
const spellAt = (now: number): number => Math.max(1, Math.round(now));
/** Without pictures of one, whoever strikes jumps forward so far, in tiles. */
const LUNGE = 0.3;
const [CALM, STRIKING] = [{ striking: false, x: 0, y: 0 }, { striking: true, x: 0, y: 0 }];
/** The player looks at whom they strike when they are this near, in tiles. */
const FACING = 2;

/** What the world takes from the connection. */
export interface Link {
  /** The server knows the same rule for walking. Without it the character only goes where the server puts it. */
  readonly walks: boolean;
  /** The number of the last step on this connection, if the player was in the world before. */
  readonly steps?: number;
  now(): number;
  send(last: number, steps: readonly Direction[]): void;
}
/** The player whose character it is. */
export interface Player {
  /** Where to go from here. */
  want(at: Spot): Direction | undefined;
  /** A door stays closed to the player. */
  locked(level: number, x: number, y: number): void;
  /** The player was taken to another place. */
  jumped(): void;
  /** The player looks different. */
  looks?(): void;
  /** Other things than before are within reach. */
  reaches(found: readonly Found[]): void;
  /** Those in sight are others now, or look different. */
  saw?(): void;
  /** A hit has made the character stand up. */
  knocked?(): void;
  /** Whom the character strikes, if anybody. */
  readonly foe?: number | undefined;
  /** The own health, in percent. */
  readonly health?: number | undefined;
  /** The weather may have changed what it does to the character. Asked now and then while the world is drawn. */
  feels?(): void;
}
const ALONE: Link = { walks: true, now: () => performance.now(), send() {} };

/**
 * The world as its pieces and the server's messages make it, in the plane's own
 * coordinates. Only what the player has seen shows, or what one sees from outdoors:
 * rooms never entered stay dark, although their pieces are here.
 */
export class World implements WorldSource, Outside {
  readonly cover: Cover;
  /** The calendar and the weather. */
  readonly climate = new Climate();
  /** How much of the sky is covered where the player is, and when that was worked out. */
  #clouds: { covered: number; at: number } | undefined;
  /** Nothing has to be told at once: the view asks often enough. */
  shows: WorldSource['shows'];
  /** Told whenever there is another picture of the world. */
  changed: ((state: MapState) => void) | undefined;
  /** The world can be seen, with all of its pieces near the player. */
  readonly ready: Promise<void>;
  #isReady!: () => void;
  readonly #pieces: Stock;
  #atlas = new Atlas(32);
  #pack: Pack | undefined;
  #plane = '';
  #generation = 0;
  /** The number of the player's character. */
  #id = 0;
  #at: Place | undefined;
  #facing = 128;
  #moving = false;
  #striking = false;
  readonly walk: Walk;
  readonly #link: Link;
  player: Player | undefined;
  #walking: Arrived['walking'];
  readonly #others = new Others();
  readonly #flights = new Flights();
  readonly magic = new AtrinikMagic(this.#company());
  /** Whom the player's fights have hurt in this tick of the server. */
  #wounded: { readonly tick: number; readonly who: Set<number> } = { tick: 0, who: new Set() };
  /** Those who were drawn last, and how. */
  #met: ReadonlyMap<number, { readonly look: Look; readonly direction: number; readonly flags: number; readonly shoots: boolean; readonly aims: MapObject['aims']; readonly casts: number; readonly hurts: boolean; readonly object: MapObject }> = new Map();
  /** Where the dead lie that can be opened, and as whom the scene knows them. */
  readonly #laid = new Map<number, Pick<Shown, 'key' | 'x' | 'y'>>();
  /** Those who have just died and leave nothing to open, as they were drawn last. */
  #fallen: (Pick<Shown, 'key' | 'level' | 'x' | 'y'> & { readonly object: MapObject; readonly since: number })[] = [];
  /** Whose picture it is. */
  readonly #ids = new WeakMap<MapObject, number>();
  /** Who of those that show can be talked to. */
  #talkers: number[] = [];
  /** What was said a moment ago, and until when it shows. */
  readonly #said = new Map<number, { readonly words: string; readonly until: number }>();
  /** When the player's character struck last, and whether that was a spell. */
  #struck = -Infinity;
  #casts = false;
  /** Whether it knows any spells. */
  knowsSpells: () => boolean = () => false;
  /** And when it shot. */
  shot = -Infinity;
  /** Whether it draws a bow, and what shows of that. */
  #draws = REST;
  /** Whoever draws, shoots or casts does not walk meanwhile. */
  readonly still = new Standstill();
  /** Where the player wanted to shoot or cast last. A bow is only drawn after that. */
  #aimed: { readonly facing: number } | { readonly id: number } | undefined;
  #aims: MapObject['aims'];
  /** Since when the player's character sits; missing while it stands. */
  #sitting: Sitting | undefined;
  /** The ticks in which it last stood up and was last hurt, until both are known. */
  #stood = -1;
  #hurt = -1;
  /** What can be taken or opened. */
  readonly finds = new Finds();
  /** Counts the changes of doors and of other things that can be in the way. */
  #solids = 0;
  /** What is within reach, and where the player and how the things were when that was found out. */
  #reached: { readonly found: readonly Found[]; readonly version: string; readonly at: Spot } | undefined;
  /** What else stops people, by its number. */
  readonly #bodies = new Map<number, { readonly level: number; readonly x: number; readonly y: number; readonly body: 'square' | 'round' }>();
  /** Where the player was drawn before being taken away, until the new place shows. */
  #held: Live | undefined;
  #drawn: Live | undefined;
  #own: MapObject | undefined;
  #ownLook = NOBODY;
  #ownTile: { readonly under: Tile; readonly own: MapObject; readonly tile: Tile } | undefined;
  #state: MapState | undefined;
  /** What was seen of each plane since the page was opened, by level. */
  #explored = new Map<string, Map<number, Set<number>>>();
  /** The tiles in sight on the player's level. */
  #sight: ReadonlySet<number> = new Set();
  #lookedFrom = '';
  /** Where fog hides something, as `Climate.hiding` has it, and when the weather was last asked. */
  #hiding = '';
  #felt = -Infinity;
  /** Changes of the roofs: the version of the atlas that the last picture was made from. */
  #version = -1;
  /** And of the doors. */
  #doors = 0;
  #dirty = false;
  #stopped = false;
  /** The player sees nothing yet. */
  #dark = false;
  /** The place is new, and its pieces are on their way. */
  #waiting = true;
  /** The middle of the tiles that are drawn. It follows the player a frame or two later: the new tiles are far off the screen. */
  #middle: { readonly level: number; readonly x: number; readonly y: number } | undefined;
  #across = 2 * REACH;
  #down = 2 * REACH;

  constructor(pieces: Stock, link = ALONE) {
    this.#pieces = pieces;
    this.#link = link;
    const floor: Floor = {
      ground: (level) => (x, y) => this.#atlas.walk(level, x, y),
      waits: ({ level, ...at }) => {
        const { x, y } = tileOf(at);
        return this.#waiting || this.#atlas.waits(level, x, y);
      },
      door: (level, { x, y }) => {
        if (this.isLocked(level, x, y)) return 'locked';
        return this.#atlas.told(level, x, y)?.door === 'closed' ? 'opens' : undefined;
      },
      open: (doors) => this.#atlas.open(doors.values()),
    };
    this.walk = new Walk({
      floor, want: (at) => (this.#dark || this.still.holds(link.now()) ? undefined : this.player?.want(at)), send: link.send,
      locked: (level, { x, y }) => this.player?.locked(level, x, y),
      jumped: () => {
        this.#held ??= this.#drawn;
        this.player?.jumped();
      },
    }, link.steps);
    this.ready = new Promise((done) => (this.#isReady = done));
    const atlas = () => this.#atlas;
    const generation = () => this.#generation;
    const maps: Structured = {
      whole: true,
      get version() { return generation() * 1e6 + atlas().version; },
      stops: (level, x, y) => atlas().stops(level, x, y),
      height: (level, x, y) => {
        const cell = atlas().cell(level, x, y);
        return cell && (cell.ground || cell.shown.length > 0 || cell.height !== 0) ? cell.height : undefined;
      },
    };
    this.cover = new Cover(maps);
  }

  get state(): MapState | undefined { return this.#state; }

  /** The pictures have arrived. */
  use(pack: Pack): void {
    this.#pack = pack;
    this.#atlas.pack = this.finds.pack = pack;
    this.#own = undefined;
    this.#met = new Map();
    this.#touch();
  }

  /** What the player looks like. */
  get ownLook(): Look { return this.#ownLook; }
  set ownLook({ name, image, animation, gear }: Omit<Look, 'isCreature'>) {
    const look = { ...NOBODY, name, image, animation, gear };
    if (isSameLook(look, this.#ownLook)) return;
    this.#ownLook = look;
    this.#own = undefined;
    this.#dirty = true;
    this.player?.looks?.();
  }

  /** Goes on from the connection before: what was seen is still known. */
  resume(before: World): void {
    this.ownLook = before.#ownLook;
    this.#explored = before.#explored;
    this.#pieces.adopt(before.#pieces);
    this.#touch();
  }

  /** The player is somewhere, and everything about the place follows. */
  arrived({ tick, arrival, plane, chunkTiles, ownId, self, walking }: Arrived): void {
    if (plane !== this.#plane) this.#generation += 1;
    this.#plane = plane;
    this.#id = ownId;
    this.#own = undefined;
    this.#bodies.clear();
    this.#others.clear();
    this.#draws = REST;
    this.still.ends();
    this.#sitting = undefined;
    this.#stood = this.#hurt = -1;
    this.#fallen = [];
    this.#laid.clear();
    this.#flights.clear();
    this.magic.clear();
    this.#wounded = { tick, who: new Set() };
    this.finds.clear();
    this.#others.heard(tick, this.#link.now());
    // The player's own may be less, with much to carry.
    if (walking) this.#others.speed = Math.max(SPEED, walking.speed);
    const { version } = this.#atlas;
    this.#atlas = new Atlas(chunkTiles);
    this.#atlas.version = version + 1;
    if (this.#pack) this.#atlas.pack = this.#pack;
    this.#atlas.thingRadius = walking?.thingRadius ?? 0;
    this.#walking = this.#link.walks ? walking : undefined;
    this.#waiting = true;
    this.climate.arrived(arrival);
    if (this.#clouds) this.#clouds.at = -Infinity;
    this.walk.arrived(tick, arrival, this.#walking, self!);
    this.#follow();
  }

  /** Which pieces there are. */
  list({ chunks }: List): void {
    this.climate.placed();
    for (const { level, x, y, names } of chunks as readonly Chunk[]) this.#atlas.list({ level, x, y, names: names.map(hex) });
    this.#fetch();
    this.#touch();
  }

  /** Asks for the pieces, near ones first. */
  #fetch(): void { this.#pieces.want([...this.#atlas.sheets()].sort((a, b) => this.#far(a) - this.#far(b)).flatMap(({ names }) => names)); }

  /** The tick of the server that is drawn now, or -Infinity while none is known. */
  #tick(now = this.#link.now()): number { return this.#others.tick(now); }

  /** Where the sun stands, and what clouds leave of it. */
  get time(): SkyTime {
    const [now, tick] = [this.#link.now(), this.#tick()];
    const time = this.climate.time(tick);
    if (!this.climate.known) return time;
    const last = this.#clouds;
    // Nothing is known of the next place yet, or not what time it is there. Its clouds come with it.
    if (this.#waiting || !Number.isFinite(tick) || (this.area !== '' && !this.climate.knows(this.area))) return { ...time, clouds: last?.covered ?? 0 };
    const wanted = this.climate.clouds(this.area, tick);
    const step = last ? (now - last.at) / CLOUDS_MS : Infinity;
    const covered = last ? last.covered + Math.max(-step, Math.min(step, wanted - last.covered)) : wanted;
    this.#clouds = { covered, at: now };
    return { ...time, clouds: covered };
  }

  /** The name of the area of the weather that the player is in, or nothing. */
  get area(): string {
    const at = this.#at;
    return (at && this.#atlas.cell(at.level, at.x, at.y)?.area) ?? '';
  }

  /** Whether the weather reaches a tile. */
  #isWet(level: number, x: number, y: number): boolean {
    return this.#atlas.isUnderSky(level, x, y) || this.climate.isInsideToo(this.#atlas.cell(level, x, y)?.area ?? '');
  }

  today(): Today | undefined {
    const date = this.climate.date(this.#tick());
    return date && { year: date.year, month: date.name, day: date.day, season: date.season, hour: date.hour };
  }

  /** What one hears of the weather here; nothing where there is none, such as in caves. */
  heard(): Heard | undefined {
    const [at, { area }] = [this.#at, this];
    if (!at || area === '' || !this.climate.known || this.#waiting) return undefined;
    return { air: this.climate.at(area, this.#tick()), isInside: !this.#isWet(at.level, at.x, at.y) };
  }

  skies(now: number): Climes | undefined {
    if (this.#waiting) return undefined;
    const [tick, isInCave] = [this.#tick(now), this.climate.isInsideToo(this.area)];
    return {
      air: (level, x, y) => {
        const area = this.#atlas.cell(level, x, y)?.area;
        return area ? this.climate.at(area, tick) : undefined;
      },
      isDry: (level, x, y) => {
        // What the player does not know is all alike in a cave with weather, or its fog would tell of rooms beside. Nothing is drawn there.
        if (isInCave && this.#state?.levels.get(level)?.has(tileKey(x, y)) !== true) return false;
        return this.#atlas.cell(level, x, y)?.area === '' || !this.#isWet(level, x, y);
      },
    };
  }

  /** Notices what the weather does now, a few times a second. */
  #feel(now: number): void {
    if (now >= this.#felt && now - this.#felt < FEEL_MS) return;
    this.#felt = now;
    if (this.#hides(now) !== this.#hiding) this.#dirty = true;
    this.player?.feels?.();
  }

  /** Where fog hides something now. */
  #hides(now: number): string { return this.#waiting || !this.climate.known ? '' : this.climate.hiding(this.#tick(now)); }

  /** What the weather does to whoever stands where the player is. */
  get strain(): Strain {
    const at = this.#at;
    const cell = at && this.#atlas.cell(at.level, at.x, at.y);
    if (!cell || cell.area === '' || this.#waiting || !this.climate.known || !this.#isWet(at.level, at.x, at.y)) return SHELTERED;
    const tick = this.#tick();
    return { isOutside: true, isHarsh: this.climate.isHarsh(cell.area), snow: this.climate.slows(cell.area, cell.floor, tick), sight: this.climate.sight(cell.area, tick) };
  }

  /** The fog that one sees. Under a roof it still hides those who are outside in it, but not the room. */
  sight(now: number): Reach | undefined {
    const { area } = this;
    const tiles = area === '' || this.#waiting || !this.climate.known ? SIGHT : this.climate.sight(area, this.#tick(now));
    return tiles < SIGHT ? { tiles, thick: this.strain.isOutside ? 1 : 0.5 } : undefined;
  }

  /** How far one sees a tile from the player's, in tiles: from both ends the shorter distance counts. */
  #reaches(): (level: number, x: number, y: number) => number {
    if (this.#waiting || this.#hiding === '') return () => SIGHT;
    const tick = this.#tick();
    const from = this.strain.sight;
    return (level, x, y) => {
      const area = this.#atlas.cell(level, x, y)?.area ?? '';
      const there = area === '' ? SIGHT : this.climate.sight(area, tick);
      return there < from && this.#isWet(level, x, y) ? there : from;
    };
  }

  /** Those that the player can see: in places without weather, such as caves, there are none. */
  flashes(now: number): readonly Flash[] {
    const [at, tick, { area }] = [this.#at, this.#tick(now), this];
    return this.climate.flashes(tick).flatMap(({ tick: struck, area: its, tile }) => {
      if (!at || area === '' || this.#waiting || tick - struck > LATE_TICKS) return [];
      const light = (its === area ? 1 : 0.5) * (this.#isWet(at.level, at.x, at.y) ? 1 : 0.35);
      const shows = tile && this.#state?.levels.get(tile.level)?.has(tileKey(tile.x, tile.y)) && this.#isWet(tile.level, tile.x, tile.y);
      return [{ light, far: tile ? Math.hypot(tile.x - at.x, tile.y - at.y) : FAR, ...(shows && { at: tile }) }];
    });
  }

  /** What is in sight. */
  see({ tick, things, moved, gone, tiles, speed, health, figures, conditions, sitting }: Sight): void {
    if (speed && this.#walking) this.walk.change(speed.fromStep, speed.speed, this.#link.now());
    const lay = this.finds.version;
    for (const { level, x, y, door, blocked, takesAlong } of tiles) this.#atlas.tell(level, x, y, { door: door === Tile_Door.OPEN ? 'open' : door === Tile_Door.CLOSED ? 'closed' : 'none', blocked, takesAlong });
    let own: Sight['moved'][number]['position'];
    let bodies = false;
    const fresh = new Set<number>();
    const now = this.#link.now();
    this.#others.heard(tick, now);
    for (const thing of [...things, ...moved]) {
      if (thing.id === this.#id) {
        own = thing.position;
        if ('image' in thing) {
          this.ownLook = { name: thing.name, image: thing.image, animation: thing.animation, gear: gearOf(this.#ownLook.gear, thing) };
          this.#sits(tick, thing.sitting);
        }
        if (this.walk.idle && this.#toFoe === undefined) this.#turn(thing.facing, false);
        continue;
      }
      if ('kind' in thing && (thing.kind === Thing_Kind.PLAYER || thing.kind === Thing_Kind.CREATURE)) this.#others.see(tick, thing, now);
      else if ('kind' in thing && Finds.has(thing.kind)) {
        if (!this.finds.get(thing.id)) fresh.add(thing.id);
        this.finds.see(thing);
      }
      else if (!this.finds.move(thing.id, thing.position!)) this.#others.move(tick, thing, now, true);
      const { level, x, y } = thing.position!;
      const body = 'body' in thing ? (thing.body === Thing_Body.SQUARE ? 'square' : thing.body === Thing_Body.ROUND ? 'round' : undefined) : this.#bodies.get(thing.id)?.body;
      bodies = this.#bodies.delete(thing.id) || bodies;
      if (!body) continue;
      this.#bodies.set(thing.id, { level, ...tileOf({ x, y }), body });
      bodies = true;
    }
    for (const id of gone) {
      // Whoever goes in the very tick of a blow has died of it. Of other deaths the server does not tell.
      const last = this.#wounded.tick === tick && this.#wounded.who.has(id) ? this.#others.get(id) : undefined;
      if (last) {
        this.magic.dies(last.at, now);
        const { key, level, x, y, facing, look } = this.#others.show(id, now)!;
        if (look.isCreature && this.#pack?.falls(look.animation) && this.#met.has(key)) {
          // What is left of it is the creature itself, and goes on where it was seen last.
          // Its last step may have got lost on the way here, so the corpse may be a little further on.
          const far = ({ at }: Found) => Math.hypot(at.x - last.at.x, at.y - last.at.y);
          const [corpse] = this.finds.bodies().filter((one) => fresh.has(one.id) && !this.#laid.has(one.id) && one.at.level === level && one.animation === look.animation && far(one) <= UNITS_PER_TILE).sort((one, two) => far(one) - far(two));
          if (corpse) this.#laid.set(corpse.id, { key, x, y });
          else this.#fallen.push({ key, level, x, y, since: now, object: this.#person(facing, 0, look, { falls: true }) });
        }
      }
      this.#others.forget(id);
      this.finds.forget(id);
      bodies = this.#bodies.delete(id) || bodies;
    }
    for (const each of health) this.#others.hurt(each);
    for (const { id, ...news } of [...figures, ...conditions]) {
      if (id === this.#id) this.ownLook = { ...this.#ownLook, gear: gearAfter(this.#ownLook.gear, news) };
      else this.#others.changes(id, news);
    }
    for (const { id, sitting: since } of sitting) {
      if (id === this.#id) this.#sits(tick, since);
      else this.#others.sits(id, since);
    }
    this.magic.saw();
    this.player?.saw?.();
    if (bodies) this.#atlas.bodies = this.#bodies.values();
    if (bodies || tiles.length > 0) this.#solids += 1;
    if (this.finds.version !== lay) this.#dirty = true;
    this.walk.saw(tick, own, now);
    this.#follow();
  }

  /** Where the others are, and the server's answer to the player's steps. */
  positions({ tick, arrival, sights, self, moved }: Positions): void {
    if (arrival !== this.walk.arrival) return;
    const now = this.#link.now();
    this.#others.heard(tick, now);
    for (const each of moved) this.#others.move(tick, each, now);
    this.walk.told(tick, arrival, sights, self, now);
    this.#follow();
  }

  /** Whether the player's character sits, or is sitting down. */
  get sits(): boolean { return this.#sitting !== undefined; }
  #sits(tick: number, sitting: Sitting | undefined): void {
    if (this.#sitting && !sitting) this.#stood = tick;
    if (sitting) this.lowers();
    this.#sitting = sitting;
    this.#knock();
  }

  /** The server does not say why somebody stood up. Of a hit it tells in the same tick, before or after. */
  #knock(): void {
    if (this.#stood < 0 || this.#stood !== this.#hurt) return;
    this.#stood = this.#hurt = -1;
    this.player?.knocked?.();
  }

  /** The character has died. It does not stand up at its safe place because of the hit, which was told of before. */
  died(): void {
    this.#hurt = -1;
    this.#draws = REST;
    this.still.ends();
  }

  /** Nothing comes of drawing the bow. An arrow that has flown stays that. */
  lowers(): void {
    this.#draws = lowered(this.#draws);
    this.still.lowers();
  }

  /** Where the player aimed last, as it is now. */
  get #aim(): number | undefined { return this.#aimed && ('id' in this.#aimed ? this.#towards(this.#aimed.id) : this.#aimed.facing); }

  /** Where that flies which the own character shot or cast just now, if anything does. The server does not say whose it is, but it begins where they are. */
  #flies(acts: Fight['acts'], shots: Fight['shots']): number | undefined {
    const far = (at: Omit<Spot, 'aboveGround'>, { level, x, y }: Spot) => (at.level === level ? Math.hypot(at.x - x, at.y - y) : Infinity);
    const others = acts.flatMap(({ thing, kind }) => (thing !== this.#id && (kind === Act_Kind.SHOOT || kind === Act_Kind.CAST) ? this.#others.get(thing)?.at ?? [] : []));
    const [own] = shots.flatMap(({ from, to }) => (from && to && (to.x !== from.x || to.y !== from.y) ? { from, to, far: far(from, this.walk.spot) } : []))
      .filter(({ from, far: own }) => own <= UNITS_PER_TILE && others.every((other) => far(from, other) >= own)).sort((a, b) => a.far - b.far);
    return own && facingOf(own.to.x - own.from.x, own.to.y - own.from.y);
  }

  /** Shows what happened in a fight. Nothing else follows from it. */
  fight({ tick, hits, acts, shots }: Fight): void {
    const now = this.#link.now();
    if (hits.some(({ on, result }) => on === this.#id && result === Hit_Result.HIT)) this.#hurt = tick;
    this.#knock();
    for (const shot of shots) if (shot.from && shot.to) {
      this.#flights.add(shot, this.#missile(shot, facingOf(shot.to.x - shot.from.x, shot.to.y - shot.from.y)), now);
      this.magic.flies(shot, this.#pack?.animation(shot.animation) === undefined ? shot.image || shot.animation : shot.animation, now);
    }
    for (const { thing, kind, ticks } of acts) {
      // Whoever shoots looks where it goes, also on the way and however far that is. The server says so late, or not at all. It turns nobody for a spell that does not fly.
      const facing = thing !== this.#id ? undefined : kind === Act_Kind.DRAW ? this.#aim : kind === Act_Kind.SHOOT || kind === Act_Kind.CAST ? this.#flies(acts, shots) : undefined;
      if (facing !== undefined) this.#turn(facing, this.walk.moving);
      // Whatever else somebody does, no arrow comes any more.
      if (kind === Act_Kind.STRIKE || kind === Act_Kind.CAST) {
        if (thing === this.#id) this.lowers();
        else this.#others.lowers(thing);
      }
      if (kind === Act_Kind.DRAW) {
        // Whoever draws a bow has it in the hand.
        if (thing === this.#id) {
          [this.shot, this.#draws] = [now, drawing(ticks, now)];
          this.still.draws(this.#draws.until);
        }
        else this.#others.draws(thing, ticks, now);
        continue;
      }
      if (thing === this.#id && kind === Act_Kind.SHOOT) this.still.shoots(now);
      if (thing === this.#id && kind === Act_Kind.CAST) this.still.casts(now);
      if (kind === Act_Kind.SHOOT) {
        if (thing === this.#id) [this.shot, this.#draws] = [now, looses(this.#draws, now)];
        else this.#others.shoots(thing, now);
      }
      if (kind === Act_Kind.CAST && this.look(thing)) this.magic.casts(this.#called(thing), now);
      // Nobody jumps forward to shoot or cast.
      const look = this.look(thing);
      const shows = kind === Act_Kind.STRIKE || ((kind === Act_Kind.SHOOT || kind === Act_Kind.CAST) && look !== undefined && (this.#pack?.strikes(this.#animationOf(look).animation) ?? 0) > 0);
      if (!shows) continue;
      const casts = kind === Act_Kind.CAST;
      if (thing === this.#id) [this.#struck, this.#casts, this.#own, this.#dirty] = [now, casts, undefined, true];
      else this.#others.strikes(thing, now, casts);
    }
    if (this.#wounded.tick !== tick) this.#wounded = { tick, who: new Set() };
    const shown = hits.flatMap(({ on, result, amount, damage }): Hit[] => {
      const isOwn = on === this.#id;
      const at = isOwn ? this.walk.shown(now) : this.#others.get(on)?.at;
      const kind = result === Hit_Result.HIT ? 'damage' : result === Hit_Result.MISSED ? 'miss' : result === Hit_Result.HEALED ? 'heal' : undefined;
      if (at && result === Hit_Result.HEALED) this.magic.heals(this.#called(on), now);
      if (at && result === Hit_Result.HIT) {
        const { animation, image } = this.look(on) ?? NOBODY;
        this.magic.hurts(at, damage, animation || image || STAND_IN, now);
        this.#wounded.who.add(on);
        this.#others.isHit(on, now);
      }
      return at && kind ? [{ x: at.x / UNITS_PER_TILE - 0.5, y: at.y / UNITS_PER_TILE - 0.5, level: at.level, kind, value: amount, isOwn }] : [];
    });
    if (shown.length > 0 && this.#state) this.shows?.({ state: this.#state, reset: false, changed: new Map(), hits: shown }, new Set());
  }

  /** What the scene calls somebody. */
  #called(id: number): string { return id === this.#id ? 'self' : `${id}`; }

  /** Everybody who can show an effect. */
  #company(): Company {
    const [spot, isAway] = [() => this.walk.spot, () => this.#held !== undefined || this.#waiting];
    const [others, own] = [() => this.#others, () => this.#ownLook.gear];
    return {
      get spot() { return spot(); },
      get isAway() { return isAway(); },
      *everybody() {
        yield { who: 'self', at: spot(), gear: own() };
        for (const { id, at } of others().all()) yield { who: `${id}`, at, gear: others().look(id)?.gear };
      },
    };
  }

  /** Somebody in sight, and all of them. */
  being(id: number): Being | undefined { return this.#others.get(id); }
  beings(): Iterable<Being> { return this.#others.all(); }
  /** What somebody in sight looks like, or the player's own character. */
  look(id: number): Look | undefined { return id === this.#id ? this.#ownLook : this.#others.look(id); }
  /** Whether nothing stops sight between two places, by the server's rule. */
  sees(from: Spot, to: Spot): boolean {
    const at = ({ level, ...spot }: Spot) => [level, tileOf(spot).x, tileOf(spot).y] as const;
    return clear(this.#atlas, at(from), at(to));
  }
  /** Whom a drawn object is the picture of. */
  who(object: MapObject): number | undefined { return this.#ids.get(object); }
  get id(): number { return this.#id; }
  /** Where the player's character looks. */
  get facing(): number { return this.#facing; }

  /** Where the player's character looks to see whom it strikes. The server turns only one that stands. */
  get #toFoe(): number | undefined { return this.#towards(this.player?.foe, FACING); }

  /** Where to look to see somebody, if they are no more than so many tiles away. */
  #towards(id: number | undefined, most = Infinity): number | undefined {
    const at = id === undefined ? undefined : this.#others.get(id)?.at;
    const { level, x, y } = this.walk.spot;
    if (!at || at.level !== level || (at.x === x && at.y === y) || Math.hypot(at.x - x, at.y - y) > most * UNITS_PER_TILE) return undefined;
    return facingOf(at.x - x, at.y - y);
  }

  /** The player shoots or casts in a direction, or at somebody. Whoever stands and strikes nobody turns there at once, and all others when it begins; the server does not say so. */
  aims(at: { readonly facing: number } | { readonly id: number }): void {
    this.#aimed = at;
    const facing = 'id' in at ? this.#towards(at.id) : at.facing;
    if (facing !== undefined && this.walk.idle && this.#toFoe === undefined) this.#turn(facing, false);
  }

  /** Makes the steps that are due. */
  advance(now = this.#link.now()): void {
    if (this.#stopped) return;
    this.walk.advance(now);
    const [x, y] = this.walk.direction;
    this.#turn(this.still.acts(now) ? this.#facing : this.#toFoe ?? (this.walk.goes ? facingOf(x, y) : this.#facing), this.walk.moving);
  }

  /** What a search for a way needs to know. */
  get walkable(): Walkable | undefined {
    const { walker, spot: { level } } = this.walk;
    return walker && this.#walking && {
      walker, speed: this.walk.speed, climb: this.#walking.maxClimb, ground: (x, y) => this.#atlas.walk(level, x, y, true),
      groundNow: (x, y) => this.#atlas.walk(level, x, y),
      takesAlong: (x, y) => this.#atlas.told(level, x, y)?.takesAlong === true, exits: this.#atlas.exits,
    };
  }

  /** Whether a door is closed and will not open. */
  isLocked(level: number, x: number, y: number): boolean {
    const told = this.#atlas.told(level, x, y);
    return told?.door === 'closed' && told.blocked;
  }

  #turn(facing: number, moving: boolean): void {
    const same = eighth(facing) === eighth(this.#facing) && moving === this.#moving;
    [this.#facing, this.#moving] = [facing, moving];
    // The art has no more directions, so nothing else would show.
    if (same) return;
    this.#own = undefined;
    this.#dirty = true;
  }

  /** Where the character is drawn now, while the place shows. */
  own(now: number, dark = false): Live | undefined {
    this.#dark = dark;
    this.advance(now);
    this.#follow(now);
    this.#feel(now);
    const { striking, x: right, y: down } = this.#strike(this.#struck, now, this.#facing, this.#ownLook);
    const aims = aimOf(this.#draws, now, striking ? this.#struck : undefined);
    if (striking !== this.#striking || aims !== this.#aims) {
      [this.#striking, this.#aims] = [striking, aims];
      this.#own = undefined;
      this.#dirty = true;
    }
    const drawn = this.#held ?? this.#drawn;
    const live = drawn && (right !== 0 || down !== 0) ? { ...drawn, x: drawn.x + right, y: drawn.y + down } : drawn;
    const [{ name }, health] = [this.#ownLook, this.player?.health];
    return live && { ...live, ...(name && { label: name }), ...(health !== undefined && { health }) };
  }

  /** How somebody shows a strike now: with the pictures of it, or with a jump forward and back. */
  #strike(struck: number, now: number, facing: number, look: Look): { readonly striking: boolean; readonly x: number; readonly y: number } {
    const gone = now - struck;
    if (gone > LONG_MS || !this.#pack) return CALM;
    const { animation, pace } = this.#animationOf(look);
    const pictures = this.#pack.strikes(animation);
    if (pictures > 0) return gone < Math.max(BRIEF_MS, Math.min(LONG_MS, pictures * pace * EIGHTH_MS)) ? STRIKING : CALM;
    if (gone >= BRIEF_MS || gone < 0) return CALM;
    const [far, angle] = [LUNGE * Math.sin((gone / BRIEF_MS) * Math.PI), (facing / 128) * Math.PI];
    return { striking: false, x: far * Math.sin(angle), y: -far * Math.cos(angle) };
  }

  #animationOf({ image, animation, isCreature }: Look): { readonly animation: string; readonly pace: number } {
    return { animation: isCreature || image || animation ? animation : STAND_IN, pace: isCreature ? CREATURE_PACE : PLAYER_PACE };
  }

  /** Everybody else in sight. */
  others(now: number): readonly Figure[] {
    if (!this.#pack || !this.#state) return [];
    const flying = this.#held || this.#waiting ? [] : this.#flights.shown(now);
    // Until the new place shows, nobody who is there may be seen in the old one.
    const shown = this.#others.shown(now).filter(({ key }) => (!this.#held && !this.#waiting) || this.#met.has(key));
    const strikes = new Map(shown.map(({ key, struck, facing, look }) => [key, this.#strike(struck, now, facing, look)]));
    this.#met = new Map(shown.map(({ id, key, facing, moving, look, struck, casts: isSpell, shot, draws, hit }) => {
      const [direction, before, flags] = [eighth(facing), this.#met.get(key), strikes.get(key)!.striking ? ATTACKING : moving ? MOVING : 0];
      const shoots = now - shot < BOW_MS;
      const aims = aimOf(draws, now, flags === ATTACKING ? struck : undefined);
      const casts = isSpell && flags === ATTACKING ? spellAt(struck) : 0;
      const hurts = look.isCreature && now - hit < BRIEF_MS;
      const isSame = before?.look === look && before.direction === direction && before.flags === flags && before.shoots === shoots && before.aims === aims && before.casts === casts && before.hurts === hurts;
      if (isSame) return [key, before];
      const object = this.#person(facing, flags, look, { ...(shoots && { shoots }), ...(aims && { aims }), ...(casts && { casts }), ...(hurts && { hurts }) });
      this.#ids.set(object, id);
      return [key, { look, direction, flags, shoots, aims, casts, hurts, object }];
    }));
    const explored = this.#explored.get(this.#plane);
    this.#talkers = [];
    this.#fallen = this.#fallen.filter(({ since }) => now - since < FALLEN_MS);
    const fallen = this.#held || this.#waiting ? [] : this.#fallen.map(({ key, level, x, y, object }): Figure => ({ key, level, x: x / UNITS_PER_TILE - 0.5, y: y / UNITS_PER_TILE - 0.5, object }));
    return [...flying, ...fallen, ...this.#dead(), ...shown.map(({ id, key, level, x, y, look }): Figure => {
      // Whoever sees somebody also sees what they stand on.
      const { x: column, y: row } = tileOf({ x, y });
      const [tiles, at] = [explored?.get(level), tileKey(column, row)];
      if (tiles && !tiles.has(at)) {
        tiles.add(at);
        this.#dirty = true;
      }
      const { x: right, y: down } = strikes.get(key)!;
      const { health, canBeAttacked, canTalk } = this.#others.get(id) ?? {};
      if (canTalk) this.#talkers.push(id);
      return { key, who: id, level, x: x / UNITS_PER_TILE - 0.5 + right, y: y / UNITS_PER_TILE - 0.5 + down, object: this.#met.get(key)!.object, ...(!look.isCreature && look.name && { label: look.name }), ...(health && { health }), ...(canBeAttacked && { canBeAttacked }), ...(canTalk && { canTalk }) };
    })];
  }

  /** The dead that can be opened. */
  #dead(): readonly Figure[] {
    const bodies = this.finds.bodies();
    if (this.#laid.size > bodies.length) for (const id of this.#laid.keys()) if (!this.finds.get(id)) this.#laid.delete(id);
    if (this.#held || this.#waiting) return [];
    return bodies.map(({ id, at, object }): Figure => {
      let laid = this.#laid.get(id);
      if (!laid) this.#laid.set(id, (laid = { key: this.#others.key(), x: at.x, y: at.y }));
      return { key: laid.key, level: at.level, x: laid.x / UNITS_PER_TILE - 0.5, y: laid.y / UNITS_PER_TILE - 0.5, object: object! };
    });
  }

  /** Shows for a while above somebody what they say. */
  says(id: number, text: string): void {
    const words = text.length > SAID_LETTERS ? `${text.slice(0, SAID_LETTERS).trimEnd()}…` : text;
    this.#said.set(id, { words, until: this.#link.now() + SAID_MS + words.length * LETTER_MS });
  }

  /** Everybody who sits, as of the moment that is drawn. */
  seats(now: number): ReadonlyMap<number, Posture> {
    const [seats, tick] = [new Map<number, Posture>(), this.#others.tick(now)];
    const add = (id: number, name: string, { from, seated }: Sitting) => seats.set(id, { name, began: from, seated, tick });
    for (const [id, sitting] of this.#others.sitting()) add(id, this.#others.look(id)!.name, sitting);
    if (this.#sitting) add(OWN_SIGN, this.#ownLook.name, this.#sitting);
    return seats;
  }

  signs(now: number): ReadonlyMap<number, Sign> {
    const signs = new Map<number, Sign>();
    for (const id of this.#talkers) signs.set(id, TALKS);
    const tick = this.#others.tick(now);
    // Townspeople who sit do not rest, and can still be talked to.
    for (const [id, sitting] of this.#others.sitting()) if (!this.#others.look(id)!.isCreature) signs.set(id, poseOf(sitting, tick) < 1 ? SITS_DOWN : RESTS);
    if (this.#sitting) signs.set(OWN_SIGN, poseOf(this.#sitting, tick) < 1 ? SITS_DOWN : RESTS);
    for (const [id, { words, until }] of this.#said) {
      if (now > until) this.#said.delete(id);
      else signs.set(id, { says: words });
    }
    return signs;
  }

  /** Whether the place to show is still on its way. */
  get hidden(): boolean { return this.#waiting && this.#state !== undefined; }

  /** Keeps the tile that everything is seen from under the character. */
  #follow(now = this.#link.now()): void {
    const { level, x, y } = this.walk.shown(now);
    const { x: column, y: row } = tileOf({ x, y });
    this.#drawn = { level, x: x / UNITS_PER_TILE - 0.5, y: y / UNITS_PER_TILE - 0.5, jump: this.walk.jumps };
    this.#reach();
    if (this.#at && this.#at.level === level && this.#at.x === column && this.#at.y === row) return;
    this.#at = { level, x: column, y: row };
    this.#dirty = true;
    // Upstairs may be a place of which nothing is here yet.
    if (!this.#held || this.#waiting || this.#complete()) return;
    this.#waiting = true;
    this.#fetch();
  }

  /** What is within reach. */
  get within(): readonly Found[] { return this.#reached?.found ?? []; }

  /** Finds out what is within reach. */
  #reach(): void {
    const [version, at, last] = [`${this.finds.version} ${this.#atlas.version} ${this.#solids}`, this.walk.spot, this.#reached];
    if (last?.version === version && last.at.level === at.level && last.at.x === at.x && last.at.y === at.y) return;
    const found = this.finds.near(at, this.walkable?.groundNow);
    const isSame = last?.found.length === found.length && found.every((one, index) => one === last.found[index]);
    this.#reached = { found: isSame ? last!.found : found, version, at };
    if (!isSame) this.player?.reaches(found);
  }

  /** Something about the pieces is new. */
  touch(): void { this.#touch(); }

  #touch(): void {
    this.#atlas.take((name) => this.#pieces.get(name), (name) => this.#pieces.settled(name));
    this.#dirty = true;
    if (this.#waiting && this.#complete()) {
      this.#waiting = false;
      this.#isReady();
    }
    this.walk.look();
  }

  /** How far a chunk is from the player; those on other levels count as further. */
  #far({ level, x, y }: { readonly level: number; readonly x: number; readonly y: number }): number {
    const at = this.#at!;
    const size = this.#atlas.size;
    return Math.max(x * size - at.x, at.x - (x + 1) * size + 1, y * size - at.y, at.y - (y + 1) * size + 1, 0) + 8 * Math.abs(level - at.level);
  }

  /** Whether the picture would not change with the pieces still on their way. */
  #complete(): boolean {
    if (!this.#pack || !this.#at) return false;
    let any = false;
    for (const sheet of this.#atlas.sheets()) {
      any = true;
      if (!sheet.settled && this.#far(sheet) - 8 * Math.abs(sheet.level - this.#at.level) <= NEAR) return false;
    }
    return any;
  }

  view(width: number, height: number): void {
    const reach = (tiles: number) => Math.min(2 * REACH, Math.max(LEAST, Math.ceil(tiles) + MARGIN));
    const [across, down] = [reach(width / TILE_WIDTH), reach(height / TILE_HEIGHT)];
    if (across === this.#across && down === this.#down) return;
    [this.#across, this.#down] = [across, down];
    this.#dirty = true;
  }

  /** Whether the edge of what is drawn is off the screen on every level. With a large screen and a small picture it is not. */
  #roomy({ level }: { readonly level: number }): boolean {
    const deep = Math.max(0, ...[...this.#atlas.levels].map((other) => Math.abs(other - level)).filter((far) => far <= MAXIMUM_DEPTH));
    return (this.#across + this.#down - 2 * MARGIN + deep * RISE) / 2 <= REACH - LAG;
  }

  fill(all = true): MapUpdate | undefined {
    this.#atlas.settleDoors();
    if (this.#waiting) return undefined;
    if (!this.#dirty && !this.#held && this.#atlas.doors === this.#doors) {
      if (!this.rest) return undefined;
      const [at, { x, y }] = [this.#at!, this.#middle!];
      this.#middle = x !== at.x ? { ...at, y } : at;
      return this.#compose(true);
    }
    if (!all) return undefined;
    const [at, last] = [this.#at, this.#middle];
    const near = (from: number, to: number) => Math.max(to - LAG, Math.min(to + LAG, from));
    const goesOn = at && last && this.#state?.generation === this.#generation && last.level === at.level && Math.abs(last.x - at.x) <= 2 * LAG && Math.abs(last.y - at.y) <= 2 * LAG && this.#roomy(at);
    this.#middle = goesOn ? { level: at.level, x: near(last.x, at.x), y: near(last.y, at.y) } : at;
    this.#dirty = false;
    this.#doors = this.#atlas.doors;
    this.#held = undefined;
    return this.#compose();
  }

  get rest(): boolean {
    const [at, middle] = [this.#at, this.#middle];
    return !this.#waiting && at !== undefined && middle !== undefined && (at.level !== middle.level || at.x !== middle.x || at.y !== middle.y);
  }

  /** Only what the server tells of can be taken; the rest belongs to the pieces. */
  fixed(_level: number, _x: number, _y: number, object: MapObject): boolean { return this.finds.of(object)?.kind !== Thing_Kind.ITEM; }

  /** Works out what is in sight, from the middle of the player's tile. */
  #look(): void {
    const { level, x, y } = this.#at!;
    // Asked here, so that already the first picture of a place leaves out what fog hides.
    this.#hiding = this.#hides(this.#link.now());
    const from = `${this.#plane} ${this.#atlas.version} ${this.#atlas.doors} ${level} ${x} ${y} ${this.#hiding}`;
    if (from === this.#lookedFrom) return;
    this.#lookedFrom = from;
    const all = this.#explored.get(this.#plane) ?? new Map<number, Set<number>>();
    this.#explored.set(this.#plane, all);
    const sight = new Set<number>();
    const grid = remembered(this.#atlas, x, y);
    const reach = this.#reaches();
    for (const other of this.#atlas.levels) if (Math.abs(other - level) <= MAXIMUM_DEPTH) {
      const known = all.get(other) ?? new Set<number>();
      all.set(other, known);
      for (let dy = -SIGHT; dy <= SIGHT; dy += 1) for (let dx = -SIGHT; dx <= SIGHT; dx += 1) {
        if (dx * dx + dy * dy > SIGHT * SIGHT) continue;
        const key = tileKey(x + dx, y + dy);
        // On other levels it only matters whether something was ever seen that does not show anyway.
        if (other !== level && (known.has(key) || !this.#atlas.cell(other, x + dx, y + dy) || this.#atlas.exposed(other, x + dx, y + dy))) continue;
        if (dx * dx + dy * dy > reach(other, x + dx, y + dy) ** 2 || !clear(grid, [level, x, y], [other, x + dx, y + dy])) continue;
        known.add(key);
        if (other === level) sight.add(key);
      }
    }
    this.#sight = sight;
  }

  /** Whether a tile may show on the screen, or throw a shadow there. Higher levels are drawn further up. */
  #shows(level: number, dx: number, dy: number): boolean {
    const down = dx + dy;
    return Math.abs(dx - dy) <= this.#across && (Math.abs(down) <= this.#down || Math.abs(down - Math.round(level * RISE)) <= this.#down);
  }

  /** `far` if only the middle of what is drawn has moved on. */
  #compose(far = false): MapUpdate | undefined {
    this.#look();
    const { level: own, x, y } = this.#at!;
    const middle = this.#middle!;
    const before = this.#state?.generation === this.#generation ? this.#state : undefined;
    const levels = new Map<number, Level>();
    const changed = new Map<number, Set<number>>();
    for (const level of new Set([own, ...this.#atlas.levels])) if (Math.abs(level - own) <= MAXIMUM_DEPTH) {
      const last = before?.levels.get(level);
      const [tiles, out] = [new Map<number, Tile>(), new Set<number>()];
      for (let dy = -REACH; dy <= REACH; dy += 1) for (let dx = -REACH; dx <= REACH; dx += 1) if (this.#shows(level - own, dx, dy)) {
        const [tx, ty] = [middle.x + dx, middle.y + dy];
        const key = tileKey(tx, ty);
        const tile = this.#tile(level, tx, ty, key, tx - x, ty - y);
        if (!tile) continue;
        tiles.set(key, tile);
        if (last?.get(key) !== tile) out.add(key);
      }
      for (const key of last?.keys() ?? []) if (!tiles.has(key)) out.add(key);
      // A level goes with the player's next step: that changes the light of all the others, for which this is no time.
      if (tiles.size === 0 && level !== own && !(far && last)) continue;
      levels.set(level, last && out.size === 0 ? last : tiles);
      if (out.size > 0) changed.set(level, out);
    }
    for (const [level, tiles] of before?.levels ?? []) if (!levels.has(level)) changed.set(level, new Set(tiles.keys()));
    const { version } = this.#atlas;
    const player: MapState['player'] = { x, y, level: own, subLayer: 0 };
    if (before && version === this.#version && changed.size === 0 && sameSpot(before.player, player)) return undefined;
    this.#version = version;
    this.#state = {
      generation: this.#generation, info: { ...NOWHERE, path: this.#plane }, width: VIEW, height: VIEW, player, position: [x, y], levels, whole: true,
    };
    this.changed?.(this.#state);
    return { state: this.#state, reset: before === undefined, changed, hits: [] };
  }

  /** `dx` and `dy` are how far the tile is from the player. */
  #tile(level: number, x: number, y: number, key: number, dx: number, dy: number): Tile | undefined {
    const atlas = this.#atlas;
    const own = level === this.#at!.level;
    const cell = atlas.cell(level, x, y);
    const visible = cell && (atlas.exposed(level, x, y) || (this.#explored.get(this.#plane)?.get(level)?.has(key) === true && (level >= this.#at!.level || atlas.through(level, x, y, this.#at!.level))));
    const made = visible ? this.#made(cell, !own || !this.#sight.has(key), own, dx, dy) : undefined;
    const tile = made && this.finds.on(made, level, x, y);
    if (!own || dx !== 0 || dy !== 0) return tile && (tile.objects.size > 0 || tile.lights) ? tile : undefined;
    return this.#withPlayer(tile ?? EMPTY);
  }

  /** The same tile again for as long as the same shows of it, so that nothing is drawn twice. */
  #made(cell: Cell, fog: boolean, own: boolean, dx: number, dy: number): Tile {
    let name = Number(fog);
    cell.shown.forEach(({ side, near }, at) => {
      if ((side === undefined || showsFrom(side, dx, dy)) && (!near || own)) name += 2 ** (at + 1);
    });
    let tile = cell.tiles.get(name);
    if (!tile) {
      const objects = new Map(cell.shown.flatMap(({ object }, at) => (Math.floor(name / 2 ** (at + 1)) % 2 === 1 ? [[object.layer, object] as const] : [])));
      const { height, light, occluder, lights } = cell;
      cell.tiles.set(name, (tile = { height, fog, light: [light], local: [0], occluder, objects, ...(lights.length > 0 && { lights }) }));
    }
    return tile;
  }

  #withPlayer(under: Tile): Tile {
    const own = this.#own ??= this.#person(this.#facing, this.#striking ? ATTACKING : this.#moving ? MOVING : 0, this.#ownLook, { ...(this.#aims && { aims: this.#aims }), ...((this.#casts || this.knowsSpells()) && { casts: this.#striking && this.#casts ? spellAt(this.#struck) : 0 }) });
    if (this.#ownTile?.under !== under || this.#ownTile.own !== own) {
      this.#ownTile = { under, own, tile: { ...under, objects: new Map([...under.objects, [own.layer, own]]) } };
    }
    return this.#ownTile.tile;
  }

  /** What flies turns its picture along its way, if there are pictures for that. */
  #missile({ image, animation: wanted }: Shot, facing: number): MapObject {
    const animation = this.#pack?.animation(wanted);
    return {
      layer: LayerKind.EFFECT, flags: 0, face: animation ?? this.#pack?.face(image || wanted, false) ?? 0,
      ...(animation !== undefined && { animated: { speed: PLAYER_PACE, direction: 2 + eighth(facing), flags: 0, state: 0 } }),
    };
  }

  #person(facing: number, flags: number, { name, isCreature, gear, ...look }: Look, does: Pick<MapObject, 'shoots' | 'aims' | 'casts' | 'hurts' | 'falls'> = {}): MapObject {
    const { image, animation: wanted } = isCreature || look.image || look.animation ? look : { image: STAND_IN, animation: STAND_IN };
    const animation = this.#pack!.animation(wanted);
    return {
      layer: LayerKind.LIVING, flags: 0, face: animation ?? this.#pack!.face(image || wanted, false), ...(name && { name }), ...(gear && { gear }), ...does,
      // The art counts from 1, which is no direction, and then clockwise from north.
      ...(animation !== undefined && { animated: { speed: isCreature ? CREATURE_PACE : PLAYER_PACE, direction: 2 + eighth(facing), flags, state: 0 } }),
    };
  }

  /** The connection is gone. The world stays as it was seen last, and nobody walks in it. */
  stop(): void {
    this.#stopped = true;
    this.#turn(this.#facing, false);
    this.#pieces.stop();
  }
}

/** So long clouds take to cover the whole sky, when somebody walks from one area into another. */
const CLOUDS_MS = 8000;
/** The weather changes slowly, so it is asked only so often what it does. */
const FEEL_MS = 250;
/** A flash that is so many ticks old has been missed. */
const LATE_TICKS = 40;
/** How far away lightning is that struck nobody knows where. */
const FAR = 60;
const TALKS: Sign = {};
const [SITS_DOWN, RESTS]: readonly [Sign, Sign] = [{ rests: false }, { rests: true }];
/** How long words show above a head, with more for each letter, and how many letters of them. */
const [SAID_MS, LETTER_MS, SAID_LETTERS] = [2500, 50, 140];
const NOBODY: Look = { name: '', image: '', animation: '', isCreature: false };
const NOWHERE: MapInfo = { name: '', music: '', weather: '', region: '', regionId: '', path: '' };
const sameSpot = (a: MapState['player'], b: MapState['player']): boolean =>
  a.x === b.x && a.y === b.y && a.level === b.level;
