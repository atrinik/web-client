import { batch, signal } from '@preact/signals';
import {
  Item_Curse, ItemGroup, ItemUse, MAXIMUM_ITEM_REQUESTS, Refused_Reason as Reason, Slot, Thing_Kind,
  type ClientMessage, type Contents, type GroupWeight, type Inventory as Told, type Item, type ItemDetails, type Reading,
} from '@atrinik/play-protocol';
import { kilograms } from '../play/items.ts';
import type { Deed, Inventory, Outfit, Pile, Place, Shelf, Thing } from '../play/inventory.ts';
import type { Somebody } from '../play/dyeing.ts';
import type { Page } from '../play/talk.ts';
import { takesDye } from './dyes.ts';
import { calledOf, coins, factsOf, groupName, groupOf, GROUPS, nameOf, onePiece, spotsOf, USES } from './facts.ts';
import type { Found } from './found.ts';
import { HAND_REQUESTS } from './hands.ts';
import { itemRefusal, type Errand } from './words.ts';

type Case = 'take' | 'takeAll' | 'drop' | 'dropMoney' | 'put' | 'wear' | 'takeOff' | 'useBag' | 'useItem' | 'examine' | 'open' | 'close' | 'dye';
/** What the page can ask about items, without the number. */
export type Asked = { [One in Case]: { case: One; value: Partial<Omit<Extract<ClientMessage['message'], { case: One }>['value'], '$typeName' | '$unknown' | 'request'>> } }[Case];

/** What belongings need from around them. */
export interface Holder {
  /** Sends a request with the next number, which it returns. */
  ask(asked: Asked): number;
  /** The number of a picture. */
  face(item: Pick<Item, 'image' | 'animation'>): number | undefined;
  note(text: string): void;
  /** What the character looks like, the same object while nothing changes, and the number of its old picture. */
  readonly self?: { readonly who: Somebody; readonly animation?: number | undefined };
  /** Opens the window for dyeing with a pot, or for something to dye; missing if the server knows no dyeing. */
  dyes?: ((chosen: { readonly pot: number } | { readonly item: number }) => void) | undefined;
}

interface Waiting {
  readonly errand: Errand;
  /** What the words about a refusal call it. */
  readonly what: string;
  /** Nobody is told if it is refused for one of these reasons. */
  readonly quiet?: readonly Reason[];
  /** The world has said itself what came of it. */
  isTold?: boolean;
  done?(details?: ItemDetails): void;
  /** The item is dyed, and has this number now; without one nobody knows which it is. */
  dyed?(item: number | undefined): void;
  /** Told instead of the player why nothing came of it. */
  failed?(why: string): void;
  /** Whatever came of it. */
  over?(): void;
  /** What is read, as far as it has come. */
  page?: Page;
}
/** A list that comes in parts. */
interface Coming { readonly thing: number; readonly isStart: boolean; readonly items: Item[]; readonly gone: number[] }
interface Opened { readonly thing: number; readonly title: string; readonly found: Found | undefined; readonly items: ReadonlyMap<number, Item>; readonly isHidden: boolean }
interface Load { readonly grams: number; readonly limitGrams: number }

/** So many places are kept for what the player asks for; looking something up uses the others. */
const MOST_STUDIES = 6;
/** One place each is for choosing a target, for sitting down and for talking, two for trading, and some for shots and quick slots, which the server counts together with these. */
export const MOST = MAXIMUM_ITEM_REQUESTS - 5 - HAND_REQUESTS;

/**
 * What may be of use on something beside the player, such as a saw on a tree. The server does not tell for which things
 * that is so, only that the others have no use by themselves.
 */
const TRIED: readonly ItemGroup[] = [ItemGroup.TOOLS, ItemGroup.MATERIALS, ItemGroup.KEYS];

/** What others can see. */
const SEEN: { readonly [One in Slot]?: NonNullable<Place['slot']> } = {
  [Slot.CLOAK]: 'cloak', [Slot.BODY]: 'body', [Slot.LEGS]: 'legs', [Slot.FEET]: 'feet', [Slot.NECK]: 'neck',
  [Slot.HEAD]: 'head', [Slot.HANDS]: 'hands', [Slot.SHIELD]: 'shield', [Slot.WEAPON]: 'weapon', [Slot.RANGED]: 'ranged',
};
const PAGES = [{ id: 'clothes', name: 'Clothes and weapons' }, { id: 'jewellery', name: 'Jewellery' }] as const;
/** Where each place is in the window, from above to below. */
const placed = (page: (typeof PAGES)[number]['id'], side: NonNullable<Place['at']>['side'], places: readonly (readonly [Slot, string])[]): readonly Place[] =>
  places.map(([id, name]) => ({ id, name, slot: SEEN[id], at: { page, side } }));
const PLACES: readonly Place[] = [
  ...placed('clothes', 'left', [[Slot.HEAD, 'Helm'], [Slot.CLOAK, 'Cloak'], [Slot.BODY, 'Armour'], [Slot.LEGS, 'Trousers']]),
  ...placed('clothes', 'right', [[Slot.BRACERS, 'Bracers'], [Slot.HANDS, 'Gauntlets'], [Slot.BELT, 'Belt'], [Slot.FEET, 'Boots']]),
  ...placed('clothes', 'under', [
    [Slot.WEAPON, 'Weapon'], [Slot.SHIELD, 'Shield'], [Slot.RANGED, 'Ranged'], [Slot.AMMUNITION, 'Ammo'], [Slot.LIGHT, 'Light'],
    [Slot.TOOL, 'Tool'], [Slot.TALISMAN, 'Talisman'], [Slot.UNDERCLOTHES, 'Underwear'], [Slot.SOCKS, 'Socks'],
  ]),
  ...placed('jewellery', 'left', [[Slot.HAIR, 'Hair'], [Slot.EARS, 'Ears'], [Slot.BROW, 'Brow'], [Slot.NOSE, 'Nose']]),
  ...placed('jewellery', 'right', [[Slot.HAT_ORNAMENT, 'Hat pin'], [Slot.LIP, 'Lip'], [Slot.NECK, 'Amulet'], [Slot.BELLY, 'Belly']]),
  ...placed('jewellery', 'under', [[Slot.RIGHT_RING, 'Right ring'], [Slot.LEFT_RING, 'Left ring'], [Slot.WRISTS, 'Wrists'], [Slot.ANKLES, 'Ankles']]),
];
/** Places for what is held rather than worn. */
const HELD: readonly Slot[] = [Slot.WEAPON, Slot.RANGED, Slot.AMMUNITION, Slot.TOOL];
const fits = ({ fits }: Item, slot: number): boolean => fits === slot || (fits === Slot.RIGHT_RING && slot === Slot.LEFT_RING);

/** Applies a list, or what has changed of one. */
function apply(before: ReadonlyMap<number, Item>, { isStart, items, gone }: Pick<Coming, 'isStart' | 'items' | 'gone'>): ReadonlyMap<number, Item> {
  const after = new Map(isStart ? [] : before);
  for (const id of gone) after.delete(id);
  for (const item of items) after.set(item.id, item);
  return after;
}

/** What the player carries and has open, as the server tells it, and what the player asks for. `spec/play.md` has the rules under "Items". */
export class Belongings implements Inventory {
  readonly tabs = [{ id: 'carried', name: 'Carried' }, { id: 'worn', name: 'Worn' }];
  readonly sorts = false;
  readonly outfit: Outfit;
  readonly refused = signal<{ readonly text: string } | undefined>(undefined);
  /** What the player reads. */
  readonly page = signal<Page | undefined>(undefined);
  /** The things on the ground within reach. */
  readonly lying = signal<readonly Found[]>([]);
  readonly #own = signal<ReadonlyMap<number, Item>>(new Map());
  readonly #groups = signal<ReadonlyMap<ItemGroup, GroupWeight>>(new Map());
  readonly #money = signal(0n);
  readonly #load = signal<Load>({ grams: 0, limitGrams: 0 });
  readonly #open = signal<Opened | undefined>(undefined);
  /** What the server said about single items. An item that changes is another object. */
  readonly #details = signal<ReadonlyMap<Item, ItemDetails>>(new Map());
  readonly #studied = new WeakSet<Item>();
  /** What was told last of the item with a number, until there is something newer: it changes little when some of a stack are used up. */
  readonly #older = new Map<number, ItemDetails>();
  readonly #change = signal<number | undefined>(undefined);
  readonly #landed = signal<Place | undefined>(undefined);
  /** What somebody offers now. It can be looked up like the player's own. */
  readonly #offered = signal<readonly Item[]>([]);
  readonly #holder: Holder;
  #waiting = new Map<number, Waiting>();
  /** The parts of the inventory, and of what is open. */
  #parts: { readonly items: Item[]; readonly gone: number[]; isStart: boolean; readonly rest: Told[] } | undefined;
  #coming: Coming | undefined;
  /** Things that are opened only to empty them. */
  readonly #unseen = new Set<number>();
  /** Things that are being taken. */
  readonly #asked = new Set<number>();
  /** The things that the player opened, as they were then. */
  readonly #opening = new Map<number, Found>();

  constructor(holder: Holder) {
    this.#holder = holder;
    const list = () => [...this.#own.value.values()];
    const others = () => list().filter(({ worn }) => worn !== Slot.UNSPECIFIED && !PLACES.some(({ id }) => id === worn)).map((item) => this.#carried(item));
    this.outfit = {
      places: PLACES,
      get figure() { return holder.self && { pages: PAGES, ...holder.self }; },
      in: ({ id }) => this.#carried(list().find(({ worn }) => worn === id)),
      fitting: ({ id }) => list().filter((item) => item.worn === Slot.UNSPECIFIED && !item.isUnusable && fits(item, id)).map((item) => this.#carried(item)),
      /** Places that this page does not know. */
      get others() { return others(); },
      get: (id) => this.#carried(this.#own.value.get(id)),
      hinders: () => undefined,
      deeds: ({ id }, place) => {
        const item = this.#own.value.get(id);
        return item ? [...this.#wearing(item, place), ...this.#dyeing(item)] : [];
      },
      change: this.#change, landed: this.#landed,
    };
  }

  // What the server says.

  inventory(told: Told): void {
    const parts = this.#parts ??= { items: [], gone: [], isStart: false, rest: [] };
    parts.isStart ||= told.isStart;
    parts.items.push(...told.items);
    parts.gone.push(...told.gone);
    parts.rest.push(told);
    if (told.hasMore) return;
    this.#parts = undefined;
    batch(() => {
      if (parts.isStart) this.#groups.value = new Map();
      this.#own.value = apply(this.#own.value, parts);
      for (const { groups, money, load } of parts.rest) {
        if (groups.length > 0) this.#groups.value = new Map([...this.#groups.value, ...groups.map((group) => [group.group, group] as const)]);
        if (money) this.#money.value = money.copper;
        if (load) this.#load.value = load;
      }
      this.#forgetDetails();
    });
  }

  contents({ thing, isStart, hasMore, items, gone }: Contents): void {
    if (isStart) {
      // This closes what was open before.
      this.#coming = { thing, isStart, items: [], gone: [] };
      this.#open.value = undefined;
    }
    const coming = this.#coming ??= { thing, isStart, items: [], gone: [] };
    if (coming.thing !== thing) return;
    coming.items.push(...items);
    coming.gone.push(...gone);
    if (hasMore) return;
    this.#coming = undefined;
    const open = this.#open.value;
    if (!coming.isStart && open?.thing !== thing) return;
    const found = coming.isStart ? this.#opening.get(thing) : open!.found;
    this.#open.value = {
      thing, found, items: apply(open?.items ?? new Map(), coming), isHidden: coming.isStart ? this.#unseen.has(thing) : open!.isHidden,
      title: found?.kind === Thing_Kind.ITEM ? 'On the ground here' : found?.name ?? 'Open',
    };
    this.#forgetDetails();
  }

  /** The server has closed it. */
  closed(thing: number): void {
    if (this.#coming?.thing === thing) this.#coming = undefined;
    if (this.#open.value?.thing === thing) this.#open.value = undefined;
  }

  /** The player is somewhere else, which closes everything. */
  arrived(): void {
    this.#older.clear();
    [this.#coming, this.#open.value] = [undefined, undefined];
  }

  reading({ request, title, text }: Reading): void {
    const waiting = this.#waiting.get(request);
    if (waiting) waiting.page = { title: title || waiting.what, text: (waiting.page?.text ?? '') + text };
  }

  /** The answer to a request. Returns whether it was one of these. */
  answered(request: number, details?: ItemDetails, dyed?: number): boolean {
    const waiting = this.#waiting.get(request);
    if (!waiting) return false;
    this.#waiting.delete(request);
    batch(() => {
      if (waiting.page) this.page.value = waiting.page;
      waiting.done?.(details);
      waiting.dyed?.(dyed);
      waiting.over?.();
    });
    return true;
  }

  denied(request: number, reason: Reason, seconds = 0): boolean {
    const waiting = this.#waiting.get(request);
    if (!waiting) return false;
    this.#waiting.delete(request);
    batch(() => {
      waiting.over?.();
      if (waiting.failed) waiting.failed(itemRefusal(waiting.errand, reason, waiting.what, seconds));
      else if (waiting.errand !== 'close' && !waiting.quiet?.includes(reason)) this.#tell(itemRefusal(waiting.errand, reason, waiting.what, seconds));
    });
    return true;
  }

  // What the player wants.

  get #isBusy(): boolean { return this.#waiting.size >= MOST; }

  /** Returns whether it was asked. */
  #ask(asked: Asked, waiting: Waiting): boolean {
    if (this.#isBusy) {
      this.#tell('One thing after the other: the server is still busy with what you asked for.');
      return false;
    }
    this.#waiting.set(this.#holder.ask(asked), waiting);
    return true;
  }

  /** Tells the player what came of something, or why nothing did, where they see it. */
  refuse(text: string): void { this.#tell(text); }

  /** The world tells the player something. What came of using or taking a thing also shows where they look: on a phone the inventory covers the messages. */
  told(text: string): void {
    // The server answers in order, and says this right before.
    const meant = [...this.#waiting.values()].find(({ errand }) => errand === 'use' || errand === 'take' || errand === 'takeAll');
    if (!meant) return;
    meant.isTold = true;
    this.refused.value = { text };
  }

  #tell(text: string): void {
    this.refused.value = { text };
    this.#holder.note(text);
  }

  /** Takes something from the ground, or shows what lies there if it is several things or a chest. */
  meet(found: Found): void {
    if (!found.opens) this.#tell(itemRefusal('open', Reason.NOT_YOURS, found.name));
    else if (found.kind === Thing_Kind.ITEM && found.others === 0) this.#takeUp(found, 0);
    else this.#openUp(found);
  }

  #takeUp({ id, name }: Found, count: number): void {
    // It lies there until the answer comes.
    if (this.#asked.has(id)) return;
    if (this.#ask({ case: 'take', value: { what: { case: 'thing', value: id }, count } }, { errand: 'take', what: name, over: () => this.#asked.delete(id) })) this.#asked.add(id);
  }

  #openUp(found: Found): void {
    const { id, name } = found;
    this.#unseen.delete(id);
    this.#opening.set(id, found);
    this.#ask({ case: 'open', value: { thing: id } }, { errand: 'open', what: name });
  }

  #shut(thing: number): void {
    const open = this.#open.value;
    if (this.#ask({ case: 'close', value: { thing } }, { errand: 'close', what: '', done: () => this.closed(thing) }) && open?.thing === thing) this.#open.value = { ...open, isHidden: true };
  }

  /** Takes all that can be carried: out of what is open, or else from the ground within reach. */
  takeAll(): void {
    const open = this.#shown;
    if (open) return this.#empty(open.thing);
    for (const found of this.lying.value) if (found.kind === Thing_Kind.ITEM && !this.#asked.has(found.id) && !this.#unseen.has(found.id)) {
      if (this.#waiting.size + 3 > MOST) return this.#tell('That is a lot at once. Take all again for the rest.');
      if (found.others === 0) {
        this.#takeUp(found, 0);
        continue;
      }
      // A heap has to be open for that. Nobody needs to see it.
      this.#unseen.add(found.id);
      this.#ask({ case: 'open', value: { thing: found.id } }, { errand: 'open', what: found.name });
      this.#empty(found.id, [Reason.GONE]);
      this.#ask({ case: 'close', value: { thing: found.id } }, { errand: 'close', what: '', done: () => this.closed(found.id), over: () => this.#unseen.delete(found.id) });
    }
  }

  #empty(thing: number, quiet: readonly Reason[] = []): void {
    const waiting: Waiting = {
      errand: 'takeAll', what: this.#open.value?.found?.kind === Thing_Kind.CHEST ? 'chest' : 'heap', quiet,
      done: () => { if (!waiting.isTold && this.#open.value?.thing === thing && this.#open.value.items.size > 0) this.#tell('The rest is too heavy for you, or cannot be taken.'); },
    };
    this.#ask({ case: 'takeAll', value: { thing } }, waiting);
  }

  get #shown(): Opened | undefined { return this.#open.value?.isHidden === false ? this.#open.value : undefined; }

  // For the quick slots.

  /** Something that the player carries. */
  get(id: number): { readonly item: Item; readonly thing: Thing } | undefined {
    const item = this.#own.value.get(id);
    return item && { item, thing: this.#carried(item) };
  }

  worn(slot: Slot): Item | undefined { return [...this.#own.value.values()].find(({ worn }) => worn === slot); }

  // For the trade.

  get copper(): bigint { return this.#money.value; }

  /** All that the player carries, by groups and names. */
  carried(): readonly { readonly item: Item; readonly thing: Thing }[] {
    const rank = new Map(GROUPS.map(([group], at) => [group, at]));
    return [...this.#own.value.values()].sort((a, b) => rank.get(groupOf(a))! - rank.get(groupOf(b))! || a.name.localeCompare(b.name, 'en')).map((item) => ({ item, thing: this.#carried(item) }));
  }

  // For dyeing.

  details(item: Item): ItemDetails | undefined { return this.#details.value.get(item); }

  /** Dyes one part of an item, or of one from a stack, with one pot. Returns whether it was asked. */
  dye(pot: Item, item: Item, number: number, dyed: (item: number | undefined) => void, failed: (why: string) => void): boolean {
    return this.#ask({ case: 'dye', value: { pot: pot.id, item: item.id, number, count: item.count } }, { errand: 'dye', what: nameOf(onePiece(item)), dyed, failed });
  }

  show(item: Item): Thing { return this.#thing(item, () => []); }

  offered(items: readonly Item[]): void {
    if (items.length === 0 && this.#offered.peek().length === 0) return;
    this.#offered.value = items;
    this.#forgetDetails();
  }

  // What the windows show.

  get load(): Inventory['load'] {
    const { grams, limitGrams } = this.#load.value;
    const isTooMuch = grams > limitGrams;
    return { text: `Carrying ${kilograms(grams)} of ${kilograms(limitGrams)}${isTooMuch ? '. That is too much, so you walk slower' : ''}`, isTooMuch };
  }

  /** How many percent slower the load makes: 5 for each tenth above the limit, by the server's rule. */
  get slowness(): number {
    const { grams, limitGrams } = this.#load.value;
    return grams <= limitGrams ? 0 : 5 * Math.min(10, Math.floor(((grams - limitGrams) * 10) / Math.max(1, limitGrams)) + 1);
  }

  get money(): Inventory['money'] {
    const copper = this.#money.value;
    return { text: coins(copper), drop: (count) => this.#ask({ case: 'dropMoney', value: { copper: BigInt(count) } }, { errand: 'drop', what: 'money' }), copper: Number(copper) };
  }

  shelves(): readonly Shelf[] {
    const all = [...this.#own.value.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
    return GROUPS.flatMap(([group, name]): Shelf[] => {
      const things = all.filter((item) => groupOf(item) === group && item.worn === Slot.UNSPECIFIED && !item.bag?.usedFor);
      const used = all.filter(({ bag }) => bag?.usedFor === group);
      if (things.length === 0 && used.length === 0) return [];
      const { bagSlots = 0, grams = 0, gramsWithBags = 0 } = this.#groups.value.get(group) ?? {};
      return [{
        id: `${group}`, name, things: things.map((item) => this.#carried(item)),
        note: gramsWithBags < grams ? `${kilograms(gramsWithBags)} instead of ${kilograms(grams)}` : grams > 0 ? kilograms(grams) : '',
        bags: Array.from({ length: Math.max(bagSlots, used.length) }, (_, at) => this.#carried(used[at])),
        spare: () => all.filter(({ bag }) => bag && !bag.usedFor && (bag.onlyFor === ItemGroup.UNSPECIFIED || bag.onlyFor === group))
          .map((item) => ({ ...this.#carried(item), choice: undefined, deeds: () => [this.#bagging(item, group)] })),
      }];
    });
  }

  near(all: boolean): readonly Pile[] {
    const open = this.#shown;
    // What is open is shown once.
    const lying = this.lying.value.filter(({ id, kind, at, tile }) => (all || kind === Thing_Kind.ITEM) && (!open || (id !== open.thing
      && !(kind === Thing_Kind.ITEM && open.found?.kind === kind && at.level === open.found.at.level && tile.x === open.found.tile.x && tile.y === open.found.tile.y))));
    const items = lying.filter(({ kind }) => kind === Thing_Kind.ITEM);
    return [
      ...(open ? [{
        id: `open ${open.thing}`, title: open.title[0]!.toUpperCase() + open.title.slice(1), isGround: false, close: () => this.#shut(open.thing),
        things: [...open.items.values()].map((item) => this.#thing(item, () => this.#inside(item))),
        note: open.found?.kind === Thing_Kind.CHEST ? 'Everybody uses this, and it is filled anew. Nothing you put in is safe.' : '',
        deeds: open.items.size > 1 ? [{ label: 'Take all', title: 'Take all that you can carry (G)', run: () => this.takeAll() }] : [],
      }] : []),
      ...(lying.length > 0 ? [{
        id: 'ground', title: 'Within reach', isGround: true, things: lying.map((found) => this.#lies(found)),
        deeds: items.length > 1 || items.some(({ others }) => others > 0) ? [{ label: 'Take all', title: 'Take all that lies here (G)', run: () => { this.#hide(); this.takeAll(); } }] : [],
      }] : []),
    ];
  }

  /** What lies on the ground is meant, and not what is open. */
  #hide(): void { if (this.#shown) this.#shut(this.#shown.thing); }

  #lies(found: Found): Thing {
    const { id, name, count, others, kind, image, animation, opens } = found;
    const isItem = kind === Thing_Kind.ITEM;
    const see: Deed = { id: 'open', label: others > 0 ? `See all ${others + 1}` : 'Open', run: () => this.#openUp(found) };
    return {
      id, name, count, face: this.#holder.face({ image, animation }), called: count > 1 ? `${name} (${count})` : name,
      isUsed: false, isBad: false, curse: '', text: '',
      facts: !opens ? ['Those who fought may open it first.'] : others > 0 ? [`and ${others} other ${others === 1 ? 'thing' : 'things'} below`] : [],
      deeds: () => [...((!isItem && opens) || others > 0 ? [see] : []), ...(isItem ? [{ id: 'take', label: others > 0 ? 'Take the top one' : 'Take', counts: true, run: (count: number) => this.#takeUp(found, count) }] : [])],
    };
  }

  #carried(item: Item): Thing;
  #carried(item: Item | undefined): Thing | undefined;
  #carried(item: Item | undefined): Thing | undefined {
    if (!item) return undefined;
    const { bag, use, isUnusable } = item;
    const thing = this.#thing(item, () => this.#doing(item));
    if (bag && !bag.usedFor && !isUnusable && bag.onlyFor === ItemGroup.UNSPECIFIED) {
      return { ...thing, choice: { label: 'Use it for', options: GROUPS.map(([, name]) => name), pick: (at) => this.#bagging(item, GROUPS[at]![0]).run(0) } };
    }
    // Oil, for example, goes into a lamp.
    const lamps = use === ItemUse.OTHER && groupOf(item) === ItemGroup.TOOLS && !isUnusable ? [...this.#own.value.values()].filter((other) => other.use === ItemUse.LIGHT) : [];
    if (lamps.length === 0) return thing;
    return { ...thing, choice: { label: 'Use it on', options: lamps.map((lamp) => `${calledOf(lamp)}${lamp.isLit ? ' (lit)' : ''}`), pick: (at) => this.#ask({ case: 'useItem', value: { item: item.id, on: { case: 'onItem', value: lamps[at]!.id } } }, { errand: 'use', what: nameOf(item) }) } };
  }

  #thing(item: Item, deeds: () => readonly Deed[]): Thing {
    const { id, count, worn, bag, isLit, curse } = item;
    const details = this.#told(item);
    return {
      id, count, deeds, name: nameOf(item), called: calledOf(item), face: this.#holder.face(item), facts: factsOf(item, details), text: details?.description.trim() ?? '',
      isUsed: worn !== Slot.UNSPECIFIED || isLit || (bag?.usedFor ?? 0) !== 0, isBad: curse !== Item_Curse.UNSPECIFIED,
      ...(spotsOf(item).length > 0 && { spots: spotsOf(item) }),
      curse: curse === Item_Curse.DAMNED ? 'damned' : curse === Item_Curse.CURSED ? 'cursed' : '',
      isComing: !details && item.copper === 0n, study: () => this.#study(item),
    };
  }

  /** What is known of an item, or was before it changed. */
  #told(item: Item): ItemDetails | undefined { return this.#details.value.get(item) ?? this.#older.get(item.id); }

  #study(item: Item): void {
    if (this.#studied.has(item) || this.#waiting.size >= MOST_STUDIES || item.copper > 0n) return;
    this.#studied.add(item);
    this.#ask({ case: 'examine', value: { item: item.id } }, {
      errand: 'examine', what: nameOf(item), quiet: [Reason.GONE],
      done: (details) => {
        if (!details) return;
        this.#older.set(item.id, details);
        this.#details.value = new Map([...this.#details.value, [item, details]]);
      },
    });
  }

  #forgetDetails(): void {
    const there = new Set([...this.#own.value.values(), ...this.#open.value?.items.values() ?? [], ...this.#offered.value]);
    if ([...this.#details.value.keys()].some((item) => !there.has(item))) this.#details.value = new Map([...this.#details.value].filter(([item]) => there.has(item)));
  }

  /** Everything to do with something the player carries. */
  #doing(item: Item): readonly Deed[] {
    const { id, use, bag, isUnusable, worn } = item;
    const [open, what] = [this.#shown, nameOf(item)];
    const deeds: Deed[] = [];
    const { dyes } = this.#holder;
    if (item.dye && dyes) deeds.push({ id: 'dye', label: 'Dye…', title: 'Choose what to dye with it. You see it before anything is used up', run: () => dyes({ pot: id }) });
    if (worn !== Slot.UNSPECIFIED || (item.fits !== Slot.UNSPECIFIED && !isUnusable)) deeds.push(...this.#wearing(item, undefined), ...this.#dyeing(item));
    if (bag?.usedFor) deeds.push({ label: 'Take out', title: `It makes your ${groupName(bag.usedFor)} lighter`, run: () => this.#ask({ case: 'takeOff', value: { item: id } }, { errand: 'takeOff', what }) });
    else if (bag?.onlyFor && !isUnusable) deeds.push(this.#bagging(item, bag.onlyFor));
    // What is held to be lit has that already.
    if (use !== ItemUse.UNSPECIFIED && (use !== ItemUse.LIGHT || deeds.length === 0) && !isUnusable) {
      deeds.push({ id: 'use', label: use === ItemUse.LIGHT && item.isLit ? 'Put out' : USES[use] ?? 'Use', run: () => this.#ask({ case: 'useItem', value: { item: id } }, { errand: use === ItemUse.READ ? 'read' : 'use', what }) });
    }
    if (open) deeds.push({ id: 'put', label: `Put into ${open.found?.kind === Thing_Kind.ITEM ? 'the heap' : open.title}`, counts: true, run: (count) => this.#ask({ case: 'put', value: { item: id, count, thing: open.thing } }, { errand: 'put', what }) });
    // After that, which is what a second click means while something is open.
    if (use === ItemUse.UNSPECIFIED && !bag && !item.dye && !isUnusable && TRIED.includes(groupOf(item))) deeds.push({ id: 'use', label: 'Use', title: 'On what is right beside you', run: () => this.#ask({ case: 'useItem', value: { item: id } }, { errand: 'use', what }) });
    if (!item.cannotBeDropped) deeds.push({ label: 'Drop', title: 'Whatever you drop is gone after 10 minutes, and anybody can take it', counts: true, isRash: true, run: (count) => this.#ask({ case: 'drop', value: { item: id, count } }, { errand: 'drop', what }) });
    return deeds;
  }

  /** Putting on and taking off, also for lamps, which are lit while they are held. */
  #wearing(item: Item, place: Place | undefined): readonly Deed[] {
    const { id, worn, fits: slot, use, isLit } = item;
    const [what, isOn, isHeld] = [nameOf(item), worn !== Slot.UNSPECIFIED, HELD.includes(worn === Slot.UNSPECIFIED ? slot : worn)];
    const label = use === ItemUse.LIGHT && isOn === isLit ? (isOn ? 'Put out' : 'Light') : isOn ? (isHeld ? 'Put away' : 'Take off') : isHeld ? 'Ready' : 'Wear';
    const into = place && fits(item, place.id) ? place.id as Slot : Slot.UNSPECIFIED;
    return [{
      id: 'wear', label,
      run: () => {
        if (this.#change.value !== undefined || this.#isBusy) return;
        this.#landed.value = undefined;
        this.#change.value = id;
        this.#ask(isOn ? { case: 'takeOff', value: { item: id } } : { case: 'wear', value: { item: id, slot: into } }, {
          errand: isOn ? 'takeOff' : 'wear', what, over: () => (this.#change.value = undefined),
          done: () => { this.#landed.value = isOn ? undefined : place ?? PLACES.find((one) => one.id === (this.#own.value.get(id)?.worn ?? 0)); },
        });
      },
    }];
  }

  /** For what can be dyed, as soon as the server has told that. */
  #dyeing(item: Item): readonly Deed[] {
    const { dyes } = this.#holder;
    return dyes && takesDye(this.#told(item)) ? [{ id: 'dye', label: 'Dye…', title: 'Choose a dye and see how it looks', run: () => dyes({ item: item.id }) }] : [];
  }

  #bagging(item: Item, group: ItemGroup): Deed {
    return { label: `Use for ${groupName(group)}`, run: () => this.#ask({ case: 'useBag', value: { item: item.id, group } }, { errand: 'bag', what: groupName(group) }) };
  }

  #inside(item: Item): readonly Deed[] {
    return [{ label: 'Take', counts: true, run: (count) => this.#ask({ case: 'take', value: { what: { case: 'item', value: item.id }, count } }, { errand: 'take', what: nameOf(item) }) }];
  }
}
