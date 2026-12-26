import type { Effect } from '../play/effects.ts';
import { LayerKind, SUB_LAYERS, tileKey, tileX, tileY, type MapObject, type MapState, type MapUpdate, type Tile } from '../world/map.ts';
import type { Look } from '../world/magic/looks.ts';
import type { At, Lasting, Magic, Moment } from '../world/magic/magic.ts';
import { bleeds, FLIGHT, type Spell } from '../world/magic/names.ts';

const TICK_MS = 125;
/** A step in the air lasts a little longer than until the next one is told, so that nothing stops in between. */
const STEP_MS = TICK_MS * 1.25;
/** So far can something be from where it was before and still be the same one: a tile, or two if the server skipped one. */
const STRIDE = 2;
/** What happened while nobody was looking, as in a background tab, is over. */
const STALE_MS = 500;
/** So long until a glow that stays is seen again. One that somebody casts is over before. */
const AGAIN_MS = 1000;
/** Far more than there are at once, of whatever the work grows with: a server can tell of thousands. */
const MOST = 200;
/** The bits of an object's state, and what shows of them. */
const STATES: readonly (readonly [number, Look])[] = [[1, 'asleep'], [2, 'dazed'], [4, 'paralysed'], [8, 'scared'], [16, 'blind']];
/** The steps along x and y for the directions 1 to 8. */
const STEPS = [[0, 0], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]] as const;

type Point = readonly [number, number];
type Flying = Extract<Spell, { kind: 'flies' }>;

interface Flight {
  readonly key: string;
  readonly spell: Flying;
  readonly level: number;
  subLayer: number;
  height: number;
  /** The last tile that was told, and the step that brought it there. */
  tile: Point;
  step: Point;
  /** Where it was going before it was told last. One that cannot go on turns round on its tile. */
  before: Point;
  from: Point;
  to: Point;
  start: number;
}

/** A spell on a tile, as it was told. */
interface Sighting { readonly spell: Spell; readonly object: MapObject; readonly level: number; readonly tile: Point; readonly step: Point }

/** What matters of a tile: its spells by layer, who is there in which condition, and the name of a creature. */
interface Here { readonly spells: Map<number, Sighting>; readonly living: { readonly who: string; readonly looks: readonly Look[] }[]; name: string }

const apart = ([a, b]: Point, [c, d]: Point): number => Math.max(Math.abs(a - c), Math.abs(b - d));
const subOf = ({ layer }: MapObject): number => Math.floor(layer / SUB_LAYERS);

/** Where a spell is: a larger one is named on one of its two by two tiles, and is in the middle of them. */
function middle(x: number, y: number, { part }: MapObject): Point {
  return part === undefined || part >> 4 !== 3 ? [x, y] : [x - (part & 1) + 0.5, y - ((part & 15) >> 1) + 0.5];
}

/** The step in which something points: its animation says so, or the name of its picture, such as `firebolt.141` for direction 4. */
const pointing = ({ animated }: MapObject, name: string): Point => STEPS[animated ? animated.direction - 1 : Number(/\.\d(\d)\d$/.exec(name)?.[1] ?? 0)] ?? STEPS[0];

/** What shows of something that works on the player. */
function shown({ key, name }: Effect): Look | undefined {
  if (key.startsWith('poison:') || key.startsWith('disease:')) return 'poisoned';
  if (key === 'condition:paralysis') return 'paralysed';
  // These have keys that say nothing.
  return ({ slowness: 'slowed', confusion: 'dazed', blindness: 'blind' } as const)[name.toLowerCase()];
}

/**
 * What Classic tells of magic. Its spells are objects on tiles that have no numbers and are told anew on each tile, so this
 * finds out which of them is which from one update to the next. Nothing here says who cast a spell, because the server does not.
 */
export class ClassicMagic implements Magic {
  /** What works on the player, which the server tells apart from the map. */
  own: () => readonly Effect[] = () => [];
  /** The tiles that have any of it, by level. */
  readonly #tiles = new Map<number, Map<number, Here>>();
  readonly #flights = new Map<Sighting, Flight>();
  /** What a bolt has left on the tiles behind it: the server keeps it there, and tells the next tile as another one. */
  readonly #trails = new Map<Sighting, string>();
  /** Those that are on the last part of their way. */
  #last: Flight[] = [];
  /** The glows that may stay, and when each is due again. */
  readonly #glows = new Map<Sighting, number>();
  #waiting: { readonly due: number; readonly moment: Moment }[] = [];
  #next = 1;

  told({ state, reset, changed, hits }: MapUpdate, spellOf: (object: MapObject) => Spell | undefined, nameOf: (object: MapObject) => string, now: number): void {
    if (reset) {
      this.#tiles.clear();
      this.#flights.clear();
      this.#trails.clear();
      this.#glows.clear();
      [this.#last, this.#waiting] = [[], []];
    }
    // Whoever was killed is not there any more.
    const names = hits.map(({ level, x, y }) => this.#tiles.get(level)?.get(tileKey(x, y))?.name);
    const [gone, come] = this.#compare(state, reset, changed, spellOf, nameOf);
    const ended = this.#follow(gone, come, now);
    const glows = new Map(gone.flatMap((each) => (this.#glows.has(each) ? [[`${each.level} ${each.tile} ${each.spell.look}`, this.#glows.get(each)!] as const] : [])));
    for (const each of gone) this.#glows.delete(each);
    for (const sighting of come) {
      const { spell, level, tile } = sighting;
      if (spell.kind !== 'once') continue;
      if (spell.again) {
        if (this.#glows.size < MOST) this.#glows.set(sighting, glows.get(`${level} ${tile} ${spell.look}`) ?? now);
      } else if (!reset && !gone.some((each) => each.spell === spell && each.level === level && apart(each.tile, tile) === 0)) this.#happens(spell.look, this.#on(sighting), now);
    }
    for (const [each, { level, x, y, subLayer, kind, value }] of hits.entries()) {
      if (kind === 'miss' || kind === 'heal' || state.levels.get(level)?.get(tileKey(x, y))?.fog !== false) continue;
      const here = this.#tiles.get(level)?.get(tileKey(x, y));
      const near = (flights: Iterable<Flight>, most: number) => [...flights].filter((flight) => flight.level === level && apart(flight.tile, [x, y]) <= most).sort((a, b) => apart(a.tile, [x, y]) - apart(b.tile, [x, y]))[0];
      // Bolts go through whoever they hit, or stay before them, and balls end there or right before.
      const aims = [...this.#flights.values()].find((flight) => flight.level === level && [flight.step, flight.before].some(([dx, dy]) => (dx !== 0 || dy !== 0) && flight.tile[0] + dx === x && flight.tile[1] + dy === y));
      const by = near(this.#flights.values(), 0) ?? aims ?? near(ended, 1);
      const at: At = { level, x, y, ...(subLayer !== undefined && { subLayer }) };
      let [due, magic] = [now, by?.spell.hit];
      if (by) {
        // It goes on to whom it hit, but not back.
        if (apart(by.to, [x, y]) > 0 && apart(by.tile, [x, y]) > 0) [by.from, by.to, by.start] = [this.#where(by, now), [x, y], now];
        // One that stays on its tile has been there for long.
        due = Math.max(now, by.start + STEP_MS);
      } else for (const { spell, level: on, tile } of [...here?.spells.values() ?? [], ...gone]) if (spell.kind !== 'once' && on === level && apart(tile, [x, y]) === 0) magic ??= spell.hit;
      this.#happens(magic ?? 'hit-sparks', at, due);
      if (!magic && (value > 0 || kind === 'kill') && bleeds(names[each] || here?.name || '')) this.#happens('blood', at, due);
      if (kind === 'kill') this.#happens('fall', at, due);
    }
    // A ball bursts where fire or ice comes up. Anywhere else it is only out of sight. If it hit somebody, it went on to them.
    for (const flight of ended) if (flight.spell.ends && come.some(({ spell, level, tile }) => spell.kind === 'lies' && level === flight.level && apart(tile, flight.tile) <= 1)) {
      this.#happens(flight.spell.ends, this.#at(flight, flight.to), Math.max(now, flight.start + STEP_MS));
    }
  }

  /** Which spells went and came with an update. */
  #compare(state: MapState, reset: boolean, changed: MapUpdate['changed'], spellOf: (object: MapObject) => Spell | undefined, nameOf: (object: MapObject) => string): readonly [Sighting[], Sighting[]] {
    const [gone, come]: [Sighting[], Sighting[]] = [[], []];
    for (const [level, tiles] of this.#tiles) if (!state.levels.has(level)) {
      for (const { spells } of tiles.values()) gone.push(...spells.values());
      this.#tiles.delete(level);
    }
    for (const [level, tiles] of state.levels) {
      const known = this.#tiles.get(level) ?? new Map<number, Here>();
      this.#tiles.set(level, known);
      for (const key of reset ? tiles.keys() : changed.get(level) ?? []) {
        const before = known.get(key);
        const here = this.#look(state, level, key, tiles.get(key), before, spellOf, nameOf);
        for (const [layer, sighting] of before?.spells ?? []) if (here?.spells.get(layer) !== sighting) gone.push(sighting);
        for (const [layer, sighting] of here?.spells ?? []) if (before?.spells.get(layer) !== sighting) come.push(sighting);
        if (here) known.set(key, here);
        else known.delete(key);
      }
    }
    return [gone, come];
  }

  /** What matters of a tile now, if anything does. */
  #look({ player }: MapState, level: number, key: number, tile: Tile | undefined, before: Here | undefined, spellOf: (object: MapObject) => Spell | undefined, nameOf: (object: MapObject) => string): Here | undefined {
    // What is remembered of a tile out of sight may be over.
    if (!tile || tile.fog) return undefined;
    const here: Here = { spells: new Map(), living: [], name: '' };
    for (const [layer, object] of tile.objects) {
      const kind = layer % SUB_LAYERS;
      if (kind === LayerKind.LIVING) {
        const isOwn = level === player.level && key === tileKey(player.x, player.y) && subOf(object) === player.subLayer;
        const who = object.target ? `${object.target.id}` : isOwn ? 'self' : undefined;
        // Of a larger creature only one tile has the picture.
        if (object.face !== 0) here.name = nameOf(object);
        const looks = STATES.flatMap(([bit, look]) => (object.flags & bit ? [look] : []));
        if (who && looks.length > 0) here.living.push({ who, looks });
      } else if (object.face !== 0) {
        const known = before?.spells.get(layer);
        if (known?.object === object) here.spells.set(layer, known);
        else {
          const spell = spellOf(object);
          if (spell) here.spells.set(layer, { spell, object, level, tile: middle(tileX(key), tileY(key), object), step: pointing(object, nameOf(object)) });
        }
      }
    }
    return here.spells.size > 0 || here.living.length > 0 || here.name !== '' ? here : undefined;
  }

  /** Joins what flew before with what flies now. Returns those of which nothing more is known. */
  #follow(gone: readonly Sighting[], come: readonly Sighting[], now: number): Flight[] {
    // The same trail, told anew.
    for (const before of gone) {
      const key = this.#trails.get(before);
      this.#trails.delete(before);
      const after = key === undefined ? undefined : come.find((each) => each.spell === before.spell && each.level === before.level && apart(each.tile, before.tile) === 0 && !this.#trails.has(each));
      if (after) this.#trails.set(after, key!);
    }
    const left = new Set(gone);
    const pairs: { readonly before: Sighting; readonly after: Sighting; readonly cost: number }[] = [];
    for (const [before, flight] of this.#flights) {
      const stays = !left.has(before);
      if (stays && !flight.spell.trail) continue;
      const expected: Point = [flight.tile[0] + flight.step[0], flight.tile[1] + flight.step[1]];
      for (const after of come) {
        const far = apart(after.tile, flight.tile);
        if (after.spell !== before.spell || after.level !== before.level || far > STRIDE || this.#trails.has(after)) continue;
        // One that is still where it was has gone on, if there is another right beside it and not behind.
        if (stays && (far !== 1 || (after.tile[0] - flight.tile[0]) * flight.step[0] + (after.tile[1] - flight.tile[1]) * flight.step[1] <= 0)) continue;
        // The nearest to where it was going. One that turned, as lightning at a wall, is still better than a new one.
        pairs.push({ before, after, cost: Math.hypot(after.tile[0] - expected[0], after.tile[1] - expected[1]) + far / 10 + (stays ? 1 : 0) });
      }
    }
    pairs.sort((a, b) => a.cost - b.cost);
    const taken = new Set<Sighting>();
    const moved: Sighting[] = [];
    for (const { before, after } of pairs) {
      const flight = this.#flights.get(before);
      if (!flight || taken.has(after)) continue;
      taken.add(after);
      this.#flights.delete(before);
      this.#flights.set(after, flight);
      if (flight.spell.trail) moved.push(before);
      const step: Point = [after.tile[0] - flight.tile[0], after.tile[1] - flight.tile[1]];
      flight.from = this.#where(flight, now);
      flight.before = flight.step;
      if (after.step[0] !== 0 || after.step[1] !== 0) flight.step = after.step;
      else if (step[0] !== 0 || step[1] !== 0) flight.step = [Math.sign(step[0]), Math.sign(step[1])];
      [flight.tile, flight.to, flight.start] = [after.tile, after.tile, now];
      [flight.subLayer, flight.height] = [subOf(after.object), FLIGHT + (after.object.height ?? 0)];
    }
    for (const before of moved) if (this.#trails.size < MOST) {
      // What it leaves behind may be told anew just now, or be the head of the next bolt.
      const behind = left.has(before) ? come.find((each) => each.spell === before.spell && each.level === before.level && apart(each.tile, before.tile) === 0 && !taken.has(each) && !this.#trails.has(each)) : before;
      if (behind) this.#trails.set(behind, `trail ${this.#next++}`);
    }
    for (const after of come) {
      if (after.spell.kind !== 'flies' || taken.has(after) || this.#trails.has(after) || this.#flights.size >= MOST) continue;
      const { tile, level, object, spell, step } = after;
      // From the near side of the first tile it is seen on. Where it came from is not told.
      const from: Point = [tile[0] - step[0] * 0.45, tile[1] - step[1] * 0.45];
      this.#flights.set(after, { key: `flight ${this.#next++}`, spell, level, subLayer: subOf(object), height: FLIGHT + (object.height ?? 0), tile, step, before: step, from, to: tile, start: now });
    }
    const ended: Flight[] = [];
    for (const before of gone) {
      const flight = this.#flights.get(before);
      if (!flight) continue;
      this.#flights.delete(before);
      ended.push(flight);
    }
    this.#last = [...this.#last.filter(({ start }) => now < start + STEP_MS), ...ended];
    return ended;
  }

  #where({ from, to, start }: Flight, now: number): Point {
    const part = Math.max(0, Math.min(1, (now - start) / STEP_MS));
    return [from[0] + (to[0] - from[0]) * part, from[1] + (to[1] - from[1]) * part];
  }

  #at({ level, subLayer, height }: Flight, [x, y]: Point): At { return { level, x, y, subLayer, height }; }

  /** The place of a spell on its tile. */
  #on({ level, object, tile: [x, y] }: Sighting): At { return { level, x, y, subLayer: subOf(object), height: object.height ?? 0 }; }

  #happens(of: Look, at: At, due: number): void {
    if (this.#waiting.length < MOST) this.#waiting.push({ due, moment: { look: of, at } });
  }

  *lasting(now: number): Generator<Lasting> {
    this.#last = this.#last.filter(({ start }) => now < start + STEP_MS);
    for (const flight of [...this.#flights.values(), ...this.#last]) yield { key: flight.key, look: flight.spell.look, at: this.#at(flight, this.#where(flight, now)) };
    for (const [{ spell, object, level, tile: [x, y] }, key] of this.#trails) {
      if (spell.kind === 'flies' && spell.trail) yield { key, look: spell.trail, at: { level, x, y, subLayer: subOf(object), height: FLIGHT + (object.height ?? 0) } };
    }
    for (const tiles of this.#tiles.values()) for (const { spells, living } of tiles.values()) {
      for (const sighting of spells.values()) {
        const { spell, level, tile: [x, y] } = sighting;
        if (spell.kind === 'lies') yield { key: `${level} ${x} ${y} ${spell.look}`, look: spell.look, at: this.#on(sighting) };
      }
      for (const { who, looks } of living) for (const look of looks) yield { key: `${who} ${look}`, look, at: { who } };
    }
    for (const each of this.own()) {
      const of = shown(each);
      if (of) yield { key: `self ${of}`, look: of, at: { who: 'self' } };
    }
  }

  happened(now: number): readonly Moment[] {
    for (const [sighting, next] of this.#glows) if (next <= now) {
      this.#glows.set(sighting, now + AGAIN_MS);
      this.#happens(sighting.spell.look, this.#on(sighting), now);
    }
    const due = this.#waiting.filter((each) => each.due <= now);
    if (due.length > 0) this.#waiting = this.#waiting.filter((each) => each.due > now);
    return due.flatMap(({ due: at, moment }) => (now - at < STALE_MS ? [moment] : []));
  }
}
