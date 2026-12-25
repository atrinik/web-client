import { signal } from '@preact/signals';
import type { Place } from '@atrinik/play-protocol';
import type { Line, Play as AnyPlay, WorldView } from '../play/play.ts';
import type { Message, Self } from '../server.ts';
import { Chart } from '../world/chart.ts';
import type { MapState } from '../world/map.ts';
import { Belongings, type Asked } from './belongings.ts';
import { Combat } from './combat.ts';
import { canReach, faceOf } from './found.ts';
import { Own } from './own.ts';
import type { Pack } from './pack.ts';
import { Steering } from './steering.ts';
import { STEP_MS, type Spot } from './walk.ts';
import type { World } from './world.ts';

/** Messages kept. */
const MESSAGES = 300;

/** A locked door says so again only after a while. */
const LOCKED_MS = 3000;

/** What the character needs from the connection. */
export interface Link {
  now(): number;
  later(run: () => void, milliseconds: number): () => void;
  /** Uses the exit on the tile that the character is on. */
  use(arrival: number, at: Spot): void;
  /** Asks for something with items; missing if the server has none. Returns the number of the request. */
  ask?: ((asked: Asked) => number) | undefined;
  /** Asks for a target; missing if the server knows no fighting. Returns the number of the request. */
  target?: ((thing: number, attack: boolean) => number) | undefined;
}

/** A character on the new server. What it cannot do yet is left out. */
export class Play implements AnyPlay {
  readonly character: string;
  readonly self = signal<Self | undefined>(undefined);
  readonly place = signal('');
  readonly hover = signal('');
  readonly loading = signal('Loading the world…');
  readonly lines = signal<readonly Line[]>([]);
  readonly announcement = signal<{ readonly text: string; readonly color: string; readonly dark?: string } | undefined>(undefined);
  readonly music = signal('');
  readonly map = signal<MapState | undefined>(undefined);
  readonly world: World;
  readonly moving: Steering;
  /** What the character has, if the server knows items. */
  readonly inventory?: Belongings;
  /** Takes what is open or within reach. */
  readonly takeAll?: () => void;
  readonly combat?: Combat;
  readonly condition?: Own;
  readonly effects?: Own;
  readonly #pack = signal<Pack | undefined>(undefined);
  chart = new Chart();
  view: WorldView | undefined;
  closed = false;
  #next = 1;
  readonly #link: Link;
  #cancel: (() => void) | undefined;
  #locked: { readonly door: string; readonly at: number } | undefined;

  constructor(character: string, world: World, link: Link) {
    this.character = character;
    this.world = world;
    this.#link = link;
    const { ask, target } = link;
    if (ask) {
      const inventory = this.inventory = new Belongings({ ask, face: (item) => this.#pack.value && faceOf(this.#pack.value, item), note: (text) => this.note(text) });
      inventory.lying.value = world.within;
      this.takeAll = () => inventory.takeAll();
    }
    if (target) {
      this.condition = this.effects = new Own({
        now: link.now, face: (image) => this.#pack.value?.face(image, false), note: (text) => this.note(text), announce: (text) => (this.announcement.value = { text, color: 'ffe066' }),
      });
      this.combat = new Combat({
        now: link.now, ask: target, get: (id) => world.being(id), all: () => world.beings(), follow: (goal) => this.moving.follow(goal), note: (text) => this.note(text),
        get spot() { return world.walk.spot; }, get ground() { return world.walkable?.groundNow; }, get own() { return world.id; },
      });
    }
    this.moving = new Steering({
      get spot() { return world.walk.spot; },
      get walkable() { return world.walkable; },
      get settled() { return world.walk.idle; },
      changed: () => this.#run(),
      use: () => this.use(),
      goal: ({ object }) => {
        const [found, who, { inventory }] = [world.finds.of(object), world.who(object), this];
        if (who !== undefined) return this.combat?.goal(who);
        return found && inventory && {
          tile: found.tile, level: found.at.level, near: (at) => canReach(at, world.finds.get(found.id) ?? found, world.walkable?.groundNow),
          meet: () => {
            const now = world.finds.get(found.id);
            if (now) inventory.meet(now);
            else this.note('It is not there any more.');
          },
          fail: () => this.note(`You cannot get to the ${found.name} from here.`),
        };
      },
      isLocked: ({ x, y }) => world.isLocked(world.walk.spot.level, x, y),
      stopped: ({ x, y }) => {
        const { level } = world.walk.spot;
        if (world.isLocked(level, x, y)) this.#refuse(`${level} ${x} ${y}`);
      },
    });
    const { combat, condition } = this;
    world.player = {
      get foe() { return combat?.foe; }, get health() { return condition?.percent; }, saw: () => combat?.saw(),
      want: (at) => this.moving.want(at), locked: (level, x, y) => this.#refuse(`${level} ${x} ${y}`), jumped: () => this.moving.forget(),
      reaches: (found) => { if (this.inventory) this.inventory.lying.value = found; },
    };
    world.changed = (state) => {
      // Before the map changes, since whatever draws it reads both.
      this.chart.note(state);
      this.map.value = state;
    };
  }

  /** Walks, also while no frames are drawn. */
  #run(): void {
    this.#cancel?.();
    this.#cancel = undefined;
    if (this.closed) return;
    this.world.advance();
    if (this.moving.active || !this.world.walk.idle) this.#cancel = this.#link.later(() => this.#run(), STEP_MS);
  }

  /** Uses the stairs or whatever else the character stands on. */
  use(): void { this.#link.use(this.world.walk.arrival, this.world.walk.spot); }

  /** The character has died, and is at its safe place by now. */
  died(by: string): void {
    this.moving.forget();
    this.note(`${by === '' ? 'You have died.' : `You have been killed by ${by}.`} You wake up at a safe place, and are weak for a while.`);
    this.announcement.value = { text: 'You have died', color: 'ff6b5e', dark: by === '' ? '' : `Killed by ${by}` };
  }

  #refuse(door: string): void {
    const at = this.#link.now();
    const again = this.#locked?.door === door && at - this.#locked.at < LOCKED_MS;
    // Whoever goes on pushing is told once.
    this.#locked = { door, at };
    if (!again) this.note('This door does not open for you.');
  }

  /** The character is in the game. */
  begin(id: number): void { this.self.value = { id, weight: 0, name: this.character }; }

  /** The pictures have arrived. */
  set pack(pack: Pack) { this.#pack.value = pack; }

  at({ name, music }: Place): void {
    this.place.value = name;
    this.music.value = music;
  }

  /** Tells the player something, but not again after each lost connection; `large` also in large words. */
  once(text: string, large = false): void {
    if (this.lines.value.some((line) => line.text === text)) return;
    this.note(text);
    if (large) this.announcement.value = { text, color: 'ffffff' };
  }

  note(text: string): void {
    const line: Message = { kind: 0, color: 'a9b0b8', text };
    this.lines.value = [...this.lines.value.slice(1 - MESSAGES), { ...line, id: this.#next++ }];
  }

  resume(before: AnyPlay): void {
    if (!(before instanceof Play)) return;
    this.world.resume(before.world);
    this.chart = before.chart;
    this.chart.restart();
    this.place.value = before.place.value;
    this.music.value = before.music.value;
    this.lines.value = before.lines.value;
    this.#next = before.#next;
  }

  stop(): void {
    this.closed = true;
    this.#cancel?.();
    this.world.stop();
    this.view?.stop();
  }
}
