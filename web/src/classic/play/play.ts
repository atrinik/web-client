import { signal } from '@preact/signals';
import type { Rules } from '../../assets/rules.ts';
import type { Pointed } from '../../controls.ts';
import { Type, waits, type Item } from '../../play/items.ts';
import { plain } from '../../play/markup.ts';
import type { Cooldown, Line, Play as AnyPlay, WorldView } from '../../play/play.ts';
import { Stat, type Stats } from '../../play/stats.ts';
import type { Message, Self } from '../../server.ts';
import { around, type Someone } from '../../world/around.ts';
import { Chart } from '../../world/chart.ts';
import type { MapInfo, MapState } from '../../world/map.ts';
import type { Placed } from '../../world/scene.ts';
import type { WorldSource } from '../../world/source.ts';
import { Receive, Send } from '../protocol/commands.ts';
import type { Packet } from '../protocol/framer.ts';
import { PacketReader, PacketWriter } from '../protocol/packet.ts';
import type { Session } from '../session.ts';
import { pointedTo, Walker } from '../walker.ts';
import { Clock } from '../world/sky.ts';
import { ClassicWorld } from '../world/world.ts';
import { commandOf, tellTo } from './chat.ts';
import { Combat } from './combat.ts';
import { Condition } from './condition.ts';
import { Dressing } from './dressing.ts';
import { Effects } from './effects.ts';
import { Exploration } from './exploration.ts';
import { Firing } from './firing.ts';
import { Inventory } from './inventory.ts';
import { Items } from './items.ts';
import { Party } from './party.ts';
import { Crafts, Shooting, Slots, type Hands } from './quick.ts';
import { readStats } from './stats.ts';
import { Talk } from './talk.ts';

/** Messages kept. */
const MESSAGES = 300;
/** Characters kept of one. */
const LONGEST = 8000;
const GAME = 2;
const PARTY = 7;
/** Rods, bows and wands: the types that are made ready before they fire. */
const RANGED = [3, 14, 109];
/** Arrows and thrown weapons. */
const AMMUNITION = 13;
/** A second press this soon is the haste of a double click. */
const HASTE_MS = 400;
/** How long the server may take to tell that something is ready. */
const READY_MS = 1500;

const someoneOf = ({ object: { target }, x, y, level }: Placed): Someone | undefined => target && { ...target, x, y, level };

/** Everything the windows show about one character in the game. */
export class Play implements AnyPlay {
  readonly session: Session;
  readonly character: string;
  readonly self = signal<Self | undefined>(undefined);
  readonly place = signal('');
  readonly hover = signal('');
  /** Why the world cannot be seen yet. */
  readonly loading = signal('Loading the art…');
  readonly lines = signal<readonly Line[]>([]);
  readonly stats = signal<Stats>(new Map());
  /** The last one, which may be over: the server tells only when it starts. All actions share it. */
  readonly cooldown = signal<Cooldown | undefined>(undefined);
  readonly effects = new Effects();
  readonly condition: Condition;
  /** The file name of the music that belongs here, or nothing. */
  readonly music = signal('');
  /** The name of the weather that belongs here, `none` for none. A place within the map may have its own. */
  weather = '';
  /** Large words the server shows for a moment, such as the name of a place. */
  readonly announcement = signal<{ readonly text: string; readonly color: string } | undefined>(undefined);
  readonly clock = new Clock();
  readonly combat: Combat;
  readonly items: Items;
  readonly firing: Firing;
  readonly slots: Slots;
  readonly crafts: Crafts;
  readonly shooting: Shooting;
  readonly exploration: Exploration;
  /** What was seen of the places around since the page was opened. */
  chart = new Chart();
  /** The world as the server last told it. */
  readonly map = signal<MapState | undefined>(undefined);
  readonly dressing: Dressing;
  readonly inventory: Inventory;
  readonly party: Party;
  readonly talk: Talk;
  readonly reading: Talk;
  readonly notice: Talk['notice'];
  readonly moving: Walker;
  /** Tests have their own. */
  world: WorldSource & { receive(packet: Packet): boolean };
  view: WorldView | undefined;
  readonly typing = {
    hint: 'Say something, or /chat to everyone', party: '/gsay ', to: tellTo,
    say: (text: string): boolean => this.say(text),
  };
  #next = 1;
  #readied: { id: number; at: number } | undefined;
  #map: MapInfo | undefined;

  constructor(session: Session, character: string, help: () => Promise<string> = () => Promise.reject(new Error('no help')), rules?: Rules) {
    this.session = session;
    this.character = character;
    this.condition = new Condition(() => this.stats.value, rules);
    this.combat = new Combat(session, () => this.world.state, () => this.stats.value.get(Stat.TARGET_HEALTH) ?? 100);
    this.items = new Items(session, () => this.self.value?.id, (text) => this.note(text), (item) => this.firing.press(item.id));
    this.firing = new Firing({
      fire: (id, direction) => {
        if (session.phase !== 'playing') return;
        session.command(new PacketWriter(Send.FIRE).u8(direction).u32(id).u32(0));
        // The server does not say that something was shot, so one that it refuses, such as without arrows, counts as well.
        if (id === this.ranged) this.world.shot = performance.now();
      },
      get: (id) => this.items.get(id), rest: () => this.combat.rest(), means: (at) => ({ someone: at.placed && someoneOf(at.placed), direction: pointedTo(at) }),
      select: (someone) => { if (!this.combat.isTarget(someone.id)) this.combat.select(someone); }, isTarget: (someone) => this.combat.isTarget(someone.id), aside: (run) => this.combat.aside(run),
      cooldown: () => this.cooldown.value, now: () => performance.now(),
    });
    const hands: Hands = {
      items: this.items, firing: this.firing, rules, stats: () => this.stats.value, quick: (item, at) => this.quick(item, at), fires: (item) => this.fires(item), ranged: () => this.ranged,
    };
    [this.slots, this.crafts, this.shooting] = [new Slots(hands), new Crafts(hands), new Shooting(hands)];
    this.exploration = new Exploration(session);
    this.dressing = new Dressing(this.items, () => this.stats.value);
    this.inventory = new Inventory(this.items, this.dressing, () => this.stats.value, () => this.takeAll());
    this.party = new Party(session, () => this.self.value?.name ?? character);
    this.talk = new Talk(session, () => this.world.state, { say: (text) => this.say(text), note: (text) => this.note(text), help });
    this.reading = this.talk;
    this.notice = this.talk.notice;
    this.moving = new Walker(session, () => this.world.state, { creature: (placed) => this.creature(placed), choose: (placed) => this.combat.choose(someoneOf(placed)!), walk: () => this.combat.stop(false) });
    const world = new ClassicWorld(session, () => this.clock.read(performance.now()), (state) => {
      this.entered(state.info);
      this.moving.moved(state);
    });
    world.magic.own = () => this.effects.now.value;
    world.sky = () => this.weather;
    this.world = world;
  }

  get closed(): boolean { return this.session.phase === 'closed'; }

  message(message: Message): void {
    if (message.text.trim() === '') return;
    if (message.kind === GAME) {
      // A press that comes too early does nothing, and is no news.
      if (message.text === 'You are still recovering.') return;
      this.items.told(message.text);
      this.party.told(message.text);
    }
    let text = message.text.slice(0, LONGEST);
    // The party's name in brackets is no markup.
    if (message.kind === PARTY) text = text.replace(/\[\/a\]: \[([^[\]]*)\]/, '[/a]: []$1&rsqb;');
    this.lines.value = [...this.lines.value.slice(1 - MESSAGES), { ...message, text, id: this.#next++ }];
  }

  /** Continues the messages and the party of the game before the connection was lost. */
  resume({ lines: { value: lines }, party, items, music, chart, combat }: Play): void {
    this.combat.resume(combat);
    this.chart = chart;
    chart.restart();
    this.music.value = music.value;
    this.items.row.value = items.row.value;
    this.party.resume(party.ticket);
    this.#next = (lines.at(-1)?.id ?? 0) + 1;
    this.lines.value = lines;
  }

  receive(packet: Packet): void {
    switch (packet.command) {
      case Receive.STATS: this.#stats(packet.body); this.dressing.moved(); return;
      case Receive.PLAYER_STATUS: this.effects.receive(packet.body, performance.now()); return;
      case Receive.PARTY: this.party.receive(packet.body); return;
      case Receive.TARGET: this.combat.receive(packet.body); return;
      case Receive.ITEM: this.items.receive(packet.body); this.dressing.moved(); return;
      case Receive.ITEM_UPDATE: this.items.update(packet.body); this.dressing.moved(); return;
      case Receive.ITEM_DELETE: this.items.delete(packet.body); this.dressing.moved(); return;
      case Receive.QUICKSLOT: this.items.receiveQuick(packet.body); return;
      case Receive.INTERFACE: this.talk.receive(packet.body); return;
      case Receive.BOOK: this.talk.book(packet.body); return;
      case Receive.NOTIFICATION: this.talk.notify(packet.body); return;
      case Receive.REGION_EXPLORATION: this.exploration.receive(packet.body); return;
      case Receive.MAPSTATS: this.#mapStats(packet.body); return;
      default:
        this.world.receive(packet);
        if (packet.command !== Receive.MAP) return;
        // Before the map changes, since whatever draws it reads both.
        if (this.world.state) this.chart.note(this.world.state);
        this.map.value = this.world.state;
        this.combat.moved();
        this.talk.moved();
    }
  }

  /** The character is in the game. */
  begin(self: Self): void {
    this.self.value = self;
    this.party.begin();
  }

  /** The map the player is on; the name of a place within it may have come since. */
  entered(info: MapInfo): void {
    if (info === this.#map) return;
    this.#map = info;
    this.place.value = plain(info.name);
    this.music.value = info.music;
    this.weather = info.weather;
  }

  /** A line of this client's own. */
  note(text: string): void {
    this.message({ kind: 0, color: 'a9b0b8', text });
  }

  /** Sends typed text or a command; returns whether it was accepted. */
  say(typed: string): boolean {
    const command = commandOf(typed);
    if (command === undefined || this.session.phase !== 'playing') return false;
    if ('refuse' in command) {
      this.note(command.refuse);
      return false;
    }
    // The answer is not a message.
    if (/^\/party (list|who)$/.test(command.send)) this.party.called.value += 1;
    // The server has no command for these.
    if (/^\/(help|talk)(?=\s|$)/.test(command.send)) {
      this.talk.answer(command.send);
      return true;
    }
    const [, skill, name] = /^\/(cast|use_skill) (.+)$/.exec(command.send) ?? [];
    if (name !== undefined) return this.#cast(skill === 'cast' ? Type.SPELL : Type.SKILL, name.toLowerCase());
    this.session.command(new PacketWriter(Send.PLAYER_CMD).string(command.send));
    return true;
  }

  /** Uses what the player stands on. */
  use(): void { this.say('/apply'); }

  /** Takes everything that lies there. */
  takeAll(): void { this.say('/take all'); }

  #cast(type: number, name: string): boolean {
    const known = this.items.own.filter((item) => item.type === type);
    const item = known.find((one) => one.name.toLowerCase() === name) ?? known.find((one) => one.name.toLowerCase().startsWith(name));
    if (item) this.items.use(item);
    else this.note(`You do not know ${name}.`);
    return item !== undefined;
  }

  /** Uses what is in a quick slot, at what the player points at. The first press makes a bow, rod or wand ready, and the next ones fire it. */
  quick(item: Item, at?: Pointed): void {
    const now = performance.now();
    const readied = this.#readied?.id === item.id ? now - this.#readied.at : Infinity;
    if (readied < HASTE_MS) return;
    // Making ready what is about to be ready would put it away again.
    if (this.fires(item) || (readied < READY_MS && item.type !== AMMUNITION)) return this.firing.press(item.id, at);
    if (item.type === AMMUNITION || RANGED.includes(item.type)) this.#readied = { id: item.id, at: now };
    this.items.use(item);
  }

  /** Whether a press on a quick slot casts or shoots. */
  fires(item: Item): boolean { return waits(item) || this.ranged === item.id; }

  /** The readied bow, rod, wand or thrown weapon, or 0. */
  get ranged(): number { return this.stats.value.get(Stat.RANGED_WEAPON) ?? 0; }

  /** Someone in the world was clicked. */
  creature(placed: Placed): void {
    const someone = someoneOf(placed);
    if (!someone) return;
    if (someone.friend) this.combat.approach(someone, (one) => this.talk.greet(one));
    else this.combat.attack(someone);
  }

  /** Greets the present target, or whoever is near. */
  greet(): void {
    const [state, target] = [this.world.state, this.combat.target.value];
    const someone = state && target && target.kind !== 'enemy' ? around(state).find(({ id }) => id === target.id) : undefined;
    if (someone) this.combat.approach(someone, (one) => this.talk.greet(one));
    else this.talk.answer('hello');
  }

  #stats(body: Uint8Array): void {
    let started: number | undefined;
    const stats = readStats(body, this.stats.value, (id, seconds) => { if (id === Stat.COOLDOWN) started = seconds; });
    this.stats.value = stats;
    if (started === undefined) return;
    this.cooldown.value = started > 0 ? { since: performance.now(), seconds: started } : undefined;
  }

  #mapStats(body: Uint8Array): void {
    const reader = new PacketReader(body);
    while (reader.remaining > 0) {
      const kind = reader.u8();
      if (kind === 1) this.place.value = plain(reader.string());
      else if (kind === 2) this.music.value = reader.string();
      else if (kind === 3) this.weather = reader.string();
      else if (kind === 4) {
        const [color, text] = [reader.string(), reader.string()];
        this.announcement.value = { text: plain(text), color: /^[0-9a-f]{6}$/i.test(color) ? color : 'ffffff' };
      } else if (kind === 5) this.clock.set(Number(reader.u64()), reader.u32(), performance.now());
      else return; // Without knowing its length, nothing behind it can be read.
    }
  }

  stop(): void {
    this.exploration.stop();
    this.dressing.stop();
    this.moving.stop();
    this.view?.stop();
  }
}
