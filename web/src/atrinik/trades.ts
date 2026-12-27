import { batch, computed, signal, type ReadonlySignal } from '@preact/signals';
import { MAXIMUM_ACCEPTED, Refused_Reason as Reason, Service_Kind, type Item, type Offer, type PeopleChoices, type Price, type Trade as Told } from '@atrinik/play-protocol';
import { plain } from '../play/markup.ts';
import type { Choosing, Offer as Offered } from '../play/choosing.ts';
import type { Thing } from '../play/inventory.ts';
import type { Counter, Deal, Stall, Trade, Trial, Ware } from '../play/trade.ts';
import { calledOf, coins, dyesOf, listed, priceOf, spellFacts } from './facts.ts';
import { offerOf } from './models.ts';
import { dealRefusal, type Bargain } from './words.ts';

/** A new window, another price and the answer to the last request take no click for so long: it was meant for what showed before. */
const HASTE_MS = 400;
/** Prices are in thousandths of a copper coin. */
const PARTS = 1000n;

/** What trading needs from around it. */
export interface Market {
  now(): number;
  /** Each asks the server and returns the number of the request. */
  accept(offer: number, count: number, price: bigint, item: number, choices?: readonly number[]): number;
  sell(thing: number, item: number, count: number, price: bigint): number;
  end(): number;
  /** What the player carries, in the order in which it shows. */
  carried(): readonly { readonly item: Item; readonly thing: Thing }[];
  /** An item that somebody offers. */
  show(item: Item): Thing;
  /** What an offered item would look like on the player, if that can be seen. */
  trial?(item: Item, thing: Thing): Trial | undefined;
  /** Lets the player choose another look out of what is offered. */
  chooses?(offer: Offered): Choosing;
  /** The items that are offered now, which can be looked up. */
  offered(items: readonly Item[]): void;
  /** In copper. */
  readonly money: bigint;
  /** The number of a picture. */
  face(image: string): number | undefined;
  note(text: string): void;
}

interface Window { readonly key: number; readonly thing: number; readonly title: string; readonly offers: ReadonlyMap<number, Offer>; readonly prices: ReadonlyMap<number, readonly Price[]> }
/** A window, or what has changed of one, that comes in parts. */
interface Coming { readonly thing: number; readonly isStart: boolean; readonly title: string; readonly parts: Told[] }
interface Asked { readonly request: number; readonly bargain: Bargain; readonly what: string; readonly done: string }

/** Why nobody can pay for another look yet. */
const PROBLEMS: Readonly<Record<NonNullable<Choosing['hindrance']>['why'], (what: string) => string>> = {
  coming: (what) => `You can pay once “${what}” shows on the figure.`,
  hidden: (what) => `Take the hat off to see “${what}” first.`,
  lost: (what) => `The picture for “${what}” cannot be loaded right now. Choose something else, or try again later.`,
};
const signed = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);
const aloud = (copper: bigint): string => (copper === 0n ? 'nothing' : coins(copper));

/** The window for goods and services. `spec/play.md` has the rules under "Trade". */
export class Trades implements Trade {
  readonly stall: ReadonlySignal<Stall | undefined> = computed(() => this.#open.value && this.#read(this.#open.value));
  readonly waits = signal(false);
  readonly news: Trade['news'] = signal(undefined);
  readonly #open = signal<Window | undefined>(undefined);
  readonly #market: Market;
  #coming: Coming | undefined;
  #asked: Asked | undefined;
  /** The requests to close a window. */
  readonly #ends = new Set<number>();
  /** What the player chooses for each offer of a look, until the window closes. */
  readonly #looks = new Map<number, { readonly offered: string; readonly looks: Choosing }>();
  #keys = 0;
  #since = -Infinity;

  constructor(market: Market) { this.#market = market; }

  // What the server says.

  receive(told: Told): void {
    const { thing, isStart, hasMore, title } = told;
    if (isStart) this.#coming = { thing, isStart, title, parts: [] };
    // The rest of a window that the player has closed already.
    else if (!this.#coming && !this.#open.value) return;
    const coming = this.#coming ??= { thing, isStart, title: '', parts: [] };
    if (coming.thing !== thing) return;
    coming.parts.push(told);
    if (hasMore) {
      if (isStart) this.#close();
      return;
    }
    this.#coming = undefined;
    const before = coming.isStart ? undefined : this.#open.value;
    if (!coming.isStart && before?.thing !== thing) return;
    const [offers, prices] = [new Map(before?.offers), new Map(before?.prices)];
    for (const part of coming.parts) {
      for (const id of part.offersGone) offers.delete(id);
      for (const offer of part.offers) {
        const known = offers.get(offer.id);
        // It always gives the same, and what was looked up about it is kept with it.
        offers.set(offer.id, known?.gets.case === 'item' ? { ...offer, gets: known.gets, costs: known.costs } : offer);
      }
      for (const item of part.pricesGone) prices.delete(item);
      // What is said about an item replaces all prices that it had.
      for (const item of new Set(part.prices.map((one) => one.item))) prices.set(item, part.prices.filter((one) => one.item === item));
    }
    const isDearer = before && ([...offers].some(([id, { price }]) => before.offers.has(id) && before.offers.get(id)!.price !== price)
      || [...prices].some(([item, all]) => before.prices.has(item) && all.some(({ offer, price }) => before.prices.get(item)!.some((one) => one.offer === offer && one.price !== price))));
    if (!before) this.#looks.clear();
    if (!before || isDearer) this.#since = this.#market.now();
    batch(() => {
      if (!before) this.news.value = undefined;
      this.#open.value = { key: before?.key ?? (this.#keys += 1), thing, title: before?.title ?? coming.title, offers, prices };
      this.#market.offered([...offers.values()].flatMap(({ gets, costs }) => [...(gets.case === 'item' ? [gets.value] : []), ...costs]));
    });
  }

  /** The window is closed, for whatever reason. */
  ended(): void {
    this.#coming = undefined;
    this.#close();
  }

  #close(): void {
    this.#looks.clear();
    batch(() => {
      this.#open.value = undefined;
      this.news.value = undefined;
      this.#market.offered([]);
    });
  }

  /** The answer to a request. Returns whether it was one of these. */
  answered(request: number): boolean {
    if (this.#ends.delete(request)) {
      // It ended whatever an earlier answer has opened. A later one comes after this.
      this.ended();
      return true;
    }
    if (this.#asked?.request !== request) return false;
    const { done } = this.#asked;
    batch(() => {
      this.#free();
      this.#market.note(done);
      // On a phone the window hides the messages.
      if (this.#open.value) this.news.value = { text: done, isBad: false };
    });
    return true;
  }

  denied(request: number, reason: Reason): boolean {
    if (this.#ends.delete(request)) return true;
    if (this.#asked?.request !== request) return false;
    const { bargain, what } = this.#asked;
    const text = dealRefusal(bargain, reason, what);
    batch(() => {
      this.#free();
      if (this.#open.value) this.news.value = { text, isBad: true };
      else this.#market.note(text);
    });
    return true;
  }

  #free(): void {
    this.#asked = undefined;
    this.waits.value = false;
    this.#since = this.#market.now();
  }

  /** The connection was lost before the server had answered. */
  get doubt(): string { return this.#asked ? `The connection was lost before the server answered (${this.#asked.what}). Your money and your things show whether it worked.` : ''; }

  // What the player wants.

  close(): void {
    if (!this.#open.value) return;
    this.ended();
    this.#ends.add(this.#market.end());
  }

  #ask(bargain: Bargain, what: string, done: string, ask: () => number): void {
    if (this.#asked || this.#market.now() - this.#since < HASTE_MS) return;
    this.news.value = undefined;
    this.#asked = { request: ask(), bargain, what, done };
    this.waits.value = true;
  }

  // What the window shows.

  #read({ key, thing, title, offers, prices }: Window): Stall {
    const all = [...offers.values()];
    const [goods, services] = [all.filter(({ gets }) => gets.case === 'item' || gets.case === 'spell'), all.filter(({ gets }) => gets.case === 'service')];
    const carried = this.#market.carried();
    const sold = carried.flatMap(({ item, thing: its }) => {
      const price = prices.get(item.id)?.find(({ offer }) => offer === 0)?.price;
      return price === undefined ? [] : [this.#sold(thing, item, its, price)];
    });
    const counters: Counter[] = [
      ...(goods.length > 0 ? [{ id: 'buy', name: 'Buy', wares: goods.flatMap((offer) => this.#good(offer)), empty: '' }] : []),
      // Never why something is missing: it could tell what the player does not know.
      { id: 'sell', name: 'Sell', wares: sold, empty: 'You carry nothing that you can sell here.' },
      ...(services.length > 0 ? [{ id: 'services', name: 'Services', wares: services.flatMap((offer) => this.#service(offer, carried, prices)), empty: '' }] : []),
    ];
    return { key, title: title || 'Trade', counters, first: goods.length > 0 ? 'buy' : services.length > 0 ? 'services' : 'sell', money: coins(this.#market.money) };
  }

  /** What it costs, or brings, for a price that shows. */
  #deal(bargain: Bargain, verb: string, price: bigint, count: number, costs: readonly Item[], what: string, done: string, ask: () => number): Deal {
    const { money } = this.#market;
    const exact = price * BigInt(count);
    const isSale = bargain === 'sell';
    const sum = isSale ? exact / PARTS : (exact + PARTS - 1n) / PARTS;
    const after = isSale ? money + sum : money - sum;
    const run = () => this.#ask(bargain, what, done.replace('{sum}', aloud(sum)), ask);
    return {
      label: sum > 0n ? `${verb} for ${coins(sum)}` : isSale || costs.length > 0 ? verb : `${verb} for free`,
      after: after < 0n ? '' : coins(after), gives: costs.map((cost) => calledOf({ ...cost, count: cost.count * count })).join(', '),
      problem: isSale && sum === 0n ? 'That is less than one coin together. Sell more of it at once.' : after < 0n ? `You have ${coins(-after)} too little.` : '',
      ...((!isSale || sum > 0n) && { run }),
    };
  }

  #terms({ id, price, costs, isLimited, stock }: Offer): Pick<Ware, 'id' | 'price' | 'note' | 'most' | 'hasAll'> {
    const goods = costs.map(calledOf).join(', ');
    return {
      id: `offer ${id}`, price: price > 0n ? `${priceOf(price)}${goods && ` and ${goods}`}` : goods || 'free',
      note: !isLimited ? '' : stock === 0 ? 'sold out' : `${stock} left`, most: isLimited ? Math.min(stock, MAXIMUM_ACCEPTED) : MAXIMUM_ACCEPTED, hasAll: false,
    };
  }

  #good(offer: Offer): Ware[] {
    const { id, gets, price, costs } = offer;
    const terms = this.#terms(offer);
    const none: Deal | undefined = terms.most === 0 ? { label: 'Buy', after: '', gives: '', problem: 'Sold out.' } : undefined;
    if (gets.case === 'spell') {
      const { name, description, image } = gets.value;
      return [{
        ...terms, most: Math.min(1, terms.most), name: signed(name), face: this.#market.face(image), facts: ['a spell', ...spellFacts(gets.value)], text: plain(description),
        deal: () => none ?? this.#deal('learn', 'Learn', price, 1, costs, name, `You have learned ${name} for {sum}.`, () => this.#market.accept(id, 1, price, 0)),
      }];
    }
    if (gets.case !== 'item') return [];
    const item = gets.value;
    const thing = this.#market.show(item);
    const { face, called, facts, text, study, spots } = thing;
    const trial = this.#market.trial?.(item, thing);
    return [{
      ...terms, name: called, face, facts, text, ...(study && { study }), ...(spots && { spots }), ...(trial && { trial }),
      deal: (count) => {
        const what = calledOf({ ...item, count: item.count * count });
        const deal = none ?? this.#deal('buy', 'Buy', price, count, costs, what, `You buy ${what} for {sum}.`, () => this.#market.accept(id, count, price, 0));
        // The number that the player chooses counts purchases, and one of them can give several.
        return item.count > 1 && !none ? { ...deal, comes: `You get ${what}.` } : deal;
      },
    }];
  }

  #service(offer: Offer, carried: ReturnType<Market['carried']>, prices: Window['prices']): Ware[] {
    const { id, gets, price, costs } = offer;
    if (gets.case !== 'service') return [];
    const { name, description, image, forItem, kind, offers: looks } = gets.value;
    const terms = this.#terms(offer);
    const none: Deal | undefined = terms.most === 0 ? { label: 'Have it done', after: '', gives: '', problem: 'Not to be had any more.' } : undefined;
    const ware = { ...terms, name: signed(plain(name)), face: image === '' ? undefined : this.#market.face(image), facts: [], text: plain(description) };
    const what = plain(name);
    if (kind === Service_Kind.LOOK) return this.#look(id, looks, ware, price, costs, none);
    if (!forItem) return [{ ...ware, most: Math.min(1, terms.most), deal: () => none ?? this.#deal('serve', 'Have it done', price, 1, costs, what, `${signed(what)}: done for {sum}.`, () => this.#market.accept(id, 1, price, 0)) }];
    const fitting = carried.flatMap(({ item, thing }) => {
      const its = prices.get(item.id)?.find((one) => one.offer === id)?.price;
      return its === undefined ? [] : [{ item, thing, price: its }];
    });
    const [least, most] = [fitting.reduce((low, one) => (low === undefined || one.price < low ? one.price : low), undefined as bigint | undefined), fitting.reduce((high, one) => (one.price > high ? one.price : high), 0n)];
    return [{
      ...ware, price: least === undefined ? '' : `${least < most ? 'from ' : ''}${least > 0n ? priceOf(least) : 'free'}`, things: fitting.map(({ thing }) => thing),
      deal: (count, chosen) => {
        const one = fitting.find(({ thing }) => thing.id === chosen);
        if (none) return none;
        if (!one) return { label: 'Have it done', after: '', gives: '', problem: fitting.length > 0 ? 'Choose what it is for.' : 'You carry nothing that this is for.' };
        // As many of the stack as there are, unless the player wants fewer.
        const some = Math.min(count, one.item.count);
        const its = calledOf({ ...one.item, count: some });
        const deal = this.#deal('serve', 'Have it done', one.price, some, costs, `${what}, ${its}`, `${signed(what)}: done with ${its} for {sum}.`, () => this.#market.accept(id, some, one.price, one.item.id));
        return kind === Service_Kind.WASH ? { ...deal, comes: `All its dyes will be gone: ${listed(dyesOf(one.item))}.` } : deal;
      },
    }];
  }

  /** Another look for the player. The button waits until it can be seen on the figure. */
  #look(id: number, offered: PeopleChoices | undefined, ware: Omit<Ware, 'deal'>, price: bigint, costs: readonly Item[], none: Deal | undefined): Ware[] {
    if (!offered || !this.#market.chooses) return [];
    const offer = offerOf(offered);
    const [as, known] = [JSON.stringify(offer), this.#looks.get(id)];
    const looks = known?.offered === as ? known.looks : this.#market.chooses(offer);
    this.#looks.set(id, { offered: as, looks });
    return [{
      ...ware, most: Math.min(1, ware.most), looks,
      deal: () => {
        if (none) return none;
        const { pairs, isDifferent, hindrance } = looks;
        const { run, ...deal } = this.#deal('serve', 'Change it', price, 1, costs, ware.name, `${ware.name}: done for {sum}.`, () => this.#market.accept(id, 1, price, 0, pairs));
        if (!isDifferent) return { ...deal, after: '', problem: 'Choose something first. You can pay once you look different from now.' };
        // Nobody is to pay for what they have not been shown.
        if (hindrance) return { ...deal, after: '', problem: PROBLEMS[hindrance.why](hindrance.what) };
        return { ...deal, ...(run && { run }) };
      },
    }];
  }

  #sold(keeper: number, item: Item, thing: Thing, price: bigint): Ware {
    const { called, face, facts, text, study, spots } = thing;
    return {
      id: `item ${item.id}`, name: called, face, facts, text, ...(study && { study }), ...(spots && { spots }), price: `${priceOf(price)}${item.count > 1 ? ' each' : ''}`, note: '', most: item.count, hasAll: item.count > 1,
      deal: (count) => {
        const what = calledOf({ ...item, count });
        return this.#deal('sell', 'Sell', price, count, [], what, `You sell ${what} for {sum}.`, () => this.#market.sell(keeper, item.id, count, price));
      },
    };
  }
}
