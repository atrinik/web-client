import { signal } from '@preact/signals';
import { Send } from '../protocol/commands.ts';
import { PacketReader, PacketWriter } from '../protocol/packet.ts';
import type { Session } from '../session.ts';
import { plain } from '../../play/markup.ts';
import { Stat, type Stats } from '../../play/stats.ts';

export const GROUND = 0;
/** Quick slots in a row, and rows; one row shows. */
export const QUICK_SLOTS = 8;
export const QUICK_ROWS = 4;
export const Flag = { WORN: 1, UNPAID: 2, MAGICAL: 4, CURSED: 8, DAMNED: 16, LOCKED: 64, TRAPPED: 128, TWO_HANDED: 256 } as const;
export const Type = { REGION_MAP: 7, SPELL: 29, SKILL: 43, SKILL_ITEM: 52, POISON: 105, FORCE: 114, CONTAINER: 122 } as const;
/** Bits of the fields in an ITEM_UPDATE. */
const Field = { PLACE: 1, FLAGS: 2, WEIGHT: 4, FACE: 8, NAME: 16, ANIMATION: 32, SPEED: 64, COUNT: 128, DIRECTION: 256, TYPE: 512, EXTRA: 1024, GLOW: 2048 } as const;
const ON_GROUND = Field.FLAGS | Field.WEIGHT | Field.FACE | Field.DIRECTION | Field.NAME | Field.ANIMATION | Field.SPEED | Field.COUNT | Field.GLOW;
/** Rows of the ground list that turn its pages. */
const Page = { NEXT: 2, PREVIOUS: 3 } as const;

export interface Item {
  readonly id: number;
  /** The ground, the player or a container. */
  readonly place: number;
  readonly flags: number;
  /** Grams, of one if there are several. */
  readonly weight: number;
  readonly face: number;
  readonly name: string;
  readonly count: number;
  /** The server tells this and the rest only of things that are not on the ground. */
  readonly type: number;
  readonly subtype: number;
  /** Percent; undefined if the item is not identified. */
  readonly quality?: number;
  readonly condition?: number;
  /** The level needed to use it, or the level of a skill. */
  readonly level: number;
  /** Mana a spell costs, before the caster's paths count. */
  readonly cost: number;
  /** The path of a spell: one bit. */
  readonly path: number;
  /** Whom a spell can be cast on: bits of `Aim`. */
  readonly aims: number;
  /** All the experience in a skill. */
  readonly experience: number;
  /** What a spell or skill does. */
  readonly text: string;
}

type Draft = { -readonly [Key in keyof Item]: Item[Key] };
export const blank = (id: number, place: number): Draft => ({ id, place, flags: 0, weight: 0, face: 0, name: '', count: 1, type: 0, subtype: 0, level: 0, cost: 0, path: 0, aims: 0, experience: 0, text: '' });

/** Reads the fields of an item that a packet flags as present. */
export function readFields(reader: PacketReader, fields: number, item: Draft): void {
  if (fields & Field.PLACE) item.place = reader.u32();
  if (fields & Field.FLAGS) item.flags = reader.u32();
  if (fields & Field.WEIGHT) item.weight = reader.u32();
  if (fields & Field.FACE) item.face = reader.u16();
  if (fields & Field.DIRECTION) reader.u8();
  if (fields & Field.TYPE) {
    [item.type, item.subtype] = [reader.u8(), reader.u8()];
    const quality = reader.u8();
    delete item.quality;
    delete item.condition;
    if (quality !== 255) {
      Object.assign(item, { quality, condition: reader.u8(), level: reader.u8() });
      reader.u32(); // The skill that it uses.
    }
  }
  if (fields & Field.NAME) item.name = plain(reader.string());
  if (fields & Field.ANIMATION) reader.u16();
  if (fields & Field.SPEED) reader.u8();
  if (fields & Field.COUNT) item.count = Math.max(1, reader.u32());
  if (fields & Field.EXTRA) {
    if (item.type === Type.SPELL) {
      [item.cost, item.path, item.aims] = [reader.u16(), reader.u32(), reader.u32()];
      item.text = plain(reader.string());
    } else if (item.type === Type.SKILL) {
      [item.level, item.experience] = [reader.u8(), Number(reader.u64())];
      item.text = plain(reader.string());
    }
  }
  if (fields & Field.GLOW) {
    reader.string();
    reader.u8();
  }
}

/** What can be seen of items at one moment. */
export interface Belongings {
  readonly items: ReadonlyMap<number, Item>;
  /** What lies in each place, in order. A container is here only while it is open. */
  readonly lists: ReadonlyMap<number, readonly number[]>;
  /** Whether the list of the ground goes on, or began earlier. */
  readonly next: boolean;
  readonly previous: boolean;
}

/** The items of the player, on the ground and in the open container, and what the player does with them. */
export class Items {
  readonly now = signal<Belongings>({ items: new Map(), lists: new Map(), next: false, previous: false });
  /** Items in the quick slots, by slot from 0. */
  readonly quick = signal<ReadonlyMap<number, number>>(new Map());
  /** The row of quick slots that shows, from 0. */
  readonly row = signal(0);
  /** What was in slots that emptied by themselves. The server does not fill them again. */
  readonly #gone = new Map<number, Item>();
  /** The item that some scrolls and tools work on. */
  readonly marked = signal<number | undefined>(undefined);
  #marking: number | undefined;
  readonly #session: Session;
  readonly #player: () => number | undefined;
  readonly #note: (text: string) => void;
  readonly #fire: (item: Item) => void;

  constructor(session: Session, player: () => number | undefined, note: (text: string) => void, fire: (item: Item) => void) {
    this.#session = session;
    this.#player = player;
    this.#note = note;
    this.#fire = fire;
  }

  get(id: number): Item | undefined { return this.now.value.items.get(id); }

  in(place: number | undefined): Item[] {
    const { items, lists } = this.now.value;
    return (place === undefined ? [] : (lists.get(place) ?? [])).map((id) => items.get(id)!);
  }

  /** What the player carries. */
  get own(): Item[] { return this.in(this.#player()); }

  /** The open container. */
  get open(): Item | undefined {
    const { items, lists } = this.now.value;
    for (const place of lists.keys()) if (place !== GROUND && place !== this.#player()) return items.get(place);
    return undefined;
  }

  /** What a quick slot uses: only things the player carries. */
  inSlot(slot: number): Item | undefined {
    const item = this.get(this.quick.value.get(slot) ?? 0);
    return item && item.place === this.#player() ? item : undefined;
  }

  /** An ITEM packet: a new list, additions to one, or the end of one. */
  receive(body: Uint8Array): void {
    const reader = new PacketReader(body);
    this.#change((items, lists, pages) => {
      const chest = this.open;
      if (reader.u8() !== 0) {
        const emptied = reader.u32();
        for (const id of lists.get(emptied) ?? []) items.delete(id);
        lists.delete(emptied);
        if (emptied === GROUND) pages.next = pages.previous = false;
        if (reader.remaining === 0) {
          // A chest that closes while the ground shows another page is in no list any more.
          if (![...lists.values()].some((list) => list.includes(emptied))) items.delete(emptied);
          return;
        }
      }
      const [place, append] = [reader.u32(), reader.u8() !== 0];
      const added: number[] = [];
      while (reader.remaining > 0) {
        const id = reader.u32();
        const page = id === 0 ? reader.u8() : 0;
        const item = blank(id, place);
        readFields(reader, place === GROUND ? ON_GROUND : ON_GROUND | Field.TYPE | Field.EXTRA, item);
        if (id === 0) {
          if (page === Page.NEXT) pages.next = true;
          else if (page === Page.PREVIOUS) pages.previous = true;
          continue;
        }
        take(items, lists, id);
        items.set(id, item);
        added.push(id);
      }
      // One packet may name an item twice.
      const list = lists.get(place) ?? [];
      lists.set(place, [...new Set(append ? [...list, ...added] : [...added, ...list])]);
      // An open chest may be on another page of the ground; walking away closes it with a packet of its own.
      if (place === GROUND && chest?.place === GROUND && (pages.next || pages.previous) && !items.has(chest.id)) items.set(chest.id, chest);
    });
  }

  update(body: Uint8Array): void {
    const reader = new PacketReader(body);
    const [fields, id] = [reader.u16(), reader.u32()];
    this.#change((items, lists) => {
      const known = items.get(id);
      if (!known) return; // The player's own weight, or something no longer shown.
      const item = { ...known };
      readFields(reader, fields, item);
      if (item.place !== known.place) {
        take(items, lists, id);
        const list = lists.get(item.place);
        if (!list) return;
        lists.set(item.place, [id, ...list]);
      }
      items.set(id, item);
    });
  }

  delete(body: Uint8Array): void {
    const reader = new PacketReader(body);
    this.#change((items, lists) => {
      while (reader.remaining > 0) take(items, lists, reader.u32());
    });
  }

  /** The quick slots, as the server kept them. */
  receiveQuick(body: Uint8Array): void {
    const [reader, quick] = [new PacketReader(body), new Map<number, number>()];
    while (reader.remaining > 0) {
      const [slot, id] = [reader.u8(), reader.u32()];
      if (id !== 0) quick.set(slot, id);
    }
    this.quick.value = quick;
    this.#gone.clear();
  }

  #change(change: (items: Map<number, Item>, lists: Map<number, readonly number[]>, pages: { next: boolean; previous: boolean }) => void): void {
    const { items: before, lists: shown, next, previous } = this.now.value;
    const [items, lists, pages] = [new Map(before), new Map(shown), { next, previous }];
    change(items, lists, pages);
    // The contents of a container go out of sight with it. The ground's list may come again without closing it.
    for (const [place, list] of lists) {
      if (place === GROUND || place === this.#player() || items.has(place)) continue;
      for (const id of list) items.delete(id);
      lists.delete(place);
    }
    this.now.value = { items, lists, ...pages };
    this.#refill(before);
    if (this.marked.value !== undefined && items.get(this.marked.value)?.place !== this.#player()) this.marked.value = undefined;
  }

  /** A slot empties when its item is used up or goes elsewhere. When the same comes again, it goes back into the slot. */
  #refill(before: ReadonlyMap<number, Item>): void {
    if (this.quick.value.size === 0 && this.#gone.size === 0) return;
    const own = this.own;
    const quick = new Map(this.quick.value);
    for (const [slot, id] of this.quick.value) {
      if (own.some((item) => item.id === id)) continue;
      quick.delete(slot);
      const item = before.get(id);
      if (item) this.#gone.set(slot, item);
    }
    if (quick.size !== this.quick.value.size) this.quick.value = quick;
    for (const [slot, gone] of [...this.#gone]) {
      const used = new Set(this.quick.value.values());
      const same = own.find((item) => alike(item, gone) && !used.has(item.id));
      if (same) this.assign(slot, same.id);
    }
  }

  #send(packet: PacketWriter): void {
    if (this.#session.phase === 'playing') this.#session.command(packet);
  }

  /** Casts a spell or uses a skill at the target; uses, wears, takes off, reads or opens anything else. */
  use(item: Item): void {
    if (waits(item)) this.#fire(item);
    else this.apply(item);
  }

  /** Wears, takes off, reads or opens an item, or makes it ready. */
  apply(item: Item): void { this.#send(new PacketWriter(Send.ITEM_APPLY).u32(item.id)); }

  examine(item: Item): void { this.#send(new PacketWriter(Send.ITEM_EXAMINE).u32(item.id)); }

  lock(item: Item): void { this.#send(new PacketWriter(Send.ITEM_LOCK).u32(item.id)); }

  /** Marks an item, or takes the mark away. */
  mark(item: Item): void {
    this.#marking = item.id;
    this.#send(new PacketWriter(Send.ITEM_MARK).u32(item.id));
  }

  /** The server tells about marks in words only. */
  told(text: string): void {
    if (/^Marked item /.test(text)) this.marked.value = this.#marking;
    else if (/^Unmarked item /.test(text)) this.marked.value = undefined;
  }

  /** Moves some of an item, or all of it with 0. */
  move(item: Item, place: number, count = 0): void {
    // The server would drop it: only its text command heeds the lock.
    if ((place === GROUND || this.get(place)?.place === GROUND) && item.flags & Flag.LOCKED) return this.#note(`The ${item.name} is locked. Unlock it before you drop it.`);
    this.#send(new PacketWriter(Send.ITEM_MOVE).u32(place).u32(item.id).u32(count));
  }

  /** Into the player's own things, or into the open container if the server finds one. */
  take(item: Item, count = 0): void {
    const player = this.#player();
    if (player !== undefined) this.move(item, player, count);
  }

  /** Turns a page of the ground's list. */
  page(next: boolean): void { this.#send(new PacketWriter(Send.ITEM_APPLY).u32(0).u8(next ? Page.NEXT : Page.PREVIOUS)); }

  /** Puts an item into a quick slot, or empties the slot. An item has one slot. */
  assign(slot: number, id = 0): void {
    // What the player takes out of a slot does not come back by itself into another one.
    const out = id === 0 ? this.get(this.quick.value.get(slot) ?? 0) : undefined;
    if (out) for (const [at, gone] of [...this.#gone]) if (alike(out, gone)) this.#gone.delete(at);
    const quick = new Map(this.quick.value);
    const set = (at: number, to: number) => {
      this.#gone.delete(at);
      if (to === 0) quick.delete(at);
      else quick.set(at, to);
      this.#send(new PacketWriter(Send.QUICKSLOT).u8(at + 1).u32(to));
    };
    if (id !== 0) for (const [at, other] of this.quick.value) if (other === id && at !== slot) set(at, 0);
    set(slot, id);
    this.quick.value = quick;
  }

  /** Puts an item into a slot. What was there goes to the slot that the item came from. */
  put(slot: number, id: number, from?: number): void {
    if (slot === from || this.get(id)?.place !== this.#player()) return;
    const other = this.inSlot(slot);
    this.assign(slot, id);
    if (from !== undefined && other) this.assign(from, other.id);
  }
}

/** A name without what more than one of it changes: "potions of healing" and "potion of healing". */
const single = (name: string): string => name.split(' ').map((word) => {
  for (const [end, stem] of ENDS) if (end.test(word)) return word.replace(end, stem);
  return word;
}).join(' ');
/** Endings of one and of more, and what they have in common: berry and berries, cookies, staves, glasses, axes. */
const ENDS = [[/(ies|ie|ys|y)$/, 'y'], [/(ves|ve|ffs?|fes?|f)$/, 'f'], [/ss(es)?$/, 'ss'], [/(es|s|e)$/, '']] as const;

/** Whether two piles are of the same thing. */
const alike = (one: Item, other: Item): boolean => one.type === other.type && one.face === other.face && single(one.name) === single(other.name);

/** Removes an item from wherever it is shown. */
function take(items: Map<number, Item>, lists: Map<number, readonly number[]>, id: number): void {
  const place = items.get(id)?.place;
  items.delete(id);
  const list = place === undefined ? undefined : lists.get(place);
  if (list) lists.set(place!, list.filter((other) => other !== id));
}

const FOOD = [6, 54];
const MAGIC = [3, 5, 39, 70, 85, 109, 111];
const WEARABLE = [16, 33, 34, 35, 39, 45, 70, 87, 99, 100, 104, 113];

export type Shelf = 'all' | 'food' | 'magic';
/** Whether an item belongs to a part of the inventory. */
export function onShelf(shelf: Shelf, { type, flags }: Item): boolean {
  // Effects are shown elsewhere.
  if (([Type.SPELL, Type.SKILL, Type.POISON, Type.FORCE] as number[]).includes(type)) return false;
  if (shelf === 'food') return FOOD.includes(type);
  return shelf === 'all' || MAGIC.includes(type) || (flags & Flag.MAGICAL) !== 0;
}

/** Types in the order in which they are sorted, a line for each kind. */
const KINDS = [
  15, 14, 13, // weapons, bows and what they shoot
  33, 16, 34, 87, 104, 100, 113, 35, 99, // what is worn, from shields to boots
  39, 70, 45, // jewellery
  74, Type.SKILL_ITEM, // lights and tools
  6, 54,
  5, 111, 109, 3, // potions, scrolls, wands and rods
  85, 8, Type.REGION_MAP,
  21, Type.CONTAINER,
  60, 36, // gems and money
];

/** Items sorted by kind and then by name. What is of no known kind comes last; the rest stays in the server's order. */
export function sorted(items: readonly Item[]): Item[] {
  const rank = ({ type }: Item) => (KINDS.includes(type) ? KINDS.indexOf(type) : KINDS.length + type);
  // One more of a pile changes its name, but not its place.
  const names = new Map(items.map((item) => [item, single(item.name.toLowerCase())]));
  return [...items].sort((a, b) => rank(a) - rank(b) || names.get(a)!.localeCompare(names.get(b)!, 'en'));
}

/** Whether using an item has to wait until the player can act again. */
export const waits = ({ type }: Item): boolean => type === Type.SPELL || type === Type.SKILL;

/** Whom or what a spell is cast at. */
const Aim = { DIRECTION: 2, SELF: 4, FRIEND: 8, ENEMY: 16 } as const;
/** Skills that work when they are used; the others work by themselves. */
const USABLE = ['find traps', 'remove traps', 'construction'];
export const isUsable = ({ type, name }: Item): boolean => type === Type.SPELL || (type === Type.SKILL && USABLE.includes(name));

/** The mana a spell takes from this caster. */
export function price({ cost, path }: Item, stats: Stats): number {
  const has = (id: number) => ((stats.get(id) ?? 0) & path) !== 0;
  return Math.floor(cost * (has(Stat.ATTUNED) ? 0.8 : 1) * (has(Stat.REPELLED) ? 1.25 : 1) + 1e-9);
}

/** Why a spell cannot be cast now, or nothing. */
export function hindered(item: Item, stats: Stats): string {
  if (item.type !== Type.SPELL) return '';
  if ((stats.get(Stat.DENIED) ?? 0) & item.path) return 'its path is closed to you';
  return price(item, stats) > (stats.get(Stat.MANA) ?? 0) ? 'not enough mana' : '';
}

/** Whom a spell is cast at, in words. */
export function aim({ aims }: Item): string {
  if (aims & Aim.ENEMY) return 'at an enemy you have targeted';
  if (aims & Aim.FRIEND) return 'on a friend you have targeted, or yourself';
  if (aims & Aim.SELF) return 'on yourself';
  // With the first bit too, most need no aim.
  return aims === Aim.DIRECTION ? 'at your target, or ahead' : '';
}

/** The pen for writing is the one skill item that is used and not made ready. */
export const isPen = ({ type, subtype }: Item): boolean => type === Type.SKILL_ITEM && subtype === 0;

/** What using an item is called. Whether a container is open is known by its contents: its flag lags behind. */
export function verb(item: Item, open = false): string {
  const { type, flags } = item;
  if (type === Type.SPELL) return 'Cast';
  if (type === Type.CONTAINER) return open ? 'Close' : flags & Flag.WORN ? 'Open' : 'Ready';
  if (type === 6) return 'Eat';
  if (type === 5 || type === 54) return 'Drink';
  if ([8, 85, 111].includes(type)) return 'Read';
  if (WEARABLE.includes(type)) return flags & Flag.WORN ? 'Take off' : 'Wear';
  if (type === 74) return flags & Flag.WORN ? 'Put out' : 'Light';
  if (isPen(item)) return 'Use';
  if (([3, 13, 14, 15, Type.SKILL_ITEM, 109] as number[]).includes(type)) return flags & Flag.WORN ? 'Put away' : 'Ready';
  return 'Use';
}

/** An item's name as the player reads it. */
export const called = ({ name, count }: Item): string => (count > 1 ? `${count} ${name}` : name);

export const kilograms = (grams: number): string => `${(grams / 1000).toLocaleString('en', { maximumFractionDigits: grams < 10_000 ? 2 : 0 })} kg`;

/** The grams of a pile of items. */
export const weigh = (items: readonly Item[]): number => items.reduce((sum, { weight, count }) => sum + weight * count, 0);

/** Everything worth telling about an item besides its name. */
export function facts(item: Item): string[] {
  const { flags, type, quality, condition, level, weight, count } = item;
  if (type === Type.SKILL) return level > 0 ? [`level ${level}`] : [];
  const told = [[Flag.UNPAID, 'not paid for'], [Flag.CURSED, 'cursed'], [Flag.DAMNED, 'damned'], [Flag.MAGICAL, 'magical'], [Flag.TRAPPED, 'trapped'], [Flag.TWO_HANDED, 'two-handed'], [Flag.LOCKED, 'locked']] as const;
  return [
    kilograms(weight * count),
    ...(quality === undefined || condition === undefined || quality === 0 ? [] : [`quality ${quality}`, `condition ${condition}`]),
    ...(level > 0 ? [`needs level ${level}`] : []),
    ...told.filter(([flag]) => flags & flag).map(([, word]) => word),
  ];
}
