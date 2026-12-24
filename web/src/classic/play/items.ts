import { signal } from '@preact/signals';
import { Flag, GROUND, single, Type, waits, type Belongings, type Item } from '../../play/items.ts';
import { plain } from '../../play/markup.ts';
import { Send } from '../protocol/commands.ts';
import { PacketReader, PacketWriter } from '../protocol/packet.ts';
import type { Session } from '../session.ts';

/** Bits of the fields in an ITEM_UPDATE. */
const Field = { PLACE: 1, FLAGS: 2, WEIGHT: 4, FACE: 8, NAME: 16, ANIMATION: 32, SPEED: 64, COUNT: 128, DIRECTION: 256, TYPE: 512, EXTRA: 1024, GLOW: 2048 } as const;
const ON_GROUND = Field.FLAGS | Field.WEIGHT | Field.FACE | Field.DIRECTION | Field.NAME | Field.ANIMATION | Field.SPEED | Field.COUNT | Field.GLOW;
/** Rows of the ground list that turn its pages. */
const Page = { NEXT: 2, PREVIOUS: 3 } as const;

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

/** Whether two piles are of the same thing. */
const alike = (one: Item, other: Item): boolean => one.type === other.type && one.face === other.face && single(one.name) === single(other.name);

/** Removes an item from wherever it is shown. */
function take(items: Map<number, Item>, lists: Map<number, readonly number[]>, id: number): void {
  const place = items.get(id)?.place;
  items.delete(id);
  const list = place === undefined ? undefined : lists.get(place);
  if (list) lists.set(place!, list.filter((other) => other !== id));
}
