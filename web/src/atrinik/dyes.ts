import { batch, computed, signal, type ReadonlySignal } from '@preact/signals';
import { ItemLook_Takes as Takes, Slot, type Item, type ItemDetails, type ItemLook } from '@atrinik/play-protocol';
import { bodyOf } from '../assets/figures.ts';
import type { Gear, GearPart } from '../assets/looks.ts';
import type { Area, Dyeable, Dyeing, Model, Pot, Tint } from '../play/dyeing.ts';
import type { Thing } from '../play/inventory.ts';
import { calledOf, colorOf, dyeName, nameOf, onePiece } from './facts.ts';
import { PLACES } from './gear.ts';

/** After an answer no click counts for so long: it was meant for what showed before. */
const HASTE_MS = 400;
/** Something that shows on nearly everything, and something for what is bright itself. */
const [BRIGHT, DARK] = [0x01ff_ffff, 0x0118_1818];
/** What hides what is worn below it. */
const COVERS: { readonly [One in string]?: readonly string[] } = { cloak: [], body: ['cloak'], neck: ['cloak', 'body'], legs: ['cloak', 'body'], feet: ['cloak', 'body'], hands: ['cloak'], bracers: ['cloak'], belt: ['cloak'], shield: ['cloak'], weapon: ['cloak'], ranged: ['cloak'], head: ['cloak'] };

/** What the player carries. */
interface Own { readonly item: Item; readonly thing: Thing }
/** What dyeing needs from around it. */
export interface Vat {
  now(): number;
  carried(): readonly Own[];
  /** What the server has said about an item as it is now. */
  details(item: Item): ItemDetails | undefined;
  /** Uses up a pot; `done` gets the number that the item has then, if the server tells it, and `failed` why nothing has happened. Returns whether it was asked. */
  dye(pot: Item, item: Item, number: number, done: (item: number | undefined) => void, failed: (why: string) => void): boolean;
  /** What the character looks like and wears. */
  readonly look: { readonly name: string; readonly animation: string; readonly gear?: Gear | undefined };
  note(text: string): void;
}

interface Chosen { readonly pot?: number | undefined; readonly item?: number | undefined; readonly number?: number | undefined }

const isPot = ({ item }: Own): boolean => item.dye !== undefined;
/** What somebody could wear or hold, and see on them. */
const isWearable = ({ item }: Own): boolean => item.fits !== Slot.UNSPECIFIED && !item.isUnusable && !item.dye && item.copper === 0n;
/** The kind of dye that a pot has. */
const kindOf = ({ dye }: Item): Takes => (dye!.forMetal ? Takes.METAL : Takes.DYE);
const luminance = (colour: number): number => 0.3 * ((colour >> 16) & 255) + 0.59 * ((colour >> 8) & 255) + 0.11 * (colour & 255);

/** Whether some dye can be used on something. */
export const takesDye = (details: ItemDetails | undefined): boolean => details?.look?.takes.some((takes) => takes === Takes.DYE || takes === Takes.METAL) ?? false;

/** Why something takes none of these dyes; empty if it does, or nobody knows yet. */
function whyNot({ item }: Own, look: ItemLook | undefined, isKnown: boolean, kind: Takes | undefined): string {
  if (!isKnown) return '';
  if (!item.identified) return 'It is not identified. Find out what it is before you dye it.';
  if (!look) return 'Nobody can see it on you, so it cannot be dyed.';
  const has = (wanted: Takes) => look.takes.some((takes) => takes === wanted);
  if (!has(Takes.DYE) && !has(Takes.METAL)) return 'No part of it takes a dye.';
  if (kind === undefined || has(kind)) return '';
  return kind === Takes.DYE ? 'It is all metal, which only takes dyes for metal.' : 'No part of it is metal, and this dye is only for metal.';
}

/** The window for dyeing. `spec/play.md` has the rules under "Dyes". */
export class Dyes implements Dyeing {
  readonly open: ReadonlySignal<number | undefined> = computed(() => this.#open.value);
  readonly waits: ReadonlySignal<boolean> = computed(() => this.#asking.value !== undefined);
  readonly news: Dyeing['news'] = signal(undefined);
  readonly #open = signal<number | undefined>(undefined);
  /** The window that waits for an answer. Another one may have been opened since. */
  readonly #asking = signal<number | undefined>(undefined);
  readonly #chosen = signal<Chosen>({});
  readonly #vat: Vat;
  /** What was known last about the chosen item, for as long as the server has not told anew. */
  #known: { readonly id: number; readonly look: ItemLook | undefined } | undefined;
  #keys = 0;
  #since = -Infinity;
  readonly #lit = new Map<number, { readonly of: Model; readonly model: Model }>();

  readonly #pots = computed<readonly (Own & Pot)[]>(() => this.#vat.carried().filter(isPot).map((own) => ({ ...own, tint: { name: dyeName(own.item.dye!.name), color: colorOf(own.item.dye!.colour) } })));
  readonly #pot = computed(() => this.#pots.value.find(({ item }) => item.id === this.#chosen.value.pot));
  readonly #items = computed<readonly (Own & Dyeable)[]>(() => {
    const pot = this.#pot.value;
    return this.#vat.carried().filter(isWearable).map((own) => {
      const details = this.#vat.details(own.item);
      return { ...own, why: whyNot(own, details?.look, details !== undefined, pot && kindOf(pot.item)) };
    });
  });
  readonly #item = computed(() => this.#items.value.find(({ item }) => item.id === this.#chosen.value.item));
  /** What the chosen item looks like, and whether that is what it is like now. */
  readonly #look = computed(() => {
    const own = this.#item.value;
    if (!own) return undefined;
    const { item } = own;
    const details = this.#vat.details(item);
    if (details) this.#known = { id: item.id, look: details.look };
    return this.#known?.id === item.id ? { look: this.#known.look, isNow: details !== undefined } : undefined;
  });
  readonly #areas = computed<readonly Area[] | undefined>(() => {
    const [found, own, pot] = [this.#look.value, this.#item.value, this.#pot.value];
    if (!found || !own) return undefined;
    const { look } = found;
    return look?.takes.map((takes, at) => {
      const dye = own.item.dyes[at];
      const colour = dye ? own.item.dyeColours[at] : look.parts.flatMap(({ numbers, colours }) => (numbers.includes(at + 1) ? [colours[numbers.indexOf(at + 1)]!] : [])).find((each) => each !== 0);
      const tint: Tint = { name: dye ? dyeName(dye) : 'not dyed', color: colorOf(colour) };
      const why = takes !== Takes.DYE && takes !== Takes.METAL ? 'takes no dye' : !pot || kindOf(pot.item) === takes ? '' : takes === Takes.METAL ? 'metal, takes only dyes for metal' : 'not metal, and this dye is only for metal';
      return { number: at + 1, tint, why };
    }) ?? [];
  });
  /** The only one that there is needs no choice. */
  readonly #area = computed(() => {
    const fit = this.#areas.value?.filter(({ why }) => why === '') ?? [];
    return fit.length === 1 ? fit[0] : fit.find(({ number }) => number === this.#chosen.value.number);
  });
  readonly #now = computed(() => this.#model());
  readonly #then = computed(() => {
    const [pot, area] = [this.#pot.value, this.#area.value];
    return pot && area && this.#model(area.number, pot.item.dye!.colour);
  });

  constructor(vat: Vat) { this.#vat = vat; }

  get pots(): readonly Pot[] { return this.#pots.value; }
  get items(): readonly Dyeable[] { return this.#items.value; }
  get pot(): Pot | undefined { return this.#pot.value; }
  get item(): Dyeable | undefined { return this.#item.value; }
  get areas(): readonly Area[] | undefined { return this.#areas.value; }
  get area(): Area | undefined { return this.#area.value; }
  get now(): Model | undefined { return this.#now.value; }
  get then(): Model | undefined { return this.#then.value; }

  /** Opens the window for a pot or for something to dye. */
  start(chosen: Pick<Chosen, 'pot' | 'item'>): void {
    batch(() => {
      this.news.value = undefined;
      this.#chosen.value = chosen;
      this.#open.value = this.#keys += 1;
    });
  }

  close(): void { this.#open.value = undefined; }

  usePot(id: number): void { this.#choose({ pot: id }); }
  useItem(id: number): void { if (id !== this.#chosen.value.item) this.#choose({ item: id, number: undefined }); }
  useArea(number: number): void { this.#choose({ number }); }

  #choose(chosen: Chosen): void {
    // What is under way is about what was chosen in this window.
    if (this.waits.value && this.#asking.value === this.#open.value) return;
    batch(() => {
      this.news.value = undefined;
      this.#chosen.value = { ...this.#chosen.value, ...chosen };
    });
  }

  study(): void {
    // What was chosen is looked up before the rest.
    this.#item.value?.thing.study?.();
    for (const { thing } of this.#items.value) thing.study?.();
  }

  lit(area: number): Model | undefined {
    const now = this.#now.value;
    if (!now) return undefined;
    const known = this.#lit.get(area);
    if (known?.of === now) return known.model;
    const { look } = this.#look.value!;
    const colour = look!.parts.flatMap(({ numbers, colours }) => colours.filter((_, at) => numbers[at] === area))[0] ?? 0;
    // As drawn, most things are neither.
    const model = this.#model(area, luminance(colour) > 150 ? DARK : BRIGHT)!;
    this.#lit.set(area, { of: now, model });
    return model;
  }

  /** The character with the chosen thing on, one area of it in another colour. */
  #model(area?: number, colour = 0): Model | undefined {
    const { name, animation, gear } = this.#vat.look;
    const [body, look] = [bodyOf(animation), this.#look.value?.look];
    if (!body || !look || look.parts.length === 0) return undefined;
    const tried = look.parts.flatMap(({ slot, name: part, colours, numbers }): GearPart[] => {
      const place = PLACES[slot];
      return place === undefined ? [] : [{ slot: place, name: part, colours: colours.map((each, at) => (area !== undefined && numbers[at] === area ? colour : each)), magic: 0 }];
    });
    const place = tried[0]?.slot;
    if (place === undefined) return undefined;
    // Nothing covers it, and it takes the place of whatever is worn there.
    const others = gear?.parts.filter(({ slot }) => slot !== place && !COVERS[place]?.includes(slot)) ?? [];
    return { body, name, gear: { parts: [...tried, ...others], conditions: [] }, shoots: place === 'ranged' };
  }

  get deal(): Dyeing['deal'] {
    const [pot, own, area, areas, found] = [this.#pot.value, this.#item.value, this.#area.value, this.#areas.value, this.#look.value];
    const label = pot ? `Dye it with ${pot.tint.name}` : 'Dye it';
    if (this.#pots.value.length === 0) return { label, note: 'You have no more dye.' };
    if (!own) return { label, note: 'Choose something to dye.' };
    if (own.why) return { label, note: own.why };
    if (!areas) return { label, note: 'Looking at it…' };
    if (!pot) return { label, note: 'Choose a dye.' };
    if (!area) return { label, note: 'Choose which part to dye.' };
    const { item } = own;
    const before = item.dyes[area.number - 1] ?? '';
    if (before === pot.item.dye!.name) return { label, note: `This part is dyed with ${pot.tint.name} already.` };
    const note = [
      'This uses up one pot.', ...(item.count > 1 ? [`It dyes one of your ${calledOf(item)}.`] : []), ...(before ? [`The ${dyeName(before)} that is there now will be gone.`] : []),
    ].join(' ');
    if (this.waits.value && this.#asking.value !== this.#open.value) return { label, note: 'The last dye is not done yet. One moment…' };
    // Until the server has told what it is like now.
    if (!found?.isNow) return { label, note };
    return { label, note, run: () => this.#dye(pot, own, area.number) };
  }

  #dye(pot: Own & Pot, own: Own, number: number): void {
    const asking = this.#open.value;
    if (asking === undefined || this.waits.value || this.#vat.now() - this.#since < HASTE_MS) return;
    const what = nameOf(onePiece(own.item));
    /** Returns whether the player still looks at what they dyed. */
    const over = (text: string, isBad: boolean): boolean => {
      this.#asking.value = undefined;
      this.#since = this.#vat.now();
      const isHere = this.#open.value === asking;
      if (isHere) this.news.value = { text, isBad };
      if (!isHere || !isBad) this.#vat.note(text);
      return isHere;
    };
    this.news.value = undefined;
    const isAsked = this.#vat.dye(pot.item, own.item, number, (id) => {
      if (!over(`The ${what} is dyed with ${pot.tint.name}.`, false)) return;
      // It may have another number, and then nobody has to look for it. The rest of a stack is not it.
      if (id !== undefined && this.#known) this.#known = { ...this.#known, id };
      this.#chosen.value = { ...this.#chosen.value, item: id };
    }, (why) => over(why, true));
    if (isAsked) this.#asking.value = asking;
  }
}
