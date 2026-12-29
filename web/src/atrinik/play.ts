import { computed, signal, type ReadonlySignal, type Signal } from '@preact/signals';
import type { Target } from '../controls.ts';
import { Choosing, type Offer } from '../play/choosing.ts';
import type { Effect } from '../play/effects.ts';
import { Line_Kind, type ClientMessage, type Line as Said, type Place, type WeatherCalled } from '@atrinik/play-protocol';
import { colorOf, plain } from '../play/markup.ts';
import type { Line, Play as AnyPlay, WorldView } from '../play/play.ts';
import type { Notice } from '../play/talk.ts';
import type { Message, Self } from '../server.ts';
import { Chart } from '../world/chart.ts';
import type { MapState } from '../world/map.ts';
import { Belongings, type Asked } from './belongings.ts';
import { Combat } from './combat.ts';
import { bagFaceOf, canReach } from './found.ts';
import { Dyes } from './dyes.ts';
import { Fitting } from './fitting.ts';
import { Hands, type Handled } from './hands.ts';
import type { Look } from './others.ts';
import { Hardship } from './hardship.ts';
import type { Wearer } from './models.ts';
import { Own } from './own.ts';
import type { Pack } from './pack.ts';
import { Quests } from './quests.ts';
import { Rest } from './rest.ts';
import { pointedTo, Steering } from './steering.ts';
import { Talks } from './talks.ts';
import { Trades } from './trades.ts';
import { STEP_MS, type Spot } from './walk.ts';
import { callOf } from './words.ts';
import { facingOf, type World } from './world.ts';

/** Messages kept. */
const MESSAGES = 300;

/** A locked door says so again only after a while. */
const LOCKED_MS = 3000;

/** What is said aloud belongs to the chat, and what the player is told to the game. `play/chat.ts` sorts by these. */
const [GAME, SAID] = [2, 4];

type Speaking = Extract<ClientMessage['message'], { case: 'talk' | 'answer' | 'endTalk' }>;
/** A request of a talk. */
export type Spoken = { [One in Speaking['case']]: { case: One; value: Omit<Extract<Speaking, { case: One }>['value'], '$typeName' | '$unknown'> } }[Speaking['case']];

type Trading = Extract<ClientMessage['message'], { case: 'accept' | 'sell' | 'endTrade' }>;
/** A request of a trade. */
export type Traded = { [One in Trading['case']]: { case: One; value: Omit<Extract<Trading, { case: One }>['value'], '$typeName' | '$unknown'> } }[Trading['case']];

/** What the character needs from the connection. */
export interface Link {
  now(): number;
  later(run: () => void, milliseconds: number): () => void;
  /** Uses the exit on the tile that the character is on. */
  use(arrival: number, at: Spot): void;
  /** Asks for something with items; missing if the server has none. Returns the number of the request. */
  ask?: ((asked: Asked) => number) | undefined;
  /** The server knows dyeing. */
  readonly dyes?: boolean | undefined;
  /** Whether the server lets characters choose their look. */
  readonly chooses?: boolean | undefined;
  /** Asks for a target; missing if the server knows no fighting. Returns the number of the request. */
  target?: ((thing: number, attack: boolean) => number) | undefined;
  /** Sends a request of a talk, which gets its number; missing if the server knows no talking. Returns the number. */
  talk?: ((message: (request: number) => Spoken) => number) | undefined;
  /** The same for a trade. */
  trade?: ((message: (request: number) => Traded) => number) | undefined;
  /** Sends a shot, a spell or a change of a quick slot; missing if the server knows no fighting. Returns the number of the request. */
  act?: ((asked: Handled) => number) | undefined;
  /** Asks to sit down or to stand up; missing if the server knows no resting. Returns the number of the request. */
  sit?: ((down: boolean) => number) | undefined;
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
  readonly outside: World;
  readonly moving: Steering;
  /** What the character has, if the server knows items. */
  readonly inventory?: Belongings;
  /** Takes what is open or within reach. */
  readonly takeAll?: () => void;
  readonly combat?: Combat;
  readonly resting?: Rest;
  /** All of these are the same. */
  readonly hands?: Hands;
  readonly shooting?: Hands;
  readonly slots?: Hands;
  readonly crafts?: Hands;
  readonly cooldown?: Hands['cooldown'];
  readonly condition?: Own;
  /** What the weather does to the character. */
  readonly hardship: Hardship;
  readonly effects?: { readonly now: ReadonlySignal<readonly Effect[]> };
  readonly talk?: Talks;
  readonly trade?: Trades;
  readonly journal?: Quests;
  readonly dyeing?: Dyes;
  /** Talks to the target, or to whoever is near. */
  readonly greet?: () => void;
  readonly notice = signal<Notice | undefined>(undefined);
  /** What the character looks like to others. */
  readonly #look: Signal<Look>;
  /** The same, with the list of what can be chosen. */
  readonly #wearer: ReadonlySignal<Wearer> = computed(() => ({ ...this.#look.value, choices: this.#pack.value?.library.figures?.choices }));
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
    this.world = this.outside = world;
    this.#link = link;
    this.#look = signal(world.ownLook);
    const [look, wearer] = [this.#look, this.#wearer];
    const self = computed(() => ({ who: look.value, animation: this.#pack.value?.animation(look.value.animation) }));
    const { ask, target, talk: speak, trade: deal, act, sit } = link;
    if (ask) {
      const inventory = this.inventory = new Belongings({ ask, face: (item) => this.#pack.value && bagFaceOf(this.#pack.value, item), note: (text) => this.note(text), dyes: link.dyes ? (chosen) => this.dyeing!.start(chosen) : undefined, get self() { return self.value; } });
      inventory.lying.value = world.within;
      this.takeAll = () => inventory.takeAll();
    }
    const own = this.inventory;
    if (link.dyes && own) {
      this.dyeing = new Dyes({
        now: link.now, carried: () => own.carried(), details: (item) => own.details(item), dye: (...asked) => own.dye(...asked),
        get look() { return wearer.value; }, note: (text) => this.note(text),
      });
    }
    this.hardship = new Hardship({ get strain() { return world.strain; }, get load() { return own?.slowness ?? 0; }, note: (text) => this.note(text) });
    if (target) {
      const own = this.condition = new Own({
        now: link.now, face: (image) => this.#pack.value?.icon(image), note: (text) => this.note(text), announce: (text) => {
          this.announcement.value = { text, color: 'ffe066' };
          world.magic.rises(link.now());
        },
      });
      const { hardship } = this;
      this.effects = { now: computed(() => [...hardship.now.value, ...own.now.value]) };
      this.combat = new Combat({
        now: link.now, ask: (thing, attack) => {
          if (attack) this.resting?.acts();
          return target(thing, attack);
        }, get: (id) => world.being(id), all: () => world.beings(), follow: (goal) => this.moving.follow(goal), note: (text) => this.note(text),
        get spot() { return world.walk.spot; }, get ground() { return world.walkable?.groundNow; }, get own() { return world.id; },
      });
    }
    if (speak) {
      const talk = this.talk = new Talks({
        now: link.now, get own() { return world.id; }, get spot() { return world.walk.spot; }, get: (id) => world.being(id), all: () => world.beings(), sees: (from, to) => world.sees(from, to),
        talk: (thing) => speak((request) => ({ case: 'talk', value: { request, thing } })),
        answer: (speech, value) => speak((request) => ({ case: 'answer', value: { request, speech, what: { case: 'answer', value } } })),
        end: () => speak((request) => ({ case: 'endTalk', value: { request } })),
        picture: (id) => {
          const [look, pack] = [world.look(id), this.#pack.value];
          if (!look || !pack) return {};
          const who = { id, name: look.name, animation: look.animation, gear: look.gear };
          const number = pack.animation(look.animation);
          return number === undefined ? { who, face: pack.face(look.image || look.animation, false) } : { who, animation: { number } };
        },
        face: (item) => this.#pack.value && bagFaceOf(this.#pack.value, item), follow: (goal) => this.moving.follow(goal), note: (text) => this.note(text),
      });
      this.journal = new Quests({ now: link.now, face: (image) => this.#pack.value?.icon(image), tell: (text) => this.#write({ kind: 0, color: 'f0c274', text }) });
      this.greet = () => {
        const target = this.combat?.target.value;
        talk.greet(target?.canTalk ? target.id : undefined);
      };
    }
    const { inventory: things } = this;
    const { combat: fight, condition: state } = this;
    if (act && things && fight && state) {
      this.hands = this.shooting = this.slots = this.crafts = new Hands({
        now: link.now, ask: (asked) => {
          if (asked.case !== 'setQuickSlot') this.resting?.acts();
          return act(asked);
        }, get enemy() { return fight.enemy; },
        means: (at) => {
          const [id, to] = [this.#someone(at), pointedTo(at)];
          return { someone: id === undefined ? undefined : world.being(id), facing: to && facingOf(to.x, to.y) };
        },
        // Whoever fights somebody else goes on with that.
        choose: (id) => { if (!fight.attacks) fight.choose(id); }, turn: (at) => world.aims(at), lowers: () => world.lowers(), get facing() { return world.facing; }, get mana() { return state.mana.now; }, get skills() { return state.skills; },
        carried: (id) => things.get(id), worn: (slot) => things.worn(slot), face: (image) => this.#pack.value?.icon(image), refuse: (text) => things.refuse(text),
      });
      world.still.wanted = () => this.hands?.wanted;
      world.knowsSpells = () => this.hands?.knowsSpells ?? false;
      this.cooldown = this.hands.cooldown;
    }
    if (sit) {
      this.resting = new Rest({
        now: link.now, ask: sit,
        settle: () => {
          this.moving.sit();
          fight?.rest();
        },
      });
      // Whoever comes back into the world may have been sitting all the time.
      this.resting.saw(world.sits);
    }
    if (deal && things) {
      const fitting = link.dyes ? new Fitting({ carried: () => things.carried(), details: (item) => things.details(item), get look() { return wearer.value; } }) : undefined;
      this.trade = new Trades({
        now: link.now, carried: () => things.carried(), show: (item) => things.show(item), trial: (item, thing) => fitting?.of(item, thing), offered: (items) => things.offered(items), get money() { return things.copper; },
        accept: (offer, count, price, item, choices = []) => deal((request) => ({ case: 'accept', value: { request, offer, count, price, item, choices: [...choices] } })),
        ...(link.chooses && { chooses: (offer: Offer) => new Choosing(() => this.#pack.value?.library.figures, () => offer, () => look.value) }),
        sell: (thing, item, count, price) => deal((request) => ({ case: 'sell', value: { request, thing, item, count, price } })),
        end: () => deal((request) => ({ case: 'endTrade', value: { request } })),
        face: (image) => this.#pack.value?.icon(image), note: (text) => this.note(text),
      });
    }
    this.moving = new Steering({
      get spot() { return world.walk.spot; },
      get walkable() { return world.walkable; },
      get settled() { return world.walk.idle; },
      changed: () => this.#run(),
      use: () => this.use(),
      clicked: () => this.talk?.forget(),
      someone: (target) => (fight ? this.#someone(target) : undefined), choose: (who) => fight?.choose(who),
      meant: (who) => this.talk?.goal(who),
      goal: ({ object }) => {
        const [found, who, { inventory }] = [world.finds.of(object), world.who(object), this];
        // Whom the player fights is not talked to by a click.
        if (who !== undefined) return (this.combat?.foe === who ? undefined : this.talk?.goal(who)) ?? this.combat?.goal(who);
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
      get foe() { return combat?.foe; }, get health() { return condition?.percent; }, feels: () => this.hardship.feel(), knocked: () => this.inventory?.refuse('A hit made you stand up. To strike back, attack again (C).'),
      saw: () => {
        combat?.saw();
        this.resting?.saw(world.sits);
      },
      want: (at) => {
        const direction = this.moving.want(at);
        if (direction) this.resting?.walks();
        return direction;
      }, locked: (level, x, y) => this.#refuse(`${level} ${x} ${y}`), jumped: () => this.moving.forget(), looks: () => (this.#look.value = world.ownLook),
      reaches: (found) => { if (this.inventory) this.inventory.lying.value = found; },
    };
    world.changed = (state) => {
      // Before the map changes, since whatever draws it reads both.
      this.chart.note(state);
      this.map.value = state;
    };
  }

  /** Somebody else whom the player points at, by their sign or themselves. */
  #someone({ who, placed }: Target): number | undefined {
    const id = who ?? (placed && this.world.who(placed.object));
    return id !== undefined && this.world.being(id) ? id : undefined;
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
    this.world.died();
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
  set pack(pack: Pack) {
    this.#pack.value = pack;
    this.journal?.redraw();
    this.talk?.redraw();
  }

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

  /** Something that is said outside of any window. */
  said({ kind, thing, name, text, color, seconds, help }: Said): void {
    // Hints that only point to a page of the help wait until there are such pages.
    if (text.trim() === '' || (kind === Line_Kind.HINT && help !== '')) return;
    if (kind === Line_Kind.HINT) this.notice.value = { text, action: '', milliseconds: seconds * 1000 };
    const isAloud = kind === Line_Kind.ALOUD;
    if (isAloud && thing !== 0) this.world.says(thing, plain(text));
    if (!isAloud && kind !== Line_Kind.HINT) this.inventory?.told(plain(text));
    this.#write({ kind: isAloud ? SAID : GAME, color: colorOf(color)?.slice(1) ?? 'eef0f2', text: name === '' ? text : `${name}${isAloud ? ' says' : ''}: ${text}` });
  }

  /** Somebody has called the weather where the player is. */
  called({ by, call }: WeatherCalled): void {
    const text = callOf(by, call);
    if (text === '') return;
    // On a phone the inventory, where the player has just read the scroll, covers the messages.
    if (by === this.character && this.inventory) this.inventory.refuse(text);
    else this.note(text);
  }

  note(text: string): void { this.#write({ kind: 0, color: 'a9b0b8', text }); }

  #write(line: Message): void {
    this.lines.value = [...this.lines.value.slice(1 - MESSAGES), { ...line, id: this.#next++ }];
  }

  resume(before: AnyPlay): void {
    if (!(before instanceof Play)) return;
    this.world.resume(before.world);
    this.hardship.resume(before.hardship);
    this.chart = before.chart;
    this.chart.restart();
    this.place.value = before.place.value;
    this.music.value = before.music.value;
    this.lines.value = before.lines.value;
    this.#next = before.#next;
    if (before.journal) this.journal?.resume(before.journal);
    if (this.slots && before.slots) this.slots.row.value = before.slots.row.value;
    if (before.dyeing?.waits.value) this.note('The connection was lost before the server answered. Your things show whether the last one was dyed.');
    if (before.trade?.doubt) this.note(before.trade.doubt);
  }

  stop(): void {
    this.closed = true;
    this.#cancel?.();
    this.world.stop();
    this.view?.stop();
  }
}
