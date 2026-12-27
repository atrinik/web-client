import type { LightInput, World } from '@seraphinastudios/tilewright-render';
import type { Cover } from './cover.ts';
import { Sent, STOREY, type Grid } from './grid.ts';
import { AMBIENT, blend, BLOOM, CAVE, clamp, daylight, FADE_HEIGHT, gradeOf, INDOORS, lamp, LIGHT_TILE, LIGHTING, LOOK, OWN_LIGHT, serverLight, type Daylight, type Mood } from './look.ts';
import { fixed, type SkyTime } from './sky.ts';
import { aboveFloor } from './ground.ts';
import { stops, type Piece } from './walls.ts';
import { LayerKind, tileKey, tileX, tileY, type Emitter, type Level, type MapState, type Tile } from './map.ts';

const DAYLIGHT = 2048;
/** Server light in the units of the wire: raw 1280 is daylight there. */
const WIRE = DAYLIGHT / 1280;
const COARSE = 256;
const Bit = { BLOCKS: 1, OVERRIDE: 32, VISION: 128 } as const;
const VISION_FLOOR = 160;
/** The renderer allows more, but not at every reach. */
const MAXIMUM_LIGHTS = 200;
/** The renderer's limit for the shadows of all lamps, less what the player's own light and those of spells may take. */
const MAXIMUM_SAMPLES = (1 << 21) - (1 << 19);
const OWN = 1;
/** From the middle of a tile to right before the wall on its edge, in tiles. */
const FRONT = 0.62;
const MOOD_MS = 700;
/** Parts of the sun's hour after which sun and moon move on, and after which the light on every tile follows: about 0.7 and 6 seconds. */
const FINE = 256;
const ROUGH = 32;
/** The same for how much clouds cover the sky, from none to all of it. */
const CLOUDS = 32;
const BANKS = 8;
/** Parts of an hour by which the moon has to leave its place beside the sun to count by itself. */
const APART = 8;

/** The walls on a tile that are drawn as shapes, if nothing else there may stop light. */
export type Pieces = (tile: Tile) => readonly Piece[] | undefined;

interface Lamp { readonly level: number; x: number; y: number; radius: number; height: number; color: [number, number, number]; flicker: boolean; count: number; /** Its own tile, whichever side of it it hangs on. */ tile: readonly [number, number] }

/** Turns the server's light into Tilewright's: ambient shares, walls, lamps and sky. */
export class Lighting {
  readonly #world: World;
  readonly #cover: Cover;
  #daylight: Daylight = daylight(fixed(12));
  #time = '';
  #slope: number;
  #rough = '';
  #grid: Grid | undefined;
  #lamps = new Map<string, { id: number; text: string }>();
  #next = OWN + 1;
  /** What stopped the sky over the player when the light was last worked out. */
  #overhead = 255;
  /** Not all lamps can be shown, only the nearest. */
  #isCrowded = false;
  #sky: boolean | undefined;
  #own: Emitter | undefined;
  #pieces: Pieces = () => undefined;
  /** Where the player's own light was sent, unless it has to be sent anew. */
  #ownAt: readonly [number, number] | undefined;
  #ownKind = '';
  /** Whether light was worked out since the last frame, which is enough for the next one. */
  #isFresh = false;
  #ownLevel = 0;
  /** Lamps on higher levels are not drawn. */
  #top = Infinity;
  #state: MapState | undefined;
  /** The map when the player was last under the open sky, while there is a roof over them. */
  #outdoors: MapState | undefined;
  /** What stops the sky over each cell of the grid, by level. */
  #roofs = new Map<number, Uint8Array>();
  /** The cells of the grid with walls that are shapes, by level. */
  #shapes = new Map<number, ReadonlySet<number>>();
  readonly #walled = new Set<number>();
  /** Levels that are only the roof of the one below; the scene has no tiles there. */
  readonly #bare = new Set<number>();
  readonly #sent = new Sent();
  #mood: Mood;
  #moodFrom: Mood;
  #moodTo: Mood;
  #moodStart = 0;
  /** How strong lamps are by the light of the sky, 1 in the dark. */
  strength = 1;

  constructor(world: World, cover: Cover) {
    this.#world = world;
    this.#cover = cover;
    this.#mood = this.#moodFrom = this.#moodTo = this.#daylight.grade;
    world.setLighting(LIGHTING).setBloom(BLOOM).setGrade(gradeOf(this.#mood));
    world.setSlopeLight({ strength: this.#slope = this.#daylight.slope });
  }

  get count(): number { return this.#lamps.size + 1; }

  /** Lets the time of day go on; may be called every frame. */
  setTime(time: SkyTime): void {
    // The moon goes with the sun but for a little; following both would double the work.
    const apart = Math.round(((time.hour - time.moon + 24) % 24) * APART) % (24 * APART);
    const at = (parts: number, clouds: number) => `${Math.floor(time.hour * parts)} ${apart} ${Math.round((time.clouds ?? 0) * clouds)}`;
    const fine = `${at(FINE, CLOUDS)} ${time.height}`;
    if (fine === this.#time) return;
    this.#time = fine;
    this.#daylight = daylight(time);
    // Nothing has been shown yet that could change its mood slowly.
    if (!this.#state) this.#world.setGrade(gradeOf(this.#mood = this.#moodFrom = this.#moodTo = this.#daylight.grade));
    if (this.#sky) this.#world.setSky(this.#daylight.sky);
    const rough = at(ROUGH, BANKS);
    if (rough === this.#rough) return;
    this.#rough = rough;
    // Tilewright sorts everything anew for it, also for the same one, and it is the same for most of the day.
    if (this.#daylight.slope !== this.#slope) this.#world.setSlopeLight({ strength: this.#slope = this.#daylight.slope });
    if (this.#state && this.#grid) this.apply(this.#state, this.#grid, this.#own, this.#top, this.#pieces);
  }

  /** Forgets a map, before its levels go. */
  clear(): void {
    for (const level of this.#walled) this.#world.setWalls(level, null).setAmbient(level, null);
    // Nobody else knows of these.
    for (const level of this.#bare) this.#world.setLevel(level, null);
    for (const { id } of this.#lamps.values()) this.#world.setLight(id, null);
    this.#lamps.clear();
    this.#walled.clear();
    this.#bare.clear();
    this.#sent.forget();
    this.#sky = undefined;
    this.#outdoors = undefined;
    this.#ownAt = undefined;
  }

  /** Whether as much of the sky is over the player as when the light was last worked out, and they carry the same lamp. */
  suits(state: MapState, own: Emitter | undefined): boolean {
    return this.#state !== undefined && this.#above(state) === this.#overhead && JSON.stringify(own) === JSON.stringify(this.#own);
  }

  /** Whether the light also goes by where exactly the player is: of too many lamps, only the nearest are shown. */
  get isCrowded(): boolean { return this.#isCrowded; }

  /**
   * Takes an update over whose light is the same or comes later. The player's lamp is the same too, but may be told of anew, and
   * must not count as somebody else's. What was seen last outdoors counts as soon as the player goes in.
   */
  keep(state: MapState, own: Emitter | undefined): void {
    this.#state = state;
    this.#own = own;
    if (this.#overhead === 0) this.#outdoors = state;
  }

  /** What stops the sky over the player. Without a structure the map has no sky at all. */
  #above({ player }: MapState): number { return this.#cover.get(player.level, tileKey(player.x, player.y)) ?? 255; }

  /** Works out the light of every level; only what changed is sent. */
  apply(state: MapState, grid: Grid, own: Emitter | undefined, top: number, pieces: Pieces): void {
    this.#state = state;
    this.#top = top;
    this.#pieces = pieces;
    this.#grid = grid;
    this.#own = own;
    const { player } = state;
    const above = this.#overhead = this.#above(state);
    this.#isFresh = true;
    if (above === 0) this.#outdoors = state;
    // Whole maps have them always.
    const outdoors = above === 0 || state.whole ? undefined : this.#outdoors;
    // Under a roof the server takes the storeys above out of the view, but outside they still cast their shadows.
    const levels = new Set([...state.levels.keys(), ...[...(outdoors?.levels.keys() ?? [])].filter((level) => level > player.level)]);
    this.#shapes = new Map([...levels].map((level) => [level, this.#shaped(state, grid, level)]));
    this.#roofs = new Map([...levels].map((level) => [level, this.#cover.spread(level, grid, player.level, this.#shapes.get(level))]));
    const sky = state.whole ? this.#roofs.get(player.level)?.some((stop) => stop < 200) === true : this.#cover.open(player.level);
    if (sky !== this.#sky) {
      this.#sky = sky;
      this.#world.setSky(sky ? this.#daylight.sky : null);
    }
    this.#toward(above < 200 ? this.#daylight.grade : sky ? blend(CAVE, this.#daylight.grade, 0.6) : CAVE);

    const lamps = this.#gather(state);
    this.#place(lamps, above < 200);
    const highest = Math.max(...levels) + 1;
    for (const level of this.#walled) if (level > highest || (level < highest && !levels.has(level))) {
      this.#world.setWalls(level, null).setAmbient(level, null);
      if (!state.levels.has(level) && level !== 0) this.#world.setLevel(level, null);
      this.#walled.delete(level);
      this.#bare.delete(level);
      this.#sent.forget(`${level}`);
      this.#sent.forget(`ambient ${level}`);
    }
    for (const level of [...levels, highest]) {
      this.#walls(state, grid, level, level > player.level ? outdoors?.levels.get(level) : undefined);
      if (state.levels.has(level)) this.#ambient(state, grid, level, lamps, sky);
      this.#walled.add(level);
    }
  }

  #shaped(state: MapState, grid: Grid, level: number): Set<number> {
    const found = new Set<number>();
    for (const [key, tile] of state.levels.get(level) ?? []) if (this.#pieces(tile)) found.add(grid.at(key));
    return found;
  }

  /** Follows the player with their own light, and eases into another mood. */
  frame(now: number, x: number, y: number): void {
    const level = this.#state?.player.level ?? 0;
    if (level !== this.#ownLevel) this.#ownAt = undefined;
    this.#ownLevel = level;
    const carried = this.#own && this.#own.radius > 0 ? this.#own : undefined;
    // A sixteenth of a tile is finer than its shadows show. Each step has the renderer work out the light around
    // the player anew, and the faint light does with an eighth; at a quarter it jumps in dark rooms.
    const steps = carried ? 16 : 8;
    const position: [number, number] = [Math.round(x * steps) / steps, Math.round(y * steps) / steps];
    const kind = `${carried?.radius} ${carried?.color}`;
    const moved = this.#ownAt && kind === this.#ownKind ? Math.hypot(position[0] - this.#ownAt[0], position[1] - this.#ownAt[1]) : Infinity;
    // The renderer works for this too, so it waits for a frame without new light, but stays behind by a tile at most.
    const waits = this.#isFresh && moved <= 1;
    this.#isFresh = false;
    if (moved > 0 && !waits) {
      this.#ownAt = position;
      this.#ownKind = kind;
      // The faint light everyone sees around themselves, or what they carry.
      const light: Pick<LightInput, 'radius' | 'color'> = carried
        ? { radius: lamp(carried.radius).radius, color: tone(carried.color, lamp(carried.radius).strength) }
        : OWN_LIGHT;
      this.#world.setLight(OWN, { position, level, height: 24, softness: LOOK.softness, ...light });
    }
    if (this.#mood !== this.#moodTo) {
      if (this.#moodStart === 0) this.#moodStart = now;
      const part = clamp((now - this.#moodStart) / MOOD_MS);
      this.#mood = part === 1 ? this.#moodTo : blend(this.#moodFrom, this.#moodTo, part);
      this.#world.setGrade(gradeOf(this.#mood));
    }
  }

  #toward(mood: Mood): void {
    if (mood.every((value, i) => value === this.#moodTo[i])) return;
    this.#moodFrom = this.#mood;
    this.#moodTo = mood;
    this.#moodStart = 0;
  }

  /** The lamps seen, now or before. The radii on one tile add up, as on the server. */
  #gather(state: MapState): Map<string, Lamp> {
    const lamps = new Map<string, Lamp>();
    for (const [level, tiles] of state.levels) if (level <= this.#top) for (const [key, tile] of tiles) {
      for (const [at, { radius, color, flicker }] of (tile.lights ?? []).entries()) if (radius > 0 && color.some((part) => part !== 0)) {
        lamps.set(`${level} ${key} room ${at}`, { level, x: tileX(key) + 0.5, y: tileY(key) + 0.5, radius, color: [...color], flicker, count: 1, tile: [tileX(key), tileY(key)], height: 20 });
      }
      for (const object of tile.objects.values()) {
        const { emitter } = object;
        if (!emitter || emitter.radius <= 0 || emitter.color.every((part) => part === 0) || emitter === this.#own) continue;
        const kind = object.layer % 7;
        const ground = kind === LayerKind.FLOOR || kind === LayerKind.FLOOR_MASK;
        // Whole fields of lava share a light for every four tiles.
        const [x, y] = ground ? [Math.floor(tileX(key) / 2) * 2, Math.floor(tileY(key) / 2) * 2] : [tileX(key), tileY(key)];
        // What is drawn after a wall hangs on its front, unless it has a place of its own on the tile.
        const front = object.off ? undefined : kind === LayerKind.EFFECT || kind === LayerKind.WALL ? this.#pieces(tile) : undefined;
        const [dx, dy] = front?.some(({ south }) => south) ? [0, FRONT] : front?.some(({ east }) => east) ? [FRONT, 0] : [0, 0];
        const [right, down] = object.off ?? [0, 0];
        const name = `${level} ${x} ${y}${ground ? ' ground' : dx || dy ? ' front' : object.off ? ` ${object.layer}` : ''}`;
        const known = lamps.get(name);
        if (known) {
          if (!ground) known.radius += emitter.radius;
          else {
            known.x += tileX(key) + 0.5;
            known.y += tileY(key) + 0.5;
          }
          known.count += 1;
          continue;
        }
        lamps.set(name, {
          level, x: tileX(key) + 0.5 + right + dx, y: tileY(key) + 0.5 + down + dy, radius: emitter.radius, color: [...emitter.color], count: 1, tile: [tileX(key), tileY(key)],
          height: (kind === LayerKind.WALL ? 44 : ground ? 6 : 20) + aboveFloor(tile, object),
          flicker: emitter.flicker || (object.animated !== undefined && emitter.color[0] > emitter.color[1] && emitter.color[1] > emitter.color[2]),
        });
      }
    }
    for (const [name, found] of lamps) if (name.endsWith('ground')) {
      found.x /= found.count;
      found.y /= found.count;
      found.tile = [Math.floor(found.x), Math.floor(found.y)];
    }
    const far = ({ x, y }: Lamp) => Math.hypot(x - state.player.x, y - state.player.y);
    const near = [...lamps].sort(([, a], [, b]) => far(a) - far(b)).slice(0, MAXIMUM_LIGHTS);
    // As `apply` sends them: one more on top, and the renderer always has level 0.
    const levels = [...new Set([0, ...this.#roofs.keys(), Math.max(...this.#roofs.keys()) + 1])];
    let samples = 0;
    const count = near.findIndex(([, found]) => (samples += samplesOf(found, levels)) > MAXIMUM_SAMPLES);
    this.#isCrowded = count >= 0 || near.length < lamps.size;
    return !this.#isCrowded ? lamps : new Map(count < 0 ? near : near.slice(0, count));
  }

  #place(lamps: ReadonlyMap<string, Lamp>, outdoors: boolean): void {
    this.strength = outdoors ? this.#daylight.lamps : 1;
    for (const [name, { id }] of this.#lamps) if (!lamps.has(name)) {
      this.#world.setLight(id, null);
      this.#lamps.delete(name);
    }
    for (const [name, found] of lamps) {
      const { radius, strength } = lamp(found.radius);
      const color = tone(found.color, strength * this.strength);
      const text = JSON.stringify([found, color]);
      const known = this.#lamps.get(name);
      if (known?.text === text) continue;
      const id = known?.id ?? this.#next++;
      this.#lamps.set(name, { id, text });
      this.#world.setLight(id, {
        position: [found.x, found.y], level: found.level, height: clamp(found.height, 0, 4096), radius, color, softness: LOOK.softness,
        ...(found.flicker && { flicker: { depth: LOOK.flicker, millis: 110 + (id % 5) * 17 } }),
      });
    }
  }

  /** `kept` is how a level above the player looked from outdoors. */
  #walls(state: MapState, grid: Grid, level: number, kept: Level | undefined): void {
    const bodies = new Uint8Array(grid.size);
    const sides = new Uint8Array(grid.size * 4);
    const floors = new Uint8Array(grid.size);
    const tiles = state.levels.get(level);
    for (const [key, tile] of kept ? new Map([...(tiles ?? []), ...kept]) : tiles ?? []) {
      const at = grid.at(key);
      if (at < 0) continue;
      const { occluder } = tile;
      // The faces the server closes besides follow the player's sight; only what stands there counts.
      const pieces = this.#pieces(tile);
      // A shape stands on the edges of its tile, and light reaches it there.
      if (pieces) for (const piece of pieces) stops(piece).forEach((stop, side) => (sides[at * 4 + side] = Math.max(sides[at * 4 + side]!, stop)));
      else if (occluder.bits & Bit.BLOCKS && occluder.sides === 0xffff) bodies[at] = 255;
      else for (let side = 0; side < 4; side += 1) sides[at * 4 + side] = ((occluder.sides >> (side * 4)) & 15) * 17;
      floors[at] = occluder.down * 17;
    }
    // This level's floor is the roof of the one below.
    const below = this.#roofs.get(level - 1);
    if (below) for (let at = 0; at < grid.size; at += 1) floors[at] = Math.max(floors[at]!, below[at]!);
    if (tiles !== undefined) this.#bare.delete(level);
    else if (level !== 0 && !this.#bare.has(level)) {
      this.#bare.add(level);
      this.#sent.forget(`${level}`);
      this.#sent.forget(`ambient ${level}`);
      this.#world.setLevel(level, { elevation: level * STOREY }).setAmbient(level, null);
    }
    if (this.#sent.changed(`${level}`, grid.place.origin, bodies, sides, floors)) this.#world.setWalls(level, { ...grid.place, bodies, sides, floors });
  }

  /** How bright each tile is without lamps: what the server says of it, and the sky's own light. */
  #ambient(state: MapState, grid: Grid, level: number, lamps: ReadonlyMap<string, Lamp>, sky: boolean): void {
    const shown = new Float32Array(grid.size);
    for (const found of lamps.values()) {
      if (Math.abs(found.level - level) > 1) continue;
      const [x, y] = found.tile;
      for (let dy = -4; dy <= 4; dy += 1) for (let dx = -4; dx <= 4; dx += 1) {
        const at = grid.index(x + dx, y + dy);
        if (at >= 0) shown[at]! += serverLight(found.radius, Math.hypot(dx, dy, found.level - level)) * WIRE;
      }
    }
    const shares = new Uint8Array(grid.size * 3);
    const roof = this.#roofs.get(level)!;
    const put = (to: Uint8Array, at: number, light: number) => {
      const share = sky ? 1 - (1 - INDOORS) * (roof[at]! / 255) : 0;
      for (let c = 0; c < 3; c += 1) {
        const value = Math.sqrt(Math.max(0, light) / DAYLIGHT + (this.#daylight.ambient[c]! * share) ** 2);
        // Nothing at all marks tiles that are not known.
        to[at * 3 + c] = Math.max(1, Math.round(clamp(value / AMBIENT) * 255));
      }
    };
    for (const [key, tile] of state.levels.get(level) ?? []) {
      const at = grid.at(key);
      if (at < 0) continue;
      const byte = tile.local[0] ?? 0;
      const coarse = (((byte & 31) ^ 16) - 16) * COARSE;
      // Lamps the player never saw show only in the coarse light; the others are drawn themselves.
      let light = tile.light[0]! + (coarse > 0 ? Math.max(0, coarse - shown[at]!) : coarse);
      if (byte & Bit.OVERRIDE) light += DAYLIGHT;
      if (byte & Bit.VISION) light = Math.max(light, VISION_FLOOR);
      put(shares, at, light);
    }
    // A wall shows the light before it, also where the player never saw the ground: at least the light of the sky there.
    const before = new Uint8Array(shares.length);
    for (const at of this.#shapes.get(level)!) for (const front of [at + 1, at + grid.place.width]) {
      if (at >= 0 && front < grid.size && shares[front * 3] === 0) put(before, front, 0);
    }
    const part = grid.part(state.levels.get(level)!);
    const [tiles, front] = [grid.spread(shares, part, 3), grid.cut(before, part, 3)];
    for (let at = 0; at < tiles.length; at += 1) if (front[at]! > tiles[at]!) tiles[at] = front[at]!;
    if (this.#sent.changed(`ambient ${level}`, [...part.origin, part.width], tiles)) this.#world.setAmbient(level, { ...part, tiles });
  }
}

/** What the shadows of a lamp cost: every tile around it, on each level it reaches, and between them. */
const samplesOf = ({ level, height, radius: sent }: Lamp, levels: readonly number[]): number => {
  const { radius } = lamp(sent);
  const [low, high] = [height - radius * LIGHT_TILE, height + radius * LIGHT_TILE];
  // A level takes light on its floor and, for what stands there, up to where lamps are weakest.
  const reached = Math.max(1, levels.filter((other) => (other - level) * STOREY < high && (other - level) * STOREY + FADE_HEIGHT > low).length);
  return (2 * radius + 2) ** 2 * (2 * reached - 1) * LOOK.steps ** 2;
};

const tone = (color: readonly [number, number, number], strength: number): [number, number, number] => {
  const peak = Math.max(...color) / strength;
  return [color[0] / peak, color[1] / peak, color[2] / peak];
};
