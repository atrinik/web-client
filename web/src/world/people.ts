import type { AnimationInput, FigurePoint, FigureStrip, World, WorldObjectInput } from '@seraphinastudios/tilewright-render';
import { Flag, type AnimationEntry } from '../assets/animations.ts';
import type { Sprite } from '../assets/art.ts';
import { FEET, type Body, type Figures, type Look, type Seated, type Size, type Trying, type Worn } from '../assets/figures.ts';
import type { Gear } from '../assets/looks.ts';
import { LayerKind, type MapObject } from './map.ts';
import { type Course, doneOf, newCourse, poseAt, type Posture, restAt, type Shot, wayTo } from './poses.ts';

/** Without a direction people face the viewer. */
const VIEWER = 4;
/** How many tiles the feet go in one round, two steps, and how quick a round can be. Whoever is faster than that slides, but still has steps. */
const GAITS = { walk: { stride: 0.8, round: 320 }, run: { stride: 3.4, round: 450 } } as const;
/** How long a round of the run may take. At the paces of the live server the feet would otherwise move in slow motion, so the steps are shorter there. */
const LONGEST_MS = 700;
/** Whoever is faster than the first, in tiles a second, runs, until they are slower than the second. The pace is a mean over about so long. On the live server
 *  it goes up and down with each tile, and more so when the tiles come unevenly, so the two are far apart. */
const [RUNS, WALKS, PACE_MS] = [3.2, 1.5, 120];
/** But first they walk so many tiles, so that nobody runs for a single step: the live server's go over 1.41 tiles at most, in 0.3 seconds. */
const SET_OUT = 1.5;
/** Whoever has not moved for so long stands. Between two steps there may be a frame without any way. */
const STOP_MS = 120;
/** How long each picture of a strike of people shows. */
const STRIKE_MS = 63;
/** How long somebody may be without a picture before the old one shows; the player's own character is not to be missing. */
const [PATIENCE_MS, OWN_PATIENCE_MS] = [3000, 100];
/** Whoever comes into sight shows plain clothes if the pictures of what they wear take longer than this. */
const PLAIN_MS = 500;
/** Whoever has a body whose pictures are not there yet shows the old one after this. On a fast line nobody sees that. */
const ABSENT_MS = 500;
/** For how long the own character then stays in the old one at most, so that it changes only once. */
const WHOLE_MS = 15_000;
/** For how long others may show their last picture while the right one is not there yet. Most come in the next frame. */
const LATE_MS = 150;
/** Whoever is so many tiles away at once did not walk. Slow devices draw five frames a second, and people go more than a tile in between. */
const JUMP = 3;
/** What the live server puts behind the names of some, which are still the same people. */
const MARKS = /( \[(OP|AFK)\])+$/;
/** Sitting down shows no picture for less than this, also for whoever is late, because the pictures were: it is never a jump. Standing up takes so long, and only shows. */
const [LEAST_MS, RISE_MS] = [60, 400];
/** Whoever comes into sight sitting does not stand first, unless the pictures take longer than this. */
const SEAT_MS = 1000;
/** So many ticks before a picture shows it is asked for, and how often to look. */
const [AHEAD, LOOK] = [40, 5];
/** How much lower the heads of those are who sit, in art pixels, whichever way they sit: as for the highest pose, so that nothing above them moves or hides them. */
/** Time without frames, as in a background tab, does not count. */
const FRAME_MS = 100;

/** Somebody who sits, is on the way down, or on the way up again. */
interface Seat {
  worn: Seated;
  /** What they sat in before, while there is no picture of that yet. */
  before: Seated | undefined;
  /** Nobody in the world: it asks for the pictures that come next. */
  ahead: Seated;
  soon: { readonly at: number; readonly actions: readonly string[] };
  /** How many pictures of the way down are behind them, and that way. */
  down: number;
  way: readonly Shot[];
  readonly course: Course;
}

/** Somebody with a bow in the hand, whose pictures for that are there. */
interface Archer {
  readonly worn: Seated;
  /** Nobody in the world: it asks for the pictures to draw it, until they are there. */
  ahead: Seated | undefined;
  /** They show, and for how long the right one has not been there. */
  shows: boolean;
  late: number;
}

interface Person {
  name: string;
  /** What their name and their choices give them, and that with what they wear. */
  plain: Look;
  look: Look;
  size: Size;
  /** What they wear, and what they wore before while there is no picture of that yet. */
  worn: Worn;
  before: Worn | undefined;
  /** The same things once more, to walk or stand in while the pictures for something else are not there, and for how long they have not been. */
  spare: Worn | undefined;
  late: number;
  /** What the server says that they wear, and whether they have just shot; `known` is the look that this gave, and what it was made from. */
  gear: Gear | undefined;
  shoots: boolean;
  known: { readonly of: readonly unknown[]; readonly look: Look } | undefined;
  /** For how long they have been putting on what they wear now. */
  changing: number;
  /** What they do not have all pictures of yet in what they wear now. Only the own character waits for all of them. */
  tries: readonly Trying[];
  facing: number;
  strikes: boolean;
  aims: MapObject['aims'];
  /** The spell that they cast, and the last one that has shown. */
  casts: MapObject['casts'];
  cast: number;
  hurts: boolean;
  falls: boolean;
  isOwn: boolean;
  zoom: readonly [number, number];
  /** Their old picture, once it has arrived. */
  old: () => AnimationInput | undefined;
  /** Where they are, how far they have come since the last frame, how much of a round of steps they have done, and for how long they have stood. */
  x: number;
  y: number;
  way: number;
  step: number;
  stood: number;
  /** How fast they are, in tiles a second, when they last came on, how far they have come since they stood, and whether they run. */
  pace: number;
  moved: number;
  come: number;
  runs: boolean;
  /** They are elsewhere since the last frame, without a way that could be told. */
  jumps: boolean;
  /** What they do that is shown to its end, such as a strike, and when it ends. */
  deed: Deed | undefined;
  /** How long there has been no picture of the fall of one who is dead. */
  upright: number;
  /** What they are to show, which the last picture that there is may not be. */
  wants: string;
  until: number;
  seat: Seat | undefined;
  archer: Archer | undefined;
  /** The same things with an empty hand, to cast a spell, and what it was made from. */
  free: { readonly from: Look; readonly worn: Worn } | undefined;
  /** For how long they have been waiting for a picture since those of their body are there, and for how long for these. */
  waited: number;
  absent: number;
  /** What the world shows of them: a strip at one of its moments, the old picture, or nothing. */
  shows: FigureStrip | 'old' | 'nothing';
  moment: number;
  /** The world was given that picture once more, which may be of another size or side by now. */
  again: boolean;
  picture: Pick<WorldObjectInput, 'animation' | 'scale'>;
}

/**
 * Everybody in the world who is drawn as one of the new people. The scene says who they are, where they stand and what they
 * do; this gives them their pictures, all in one place: the renderer refuses a frame with a picture that the library has taken back.
 */
export class People {
  readonly #world: World;
  readonly #figures: Figures;
  readonly #animations: readonly AnimationEntry[];
  readonly #all = new Map<number, Person>();
  #clock = 0;
  #size: Size = 'fine';
  /** The player's own character, which has another number on each map. */
  #own: Person | undefined;
  /** What it wears, whether it shoots, and which of the things could be shown when that was looked up. */
  #gear: Gear | undefined;
  #shoots = false;
  #known: { readonly of: readonly unknown[]; readonly look: Look; readonly other: Look } | undefined;
  /** Nobody in the world: it asks for the pictures of the own character's spells, until they are there. */
  #spells: { readonly look: Look; readonly size: Size; readonly facing: number; worn: Worn | undefined } | undefined;
  /** Its look with the bow in the hand, or without: the pictures of that are loaded before it shoots. */
  #other: { readonly look: Look; readonly size: Size; tries: readonly Trying[]; archer?: Archer | undefined } | undefined;
  #tried = 0;
  /** The pictures of worn things that could be loaded in the last frame, by their version. */
  #version = 0;
  /** How many pictures are waited for: of those who do not show yet, and before the game begins those that all need. */
  pending = 0;

  constructor(world: World, figures: Figures, animations: readonly AnimationEntry[]) {
    this.#world = world;
    this.#figures = figures;
    this.#animations = animations;
  }

  /** What somebody is called in the lists of pictures. */
  #kind({ layer, animated, face }: MapObject): string | undefined { return layer % 7 === LayerKind.LIVING && animated ? this.#animations[face]?.name : undefined; }

  /** The body of whoever is one of the new people. All others keep their pictures. */
  #body(object: MapObject): Body | undefined {
    const kind = this.#kind(object);
    return kind === undefined ? undefined : this.#figures.body(kind, object.gear?.chosen);
  }

  /** What stands in for the picture of an object while its size is worked out; nothing if it is none of the new people. */
  still(object: MapObject): Sprite | undefined {
    const body = this.#body(object);
    return body === undefined ? undefined : this.#figures.still(body);
  }

  /** Gives an object its picture, now and in every frame until it is gone. Any other object stays as it is. */
  dress(input: WorldObjectInput, object: MapObject, isOwn: boolean, old: () => AnimationInput | undefined): WorldObjectInput {
    const body = this.#body(object);
    if (!body) {
      this.#all.delete(input.id);
      return input;
    }
    // Neither gear nor choices show on whoever always looks the same.
    const fixed = this.#figures.fixed(this.#kind(object)!);
    const adult = this.#figures.dressing(this.#kind(object)!);
    const name = adult ? '' : (object.name ?? '').replace(MARKS, '');
    const gear = fixed ? undefined : adult ? adult.gear : object.gear;
    const plain = fixed ?? this.#figures.look(body, name, gear?.chosen);
    const direction = object.animated!.direction;
    const now = { name, facing: direction > 1 ? Math.min(8, direction - 1) : VIEWER, strikes: (object.animated!.flags & Flag.ATTACKING) !== 0 && !object.aims, aims: object.aims, casts: object.casts, hurts: object.hurts ?? false, falls: object.falls ?? false, isOwn, zoom: input.scale ?? [1, 1], old, gear, shoots: object.shoots ?? false };
    const { texture: _, frame: __, pivot: ___, ...rest } = input;
    let person = this.#all.get(input.id);
    if (!person) {
      const size = this.#size;
      const own = isOwn ? this.#own : undefined;
      const look = isOwn || !now.gear ? plain : this.#figures.dressed(size, plain, now.gear, now.shoots);
      person = {
        ...now, plain, look, size, worn: this.#figures.wear(size, look), before: undefined, spare: undefined, late: 0, known: undefined, changing: 0, tries: [], x: NaN, y: NaN, way: 0, step: (input.id * 0.618) % 1, stood: Infinity,
        pace: 0, moved: 0, come: 0, runs: false, jumps: false, deed: undefined, cast: 0, upright: 0, wants: 'idle', until: 0, seat: undefined, archer: undefined, free: undefined, waited: 0, absent: 0, shows: 'nothing', moment: 0, again: false, picture: this.#nothing(plain),
      };
      // It goes on with what it had on, also if it was just changing.
      if (own) Object.assign(person, { look: own.look, size: own.size, tries: own.tries, worn: this.#again(own.worn), before: own.before && this.#again(own.before), seat: own.seat, waited: own.waited, absent: own.absent });
      this.#all.set(input.id, person);
    } else {
      Object.assign(person, now, { plain });
      person.again = true;
    }
    if (isOwn) this.#own = person;
    const look = this.#lookOf(person);
    if (person.look !== look) this.#change(person, look, person.size);
    return { ...rest, ...person.picture };
  }

  /** Whether there are pictures of somebody who dies. Whoever shows nothing new so far goes at once. */
  falls(id: number): boolean {
    const person = this.#all.get(id);
    return person !== undefined && typeof person.shows === 'object' && (person.before ?? person.worn).wardrobe.falls;
  }

  /** Tells of others who are to show as soon as the game begins. */
  expect(others: Iterable<MapObject>, zoom: number): void {
    for (const object of others) {
      const body = this.#body(object);
      if (body !== undefined) this.#figures.expect(sizeOf(zoom), body);
    }
  }

  /** Tells where somebody is, between tiles as well. Objects that are none of the new people may be told of, too. */
  at(id: number, x: number, y: number): void {
    const person = this.#all.get(id);
    if (!person) return;
    const way = Math.hypot(x - person.x, y - person.y);
    if (way < JUMP) person.way += way;
    else person.jumps = true;
    [person.x, person.y] = [x, y];
  }

  /** The same look for somebody else: two who do different things cannot share a figure. What it shows goes over. */
  #again(worn: Worn): Worn { return this.#figures.wear(worn.size, worn.look, worn); }

  /**
   * Where what somebody holds is in the picture that shows at this moment, from the hand to its end, in art pixels from the feet. Call it after `frame`,
   * with the same clock. `away` while it does not show, and nothing if the pictures do not say.
   */
  held(id: number, thing: 'weapon' | 'bow', clock: number): { readonly grip: FigurePoint; readonly tip: FigurePoint } | 'away' | undefined {
    const person = this.#all.get(id);
    if (!person || typeof person.shows !== 'object') return thing === 'bow' ? 'away' : undefined;
    const { shows: { points }, picture: { animation }, zoom: [wide, high] } = person;
    if (person.shows.action === 'cast') return 'away';
    const [grips, tips] = [points.get(`${thing}.grip`), points.get(`${thing}.tip`)];
    if (!grips || !tips) return thing === 'bow' || points.has('bow.grip') ? 'away' : undefined;
    const { frames, phaseMillis = 0 } = animation!;
    let at = person.moment;
    if (frames.length > 1) {
      let left = (clock + phaseMillis) % frames.reduce((sum, { millis }) => sum + millis!, 0);
      at = Math.max(0, frames.findIndex(({ millis }) => (left -= millis!) < 0));
    }
    const [grip, tip] = [grips[at], tips[at]];
    const sized = ({ x, y, front }: FigurePoint) => ({ x: x * wide, y: y * high, front });
    return grip && tip ? { grip: sized(grip), tip: sized(tip) } : 'away';
  }

  /** What somebody looks like now. */
  #lookOf(person: Person): Look {
    if (person === this.#own) return this.#ownLook(person);
    const { plain, size, gear, shoots, known } = person;
    if (!gear) return plain;
    const of = [plain, size, gear, shoots, this.#figures.version];
    if (known && of.every((each, at) => each === known.of[at])) return known.look;
    const look = this.#figures.dressed(size, plain, gear, shoots);
    person.known = { of, look };
    return look;
  }

  /** What the own character looks like now. What the server says of it counts before what the page knows by itself. */
  #ownLook({ plain, size, gear = this.#gear }: Person): Look {
    if (!gear) return plain;
    const of = [plain, size, gear, this.#shoots, this.#figures.version];
    if (!this.#known || of.some((each, at) => each !== this.#known!.of[at])) {
      const [look, other] = [this.#shoots, !this.#shoots].map((shoots) => this.#figures.dressed(size, plain, gear, shoots)) as [Look, Look];
      this.#known = { of, look, other };
    }
    return this.#known.look;
  }

  /** Puts together another look, or another size. What shows until then stays asked for. */
  #change(person: Person, look: Look, size: Size): void {
    const worn = person.before ?? person.worn;
    // The files of the body may only just have come, and then nothing has shown.
    const last = worn.wardrobe.library ? worn : look === person.plain ? undefined : this.#figures.wear(size, person.plain);
    if (person === this.#own) {
      // The library would go on showing the last picture, whatever the character does meanwhile, and leave out what it cannot load.
      const worn = this.#figures.wear(size, look);
      Object.assign(person, { look, size, worn, before: last, tries: last ? this.#figures.tries(worn) : [] });
      this.#tried = 0;
      return;
    }
    // They go on in what they wore, whatever they do, until the first picture of the new things is there.
    // Whoever has not come into sight yet has nothing to go on in, and waits on as before.
    const before = person.before || typeof person.shows === 'object' ? last : undefined;
    Object.assign(person, { look, size, worn: this.#figures.wear(size, look), before, spare: undefined, changing: person.before ? person.changing : 0 });
  }

  /**
   * Asks for the picture of everybody and shows it. Call it just before the frame is drawn, with the same clock: the renderer takes no
   * picture that nobody asked for since the last frame. `hold` is told of all who cannot show yet, so that they do not appear meanwhile.
   * `gear` is what the own character wears, the same object while that does not change, and `shoots` whether it has just shot. `seats` has those who sit.
   */
  frame(clock: number, zoom: number, hold: (id: number) => void, gear?: Gear, shoots = false, seats?: ReadonlyMap<number, Posture>): void {
    const passed = Math.max(0, Math.min(FRAME_MS, clock - this.#clock));
    this.#clock = clock;
    this.#size = sizeOf(zoom);
    [this.#gear, this.#shoots] = [gear, shoots];
    this.#figures.work(this.#size, this.dressing);
    const isNews = this.#figures.version !== this.#version;
    this.#version = this.#figures.version;
    // What was chosen may have lost its picture, or have one again.
    if (isNews) for (const person of this.#all.values()) if (person.gear?.chosen) person.plain = this.#figures.look(person.plain.body, person.name, person.gear.chosen);
    // Before anybody else asks for pictures.
    this.#fit(passed);
    this.pending = 0;
    for (const [id, person] of this.#all) {
      if (!this.#world.get(id)) {
        this.#all.delete(id);
        continue;
      }
      if (person !== this.#own && (isNews || person.size !== this.#size)) {
        const isResized = person.size !== this.#size;
        person.size = this.#size;
        const look = this.#lookOf(person);
        if (isResized || person.look !== look || this.#figures.isStale(person.worn)) this.#change(person, look, this.#size);
      }
      person.stood = person.way > 0 ? 0 : person.stood + passed;
      this.#hurry(person, clock);
      // The picture that shows says how far a step goes. In both gaits the same foot is in front at the same moment, so one goes over into the other.
      const runs = typeof person.shows === 'object' && person.shows.action === 'run';
      const { stride, round } = GAITS[runs ? 'run' : 'walk'];
      const share = this.#figures.step(person.look.body);
      // Each frame adds its share of a round as long as it is now, so the feet go on from where they are when the pace changes.
      const length = runs ? Math.min(stride, Math.max(GAITS.walk.stride, (person.pace / share * LONGEST_MS) / 1000)) : stride;
      person.step = (person.step + Math.min(person.way / (length * share), passed / round)) % 1;
      person.way = 0;
      // Without the files of the body nothing is known of what is worn either.
      if (!person.worn.wardrobe.library && !person.before) {
        if (this.#wait(id, person, passed)) continue;
        this.pending += 1;
        hold(id);
        continue;
      }
      let strip = this.#strip(person, clock, passed);
      // Its body came late, and what it wears is only a moment behind. If the old picture shows by now, that stays until all of it is there.
      if (person === this.#own && person.absent > 0 && person.tries.length > 0 && person.waited < (person.absent >= ABSENT_MS ? WHOLE_MS : PLAIN_MS)) strip = undefined;
      if (person !== this.#own) this.#help(person, passed, strip !== undefined);
      const posture = seats?.get(id);
      const sits = this.#sit(person, posture, clock, passed);
      if (sits) this.#play(id, person, sits.strip, clock, sits.at, this.#figures.sinks(person.size, person.look, sits.strip.action, sits.at));
      else if (strip && !(posture && this.#isSeatComing(person, posture, passed))) this.#play(id, person, strip, clock);
      else if (!this.#wait(id, person, passed)) {
        this.pending += 1;
        hold(id);
      }
    }
    if (this.#figures.isOpening) this.pending += 1;
  }

  /** How much lower the head of somebody is who sits, in art pixels. */
  lower(id: number): number {
    const { seat, look, zoom } = this.#all.get(id) ?? {};
    return seat && seat.way.length > 0 ? this.#figures.sits(look!.body).lower * Math.min(1, seat.down / seat.way.length) * zoom![1] : 0;
  }

  /** Whether somebody who has just come into sight, or was in the old picture, sits already, and shows as soon as there are pictures of that. */
  #isSeatComing(person: Person, { seated, tick }: Posture, passed: number): boolean {
    if (person.isOwn || typeof person.shows === 'object' || tick < seated || person.waited + passed >= SEAT_MS) return false;
    return this.#figures.seats(person.size, person.look);
  }

  /** The picture of somebody who sits, is on the way down or on the way up; nothing for whoever stands, or as long as there is none. */
  #sit(person: Person, posture: Posture | undefined, clock: number, passed: number): { readonly strip: FigureStrip; readonly at: number } | undefined {
    const { look, size, facing } = person;
    // A step or a blow ends it at once: nobody slides over the ground half sitting. Nor does anybody get up to die.
    if (person.strikes || person.aims || person.falls || clock < person.until || person.stood < STOP_MS || (!posture && !person.seat)) return (person.seat = undefined);
    // The other body has other ways.
    if (person.seat && person.seat.worn.look.body !== look.body) person.seat = undefined;
    let { seat } = person;
    if (!posture && !seat) return undefined;
    if (!seat || seat.worn.look !== look || seat.worn.size !== size) {
      const worn = this.#figures.seat(size, look, seat?.worn);
      if (!worn && !seat) return undefined;
      if (worn) {
        const [ahead, soon] = [this.#figures.seat(size, look)!, { at: NaN, actions: [] }];
        // The library itself keeps the last picture, unless it is of another size.
        if (seat) Object.assign(seat, { worn, ahead, soon, before: seat.worn.size === size ? seat.before : seat.before ?? seat.worn });
        else person.seat = seat = { worn, ahead, soon, before: undefined, down: 0, way: [], course: newCourse() };
      }
    }
    const { worn, ahead } = seat!;
    const have = (action: string) => worn.pictures.get(action);
    let shot: Shot;
    if (posture) {
      const sits = this.#figures.sits(look.body);
      const way = wayTo(sits, poseAt(sits, posture, have, seat!.course).is, have);
      if (!way) return (person.seat = undefined);
      // Who is down stays down, although another pose has a longer way.
      if (seat!.way.length > 0 && seat!.down >= seat!.way.length) seat!.down = way.length;
      seat!.way = way;
      this.#ask(seat!, ahead, look.body, posture, facing, have);
      // Who comes into sight sitting has not just sat down.
      const down = person.shows === 'nothing' && posture.tick >= posture.seated ? way.length : Math.min(doneOf(posture, way.length), Math.max(seat!.down, 0) + passed / LEAST_MS);
      shot = down >= way.length ? restAt(sits, posture, have, seat!.course) : way[Math.floor(down)]!;
      const strip = worn.figure.strip(shot[0], facing);
      const isThere = strip?.action === shot[0] && strip.facing === facing;
      if (isThere) [seat!.down, seat!.before] = [down, undefined];
      if (isThere || !strip) return isThere ? { strip, at: shot[1] } : this.#last(person, seat!, shot[0]);
      return this.#still(person, strip);
    }
    seat!.down -= (passed * seat!.way.length) / RISE_MS;
    if (seat!.down <= 0) return (person.seat = undefined);
    shot = seat!.way[Math.min(seat!.way.length - 1, Math.floor(seat!.down))]!;
    if ((worn.pictures.get(shot[0]) ?? 0) <= shot[1]) return (person.seat = undefined);
    const strip = worn.figure.strip(shot[0], facing);
    if (!strip) return this.#last(person, seat!, shot[0]);
    return strip.action === shot[0] && strip.facing === facing ? { strip, at: shot[1] } : this.#still(person, strip);
  }

  /** The last picture there was, of what somebody sat in before. Its file may be of an older release, which does not know every pose. */
  #last(person: Person, { before }: Seat, action: string): { readonly strip: FigureStrip; readonly at: number } | undefined {
    const strip = before?.pictures.has(action) ? before.figure.strip(action, person.facing) : undefined;
    return strip && this.#still(person, strip);
  }

  /** Stays as it is until the right picture is there. */
  #still(person: Person, strip: FigureStrip): { readonly strip: FigureStrip; readonly at: number } {
    return { strip, at: Math.min(strip.animation.frames.length - 1, person.shows === strip ? person.moment : typeof person.shows === 'object' && person.shows.action === strip.action ? person.moment : Infinity) };
  }

  /** Sees to it that the pictures of the next moments are there in time. */
  #ask(seat: Seat, { figure }: Seated, body: Body, posture: Posture, facing: number, have: (action: string) => number | undefined): void {
    const at = Math.floor(posture.tick / LOOK);
    if (seat.soon.at !== at) {
      const course = { ...seat.course };
      const later = Array.from({ length: AHEAD / LOOK }, (_, step) => restAt(this.#figures.sits(body), { ...posture, tick: Math.max(posture.seated, posture.tick) + (step + 1) * LOOK }, have, course)[0]);
      seat.soon = { at, actions: [...new Set([...(posture.tick < posture.seated ? seat.way.map(([action]) => action) : []), ...later])] };
    }
    // One figure can only wait for one picture.
    for (const action of seat.soon.actions) {
      const strip = figure.strip(action, facing);
      if (strip?.action !== action || strip.facing !== facing) return;
    }
  }

  /** Sees to it that others do not wait too long for what they wear. */
  #help(person: Person, passed: number, isThere: boolean): void {
    const { before, worn, look, plain, size } = person;
    if (!before) {
      // Better in plain clothes, and with the hair of the body, than not at all. The old picture stays until the right one is there.
      if (isThere || person.shows === 'old' || person.waited < PLAIN_MS) return;
      const bare = plain.variant === undefined && !this.#figures.isCreature(plain.body) ? this.#figures.bare(plain.body, person.name, person.gear?.chosen) : plain;
      if (look !== bare) Object.assign(person, { before: this.#figures.wear(size, bare), changing: 0 });
      return;
    }
    person.changing += passed;
    if (person.changing < PATIENCE_MS) return;
    person.changing = 0;
    // In a full store there is only room for what takes the place of something else, and that of the same body and size. Whoever becomes another
    // keeps the old picture until there is room: to let go of it at once would leave some with none, since others may be first in line.
    if (before.wardrobe === worn.wardrobe && this.#figures.isFull(worn)) Object.assign(person, { worn: this.#figures.wear(size, look, before), before: undefined, spare: undefined });
  }

  /** The own character is still putting something on. */
  get dressing(): boolean { return (this.#own?.tries.length ?? 0) > 0; }

  /** Sees to what the own character wears, and that all pictures of it are there before it shows. */
  #fit(passed: number): void {
    const own = this.#own;
    if (!own) return;
    const isResized = own.size !== this.#size;
    own.size = this.#size;
    const look = this.#ownLook(own);
    if (isResized || own.look !== look || this.#figures.isStale(own.worn)) this.#change(own, look, this.#size);
    const rest = (tries: readonly Trying[]) => tries.filter(({ figure, action }) => figure.strip(action, own.facing)?.action !== action);
    own.tries = rest(own.tries);
    this.#tried += passed;
    if (own.tries.length > 0) {
      if (this.#tried < PATIENCE_MS) return;
      this.#tried = 0;
      // In a full store there is only room for what takes the place of something else.
      if (own.before?.wardrobe === own.worn.wardrobe && this.#figures.isFull(own.worn)) Object.assign(own, { worn: this.#figures.wear(own.size, look, own.before), before: undefined, tries: [] });
      return;
    }
    const other = (own.gear ?? this.#gear) && this.#known?.other;
    if (!other || other === look || !own.worn.wardrobe.library) return;
    if (this.#other?.look !== other || this.#other.size !== own.size) this.#other = { look: other, size: own.size, tries: this.#figures.tries(this.#figures.wear(own.size, other)) };
    this.#other.tries = rest(this.#other.tries);
    if (this.#other.tries.length > 0) return;
    const archer = this.#other.archer ??= this.#archer(own.size, other);
    if (archer?.worn.figure.strip('idle', own.facing)) this.#prepare(archer, own.facing);
  }

  /** Works out how fast somebody is, and whether they run. A frame without any way says nothing yet: the next step may only not have come. */
  #hurry(person: Person, clock: number): void {
    // The time up to a jump does not count for the way after it, or whoever runs would seem to be slow.
    if (person.jumps) person.moved = clock;
    else if (person.way > 0) {
      const took = Math.max(1, clock - person.moved);
      person.pace += ((person.way * 1000) / took - person.pace) * (1 - Math.exp(-took / PACE_MS));
      person.moved = clock;
      person.come += person.way;
    } else if (person.stood >= STOP_MS) [person.pace, person.come] = [0, 0];
    person.jumps = false;
    // Whoever takes shorter steps runs at a lower pace, too.
    person.runs = person.come > SET_OUT && person.pace > (person.runs ? WALKS : RUNS) * this.#figures.step(person.look.body);
  }

  #strip(person: Person, clock: number, passed: number): FigureStrip | undefined {
    // A blow that has begun is finished. Whoever is fast walks until the pictures to run are there: the last one may face another way.
    // Somebody may just have become a child, and the library refuses what the files do not have.
    const { worn: { wardrobe }, before } = person;
    const can = (deed: 'fights' | 'casts' | 'hurts' | 'falls') => (!wardrobe.library || wardrobe[deed]) && (before?.wardrobe ?? wardrobe)[deed];
    const goesOn = (deed: Person['deed']) => person.deed === deed && clock < person.until;
    const stands = person.stood >= STOP_MS;
    const aim = person.falls ? undefined : this.#aim(person, stands, goesOn);
    // The files may be there, but not the pictures.
    const hasBow = aim === 'shoot' && person.tries.length === 0 && person.archer?.worn.figure.strip('shoot', person.facing) !== undefined;
    // Whoever is hit on the way walks on, or they would slide.
    if (!stands && person.deed === 'hurt') person.deed = undefined;
    if (person === this.#own && stands && person.casts !== undefined && can('casts')) this.#learn(person);
    // Each spell shows once. Whoever has no pictures for it strikes.
    const isSpell = can('casts') && !!person.casts;
    const casts = can('casts') && (goesOn('cast') || (isSpell && person.strikes && person.casts !== person.cast));
    const action = person.falls && can('falls') ? 'fall' : casts ? 'cast' : can('fights') && ((person.strikes && !isSpell) || goesOn('strike') || (aim === 'shoot' && !hasBow)) ? 'strike' : stands && can('hurts') && (person.hurts || goesOn('hurt')) ? 'hurt' : stands ? 'idle' : person.runs && (person.before ?? person.worn).wardrobe.ran ? 'run' : 'walk';
    person.wants = action;
    // Nobody who is dead stands there.
    if (action !== 'fall' && person.falls && wardrobe.library) {
      person.upright = PATIENCE_MS;
      return undefined;
    }
    const free = action === 'cast' && !person.before ? this.#free(person) : undefined;
    let strip = person.tries.length === 0 ? (free ?? person.worn).figure.strip(action, person.facing) : undefined;
    // Nothing else is shown with an empty hand.
    if (free && strip?.action !== action) strip = person.worn.figure.strip(stands ? 'idle' : 'walk', person.facing);
    if (strip && person.before) Object.assign(person, { before: undefined, spare: undefined });
    const shown = this.#meanwhile(person, strip ?? person.before?.figure.strip(action, person.facing), action, passed);
    // In a full store the pictures of the fall may never come.
    person.upright = action !== 'fall' || shown?.action === 'fall' ? 0 : person.upright + passed;
    if (person.archer && action !== 'cast' && (aim || action === 'idle' || action === 'walk')) return this.#bow(person, person.archer, aim ?? action, passed) ?? shown;
    if (person.archer) person.archer.shows = false;
    return person.upright < PATIENCE_MS ? shown : undefined;
  }

  #archer(size: Size, look: Look, last?: Seated): Archer | undefined {
    const [worn, ahead] = [this.#figures.archer(size, look, last), this.#figures.archer(size, look)];
    return worn && { worn, ahead, shows: false, late: 0 };
  }

  /** Somebody in what they wear, but for what is in the hand to fight with. */
  #free(person: Person): Worn {
    const { look: from, size } = person.worn;
    if (person.free?.from !== from || person.free.worn.size !== size) person.free = { from, worn: this.#figures.wear(size, this.#figures.unarmed(size, from)) };
    return person.free.worn;
  }

  /** Has the pictures to cast a spell there before the own character does. */
  #learn({ worn: { look: armed, size }, facing }: Person): void {
    const look = this.#figures.unarmed(size, armed);
    if (this.#spells?.look !== look || this.#spells.size !== size || this.#spells.facing !== facing) this.#spells = { look, size, facing, worn: this.#figures.wear(size, look) };
    if (this.#spells.worn?.figure.strip('cast', facing)?.action === 'cast') this.#spells.worn = undefined;
  }

  /** Has the pictures to draw a bow there before somebody does. */
  #prepare(archer: Archer, facing: number): void { if (archer.ahead?.figure.strip('draw', facing)?.action === 'draw') archer.ahead = undefined; }

  /** What somebody does with their bow besides having it ready. The server says when they draw it and when the arrow flies; the rest follows. */
  #aim(person: Person, stands: boolean, goesOn: (deed: Deed) => boolean): 'draw' | 'shoot' | 'lower' | undefined {
    const { worn: { look, size }, aims } = person;
    // One figure for the same things, and none for whoever has put the bow away.
    if (person.archer?.worn.look !== look || person.archer.worn.size !== size) person.archer = this.#archer(size, look, person.archer?.worn);
    if (person.deed === 'shoot' && aims !== 'shoot' && !goesOn('shoot')) person.deed = undefined;
    if (aims === 'draw') return 'draw';
    // The arrow has left, and this goes on to its end.
    if (goesOn('shoot') || (aims === 'shoot' && person.deed !== 'shoot')) return 'shoot';
    // Nothing came of it. Whoever walks goes on at once, or they would slide for longer.
    if (person.deed === 'draw' && !aims) {
      if (stands && person.archer) return 'lower';
      person.deed = undefined;
    }
    return stands && goesOn('lower') ? 'lower' : undefined;
  }

  /** The picture of somebody with a bow in the hand; nothing as long as there is none, and then they show those that have always been there. */
  #bow(person: Person, archer: Archer, action: string, passed: number): FigureStrip | undefined {
    const { facing } = person;
    const strip = person.tries.length === 0 ? archer.worn.figure.strip(action, facing) : undefined;
    const isThere = strip?.action === action && strip.facing === facing;
    archer.late = isThere ? 0 : archer.late + passed;
    if (!strip || (!isThere && (!archer.shows || archer.late >= LATE_MS))) {
      archer.shows = false;
      return undefined;
    }
    archer.shows = true;
    this.#prepare(archer, facing);
    if (isThere) person.wants = action;
    return strip;
  }

  /**
   * What worn things look like in a run or a blow is loaded when somebody first does that. Until it is there the library shows the last
   * picture, which may face another way, so others walk or stand in the same things if that takes long.
   */
  #meanwhile(person: Person, strip: FigureStrip | undefined, action: string, passed: number): FigureStrip | undefined {
    const { facing, look, plain } = person;
    if (person === this.#own || look === plain || !strip || (strip.action === action && strip.facing === facing)) {
      Object.assign(person, { spare: undefined, late: 0 });
      return strip;
    }
    if (!person.spare) {
      person.late = action === 'walk' || action === 'idle' ? 0 : person.late + passed;
      if (person.late < LATE_MS) return strip;
      // One figure can only wait for one picture.
      const { look: shown, size } = person.before ?? person.worn;
      person.spare = this.#figures.wear(size, shown);
    }
    // Its last picture is newer than that of the other, which may be from long ago.
    return person.spare.figure.strip(person.stood >= STOP_MS ? 'idle' : 'walk', facing) ?? strip;
  }

  /** Shows a strip as it goes, or one picture of it. */
  #play(id: number, person: Person, strip: FigureStrip, clock: number, only?: number, sinks = 0): void {
    const { frames } = strip.animation;
    const count = frames.length;
    [person.waited, person.absent] = [0, 0];
    let moment = 0;
    const steps = strip.action === 'walk' || strip.action === 'run';
    // Creatures take their time, as their files say.
    const pace = strip.action === 'strike' && !this.#figures.isCreature(person.look.body) ? STRIKE_MS : undefined;
    const lasts = frames.reduce((sum, { millis }) => sum + (pace ?? millis!), 0);
    if (only !== undefined) moment = only;
    else if (steps) moment = Math.floor(person.step * count);
    else if (isDeed(strip.action)) {
      // Its pictures may have come after the blow began, and each blow shows from the first one on. Nobody gets up again who has fallen,
      // and whoever comes into sight dead lies already.
      const isMeant = strip.action === person.wants;
      if (isMeant && strip.action === 'fall' && typeof person.shows !== 'object') [person.deed, person.until] = ['fall', clock];
      const isOver = clock >= person.until;
      if (isMeant && (person.deed !== strip.action || (isOver && !STAYS.has(strip.action)))) {
        [person.deed, person.until] = [strip.action, clock + lasts];
        if (strip.action === 'cast') person.cast = person.casts ?? 0;
      }
      else if (isOver || person.deed !== strip.action) only = count - 1;
      moment = only ?? person.until;
    }
    if (person.shows === strip && person.moment === moment && !person.again) return;
    const [wide, high] = [strip.scale[0] * person.zoom[0], strip.scale[1] * person.zoom[1]];
    // The large files have two pixels where the small ones have one.
    const lower = Math.round(sinks / 2 / strip.scale[1]);
    const stand = ({ pivot, ...frame }: (typeof frames)[number], millis: number) => ({ ...frame, millis, pivot: [pivot![0], pivot![1] + FEET / high - lower] as const });
    let animation: AnimationInput;
    // Steps go with the way, so that they are as quick as whoever makes them.
    if (steps || only !== undefined) animation = { frames: [stand(frames[moment]!, 1)] };
    // The renderer's own way to play something once begins with the page. A round that starts now is the same for as long as it lasts.
    else if (isDeed(strip.action)) animation = { frames: frames.map((frame) => stand(frame, pace ?? frame.millis!)), phaseMillis: until(moment, lasts) };
    else animation = { frames: frames.map((frame) => stand(frame, frame.millis!)), phaseMillis: (id * 618) % 10_000 };
    this.#show(id, person, strip, { animation, scale: [wide, high] }, moment);
  }

  /** Whoever has no new picture for too long shows the old one. Returns whether anything shows. */
  #wait(id: number, person: Person, passed: number): boolean {
    const { stands, failed } = person.worn.wardrobe;
    if (this.#figures.opened) person[stands ? 'waited' : 'absent'] += passed;
    // The own character is not in a hurry if its body has only just come.
    const isLate = person.shows === 'old' || failed || person.upright >= PATIENCE_MS || person.absent >= ABSENT_MS || person.waited >= (person.isOwn && person.absent === 0 ? OWN_PATIENCE_MS : PATIENCE_MS);
    if (person.shows === 'old' && !person.again) return true;
    const animation = isLate ? person.old() : undefined;
    if (animation) this.#show(id, person, 'old', { animation, scale: person.zoom });
    // What it showed may be gone.
    else if (typeof person.shows === 'object') this.#show(id, person, 'nothing', this.#nothing(person.look));
    return person.shows !== 'nothing';
  }

  #nothing({ body }: Look): Person['picture'] {
    const { texture, frame } = this.#figures.still(body);
    return { animation: { frames: [{ texture, frame, pivot: [frame.width / 2, frame.height], millis: 1 }] }, scale: [1, 1] };
  }

  #show(id: number, person: Person, shows: Person['shows'], picture: Person['picture'], moment = 0): void {
    Object.assign(person, { shows, picture, moment, again: false });
    this.#world.update(id, picture);
  }
}

type Deed = 'strike' | 'cast' | 'hurt' | 'fall' | 'draw' | 'shoot' | 'lower';
const DEEDS: ReadonlySet<string> = new Set<Deed>(['strike', 'cast', 'hurt', 'fall', 'draw', 'shoot', 'lower']);
const isDeed = (action: string): action is Deed => DEEDS.has(action);
/** Those that end in a picture which stays: whoever has fallen lies there, and whoever has drawn a bow holds it. */
const STAYS: ReadonlySet<string> = new Set<Deed>(['fall', 'draw']);
const sizeOf = (zoom: number): Size => (zoom <= 1 ? 'half' : 'fine');
/** How far into a loop of this length its clock has to begin for a round to end at `end`. */
const until = (end: number, length: number): number => (length - (end % length)) % length;
