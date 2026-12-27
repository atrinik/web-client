import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeServer, encodeClient, encodeServer, ItemGroup, Refused_Reason as Reason, Service_Kind, Spell_Aim, type Inventory as Told, type Trade as Message } from '@atrinik/play-protocol';
import { readChoices } from '../../src/assets/choices.ts';
import { Belongings } from '../../src/atrinik/belongings.ts';
import { priceOf } from '../../src/atrinik/facts.ts';
import { Trades } from '../../src/atrinik/trades.ts';
import { Choosing } from '../../src/play/choosing.ts';
import type { Stall } from '../../src/play/trade.ts';
import { CHOICES_FILE, FILES } from '../fake-figures.ts';

type Content = NonNullable<Parameters<typeof encodeServer>[0]['message']>;
/** As it comes from the server, which also shows that it may say so. */
const message = <T>(content: Content): T => decodeServer(encodeServer({ message: content })).message.value as T;
type Trading = Extract<Content, { case: 'trade' }>['value'];
type Offer = NonNullable<Trading['offers']>[number];
type Carrying = Extract<Content, { case: 'inventory' }>['value'];
type Carried = NonNullable<Carrying['items']>;

const goods = (id: number, name: string, more: object = {}) => ({ id, name, plural: `${name}s`, group: ItemGroup.WEAPONS, count: 1, grams: 1000, image: name, identified: true, ...more });
const offer = (id: number, name: string, price: bigint, more: object = {}): Offer => ({ id, price, gets: { case: 'item', value: goods(id + 500, name) }, ...more });
const service = (id: number, name: string, price: bigint, more: object = {}, all: object = {}): Offer => ({ id, price, gets: { case: 'service', value: { kind: Service_Kind.END_WEAKNESS, name, description: '[b]Much[/b] better.', ...more } }, ...all });
const SPELL: Offer = { id: 40, price: 6_000_000n, gets: { case: 'spell', value: { id: 3, name: 'magic bullet', description: 'It hurts.', image: 'bullet', mana: 4, aim: Spell_Aim.LINE, tiles: 7 } } };

function start(items: Carried = [goods(1, 'arrow', { count: 50 }), goods(2, 'ring', { identified: false, count: 3 })], copper = 1000n) {
  const [asked, notes]: [unknown[][], string[]] = [[], []];
  const around = { now: 0 };
  const looked: unknown[] = [];
  const things = new Belongings({ ask: (what) => 900 + looked.push(what), face: ({ image }) => image.length, note: () => undefined });
  const carries = (value: Carrying) => things.inventory(message<Told>({ case: 'inventory', value }));
  const carry = (money: bigint) => carries({ money: { copper: money, grams: 1 } });
  carries({ isStart: true, items, money: { copper, grams: 1 }, load: { grams: 1, limitGrams: 9 } });
  const ask = (one: Parameters<typeof encodeClient>[0]['message'], ...what: unknown[]) => {
    encodeClient({ message: one! });
    return asked.push(what);
  };
  const trades = new Trades({
    now: () => around.now, carried: () => things.carried(), show: (item) => things.show(item), offered: (all) => things.offered(all), get money() { return things.copper; },
    accept: (offer, count, price, item, choices = []) => ask({ case: 'accept', value: { request: 1, offer, count, price, item, choices: [...choices] } }, 'accept', offer, count, price, item, ...(choices.length > 0 ? [choices] : [])),
    chooses: (offer) => new Choosing(() => ({ ...FILES, choices: readChoices(CHOICES_FILE, ['man', 'woman']) }), () => offer, () => ({ name: 'Mira', animation: 'human_male' })),
    sell: (thing, item, count, price) => ask({ case: 'sell', value: { request: 1, thing, item, count, price } }, 'sell', thing, item, count, price),
    end: () => ask({ case: 'endTrade', value: { request: 1 } }, 'end'),
    face: (image) => image.length, note: (text) => notes.push(text),
  });
  const tell = (value: Trading) => {
    trades.receive(message<Message>({ case: 'trade', value: { thing: 7, ...value } }));
    around.now += 1000;
  };
  const open = (offers: Offer[], more: Trading = {}) => tell({ isStart: true, title: 'Conbran', offers, ...more });
  const counter = (id: string) => trades.stall.value?.counters.find((one) => one.id === id);
  const ware = (id: string, name: string) => counter(id)!.wares.find((one) => one.name === name)!;
  const done = () => {
    assert.ok(trades.answered(asked.length));
    around.now += 1000;
  };
  const refuse = (reason: Reason) => {
    assert.ok(trades.denied(asked.length, reason));
    around.now += 1000;
    return trades.news.value?.text;
  };
  return { trades, looked, asked, notes, around, carry, tell, open, counter, ware, done, refuse };
}

test('goods, services and what sells each have their counter', () => {
  const { trades, open, counter, tell } = start();
  open([offer(1, 'sword', 350_000n), service(2, 'end of weakness', 525_000n)], { prices: [{ item: 1, offer: 0, price: 4_000n }] });
  const { title, counters, first, money } = trades.stall.value!;
  assert.deepEqual([title, counters.map(({ name }) => name), first, money], ['Conbran', ['Buy', 'Sell', 'Services'], 'buy', '10 silver']);
  assert.deepEqual(counters.map(({ wares }) => wares.map(({ name, price, note }) => [name, price, note])), [[['sword', '3 silver, 50 copper', '']], [['50 arrows', '4 copper each', '']], [['End of weakness', '5 silver, 25 copper', '']]]);
  assert.equal(counter('services')!.wares[0]!.text, 'Much better.');
  tell({ isStart: true, title: 'Conuld', offers: [service(9, 'food', 0n)] });
  assert.deepEqual([trades.stall.value!.title, trades.stall.value!.first, trades.stall.value!.counters.map(({ id }) => id), counter('services')!.wares[0]!.price], ['Conuld', 'services', ['sell', 'services'], 'free']);
});

test('a purchase names the price that shows, and the sum is rounded as the server does it', () => {
  const { trades, open, ware, asked, done, notes, carry } = start();
  open([offer(1, 'sword', 33_333n)]);
  const deal = ware('buy', 'sword').deal(4);
  assert.deepEqual([deal.label, deal.after, deal.problem], ['Buy for 1 silver, 34 copper', '8 silver, 66 copper', '']);
  deal.run!();
  deal.run!();
  assert.deepEqual([asked, trades.waits.value], [[['accept', 1, 4, 33_333n, 0]], true]);
  carry(866n);
  done();
  assert.deepEqual([trades.waits.value, notes, trades.news.value], [false, ['You buy 4 swords for 1 silver, 34 copper.'], { text: 'You buy 4 swords for 1 silver, 34 copper.', isBad: false }]);
  assert.equal(trades.stall.value!.money, '8 silver, 66 copper');
  assert.match(ware('buy', 'sword').deal(65_535).problem, /too little/);
});

test('a sale is rounded down, and less than a coin is not sold', () => {
  const { open, ware, asked, done, notes } = start();
  open([], { prices: [{ item: 1, offer: 0, price: 400n }] });
  const arrows = ware('sell', '50 arrows');
  assert.deepEqual([arrows.price, arrows.most, arrows.hasAll], ['0.4 copper each', 50, true]);
  const two = arrows.deal(2);
  assert.deepEqual([two.run, two.problem !== ''], [undefined, true]);
  assert.equal(arrows.deal(9).label, 'Sell for 3 copper');
  arrows.deal(50).run!();
  assert.deepEqual(asked, [['sell', 7, 1, 50, 400n]]);
  done();
  assert.deepEqual(notes, ['You sell 50 arrows for 20 copper.']);
});

test('what has no price is not there, and nothing says why', () => {
  const { open, counter, tell } = start();
  open([], { prices: [{ item: 1, offer: 0, price: 4_000n }, { item: 2, offer: 0, price: 9_000n }] });
  assert.equal(counter('sell')!.wares.length, 2);
  tell({ pricesGone: [2] });
  assert.deepEqual(counter('sell')!.wares.map(({ name }) => name), ['50 arrows']);
  tell({ pricesGone: [1] });
  assert.deepEqual([counter('sell')!.wares, counter('sell')!.empty], [[], 'You carry nothing that you can sell here.']);
});

test('a changed price is shown before anything is bought at it', () => {
  const { trades, open, ware, tell, asked, refuse, around } = start();
  open([offer(1, 'sword', 350_000n)]);
  const old = ware('buy', 'sword').deal(1);
  old.run!();
  tell({ offers: [offer(1, 'sword', 400_000n)] });
  assert.match(refuse(Reason.PRICE_CHANGED)!, /price has just changed/);
  assert.deepEqual([ware('buy', 'sword').price, trades.news.value!.isBad], ['4 silver', true]);
  ware('buy', 'sword').deal(1).run!();
  assert.deepEqual(asked.at(-1), ['accept', 1, 1, 400_000n, 0]);
  refuse(Reason.TOO_LITTLE_MONEY);
  // A click just as the price changes was meant for the one before.
  trades.receive(message<Message>({ case: 'trade', value: { thing: 7, offers: [offer(1, 'sword', 300_000n)] } }));
  ware('buy', 'sword').deal(1).run!();
  assert.equal(asked.length, 2);
  around.now += 400;
  ware('buy', 'sword').deal(1).run!();
  assert.deepEqual(asked.at(-1), ['accept', 1, 1, 300_000n, 0]);
});

test('what others buy does not hold up the player', () => {
  const { open, ware, trades, asked, looked } = start();
  open([offer(1, 'sword', 350_000n, { isLimited: true, stock: 5 })]);
  const studied = () => {
    ware('buy', 'sword').study!();
    return looked.length;
  };
  studied();
  trades.receive(message<Message>({ case: 'trade', value: { thing: 7, offers: [offer(1, 'sword', 350_000n, { isLimited: true, stock: 4 })] } }));
  assert.deepEqual([ware('buy', 'sword').note, ware('buy', 'sword').most, studied()], ['4 left', 4, 1], 'and nothing is looked up again');
  ware('buy', 'sword').deal(1).run!();
  assert.equal(asked.length, 1);
});

test('what is sold out stays, and new goods have new numbers', () => {
  const { open, tell, ware, counter, refuse, trades } = start();
  open([offer(1, 'sword', 350_000n, { isLimited: true, stock: 1 }), offer(2, 'axe', 1_000n)]);
  ware('buy', 'sword').deal(1).run!();
  tell({ offers: [offer(1, 'sword', 350_000n, { isLimited: true, stock: 0 })] });
  refuse(Reason.SOLD_OUT);
  const { note, most, deal } = ware('buy', 'sword');
  assert.deepEqual([note, most, deal(1).run, deal(1).problem], ['sold out', 0, undefined, 'Sold out.']);
  tell({ offersGone: [1], offers: [offer(3, 'sword', 200_000n, { isLimited: true, stock: 2 })] });
  assert.deepEqual(counter('buy')!.wares.map(({ id, name }) => [id, name]), [['offer 2', 'axe'], ['offer 3', 'sword']]);
  assert.equal(trades.stall.value!.key, 1, 'it is the same window');
});

test('a large window shows with its last part', () => {
  const { trades, open, tell, counter } = start();
  open([offer(1, 'sword', 1n)], { hasMore: true });
  assert.equal(trades.stall.value, undefined);
  tell({ hasMore: true, offers: [offer(2, 'axe', 1n)], prices: [{ item: 1, offer: 0, price: 1_000n }] });
  tell({ offers: [offer(3, 'bow', 1n)] });
  assert.deepEqual([counter('buy')!.wares.length, counter('sell')!.wares.length, trades.stall.value!.title], [3, 1, 'Conbran']);
  // A change in parts shows at once, too, and one that never ends does not.
  tell({ hasMore: true, offersGone: [1] });
  assert.equal(counter('buy')!.wares.length, 3);
  tell({ offersGone: [2] });
  assert.deepEqual(counter('buy')!.wares.map(({ name }) => name), ['bow']);
  open([offer(4, 'club', 1n)], { hasMore: true });
  trades.ended();
  tell({ offers: [offer(5, 'mace', 1n)] });
  assert.equal(trades.stall.value, undefined);
});

test('a service for one item has the prices of the items', () => {
  const { open, ware, asked, tell, done, notes } = start();
  open([service(5, 'identification', 0n, { kind: Service_Kind.IDENTIFY, forItem: true })], { prices: [{ item: 2, offer: 0, price: 7_000n }, { item: 2, offer: 5, price: 650_000n }] });
  const its = ware('services', 'Identification');
  assert.deepEqual([its.price, its.things!.map(({ called }) => called), its.deal(3).run], ['6 silver, 50 copper', ['3 rings'], undefined]);
  assert.deepEqual([its.deal(1, 2).label, its.deal(65_535, 2).label], ['Have it done for 6 silver, 50 copper', 'Have it done for 19 silver, 50 copper']);
  its.deal(1, 2).run!();
  assert.deepEqual(asked, [['accept', 5, 1, 650_000n, 2]]);
  done();
  assert.deepEqual(notes, ['Identification: done with ring for 6 silver, 50 copper.']);
  // What is said about an item replaces both.
  tell({ prices: [{ item: 2, offer: 0, price: 8_000n }] });
  assert.deepEqual([ware('services', 'Identification').things, ware('services', 'Identification').deal(1, 2).run], [[], undefined]);
});

test('spells are shown, and either answer to learning one is told', () => {
  const { open, ware, refuse, asked, done, notes, trades } = start(undefined, 10_000n);
  open([SPELL]);
  const { name, facts, most, text, deal } = ware('buy', 'Magic bullet');
  assert.deepEqual([name, facts, most, text], ['Magic bullet', ['a spell', 'takes 4 mana', 'flies straight ahead', 'reaches 7 tiles'], 1, 'It hurts.']);
  assert.equal(deal(1).label, 'Learn for 60 silver');
  deal(1).run!();
  assert.equal(refuse(Reason.NOT_POSSIBLE), 'You cannot learn magic bullet now.');
  ware('buy', 'Magic bullet').deal(1).run!();
  assert.equal(refuse(Reason.ALREADY_KNOWN), 'You know magic bullet already.');
  ware('buy', 'Magic bullet').deal(1).run!();
  assert.deepEqual(asked.at(-1), ['accept', 40, 1, 6_000_000n, 0]);
  done();
  assert.deepEqual([notes, trades.news.value!.isBad], [['You have learned magic bullet for 60 silver.'], false]);
});

test('other things can be the price', () => {
  const { open, ware } = start();
  open([offer(1, 'sword', 0n, { costs: [goods(700, 'gem', { count: 2 })] }), offer(2, 'axe', 5_000n, { costs: [goods(701, 'gem')] })]);
  assert.deepEqual([ware('buy', 'sword').price, ware('buy', 'axe').price], ['2 gems', '5 copper and gem']);
  const deal = ware('buy', 'sword').deal(3);
  assert.deepEqual([deal.label, deal.gives], ['Buy', '6 gems']);
});

test('closing goes at once, and what was on its way does not open it again', () => {
  const { trades, open, tell, asked, done } = start();
  open([offer(1, 'sword', 1_000n)]);
  trades.close();
  assert.deepEqual([trades.stall.value, asked], [undefined, [['end']]]);
  tell({ offers: [offer(2, 'axe', 1n)] });
  assert.equal(trades.stall.value, undefined);
  // One that a talk had opened before the server heard of it.
  open([offer(3, 'bow', 1n)]);
  done();
  assert.equal(trades.stall.value, undefined);
  // And one that a talk opens after it.
  open([offer(4, 'bow', 1n)]);
  trades.close();
  done();
  open([offer(5, 'bow', 1n)]);
  assert.equal((trades.stall.value as Stall | undefined)?.counters[0]!.wares.length, 1);
  assert.equal(trades.answered(99), false);
  assert.equal(trades.denied(99, Reason.GONE), false);
});

test('an answer that comes after the end is told among the messages', () => {
  const { trades, open, ware, notes, asked } = start();
  open([offer(1, 'sword', 1_000n)]);
  ware('buy', 'sword').deal(1).run!();
  assert.match(trades.doubt, /lost before the server answered \(sword\)/);
  trades.ended();
  assert.ok(trades.denied(asked.length, Reason.GONE));
  assert.deepEqual([notes, trades.news.value, trades.doubt], [['That is not to be had any more.'], undefined, '']);
});

test('prices are exact', () => {
  assert.deepEqual([350_000n, 1_234_567n, 400n, 100_500n, 12_000_000n, 20n].map(priceOf), ['3 silver, 50 copper', '12 silver, 34.567 copper', '0.4 copper', '1 silver, 0.5 copper', '1 gold, 20 silver', '0.02 copper']);
});

test('a purchase can give several, for things as well as for money', () => {
  const { open, ware, asked } = start();
  open([{ id: 5, price: 20_000n, costs: [goods(70, 'chalk', { count: 2 })], gets: { case: 'item', value: goods(505, 'pot', { count: 3 }) } }]);
  const one = ware('buy', '3 pots').deal(2);
  assert.deepEqual([one.label, one.comes, one.gives], ['Buy for 40 copper', 'You get 6 pots.', '4 chalks']);
  one.run!();
  assert.deepEqual(asked.at(-1)!.slice(0, 3), ['accept', 5, 2], 'the number counts purchases');
});

test('washing names the thing and the dyes that go', () => {
  const { open, ware, asked } = start([goods(1, 'cloak', { dyes: ['woad', '', 'dark_madder'], dyeColours: [0x01203060, 0, 0x01a03020] }), goods(2, 'ring')]);
  open([service(8, 'washing', 0n, { kind: Service_Kind.WASH, forItem: true })], { prices: [{ item: 1, offer: 8, price: 0n }] });
  const wash = ware('services', 'Washing');
  assert.deepEqual([wash.things!.map(({ name }) => name), wash.price, wash.deal(1).run], [['cloak'], 'free', undefined]);
  const deal = wash.deal(1, 1);
  assert.deepEqual([deal.label, deal.comes], ['Have it done for free', 'All its dyes will be gone: woad and dark madder.']);
  deal.run!();
  assert.deepEqual(asked.at(-1), ['accept', 8, 1, 0n, 1]);
});

test('another look is paid for once it can be seen, and the choice is over with the window', () => {
  const { trades, open, tell, ware, asked, done, refuse, notes } = start();
  const look = (id: number, price: bigint) => service(id, 'a new look', price, { kind: Service_Kind.LOOK, offers: { people: 1, options: [{ option: 1, values: [1, 2] }, { option: 2, values: [1, 2] }] } });
  open([look(1, 0n)]);
  const chair = () => ware('services', 'A new look');
  const { looks } = chair();
  assert.deepEqual([looks!.choices.map(({ name }) => name), chair().deal(1).run], [['Body', 'Skin'], undefined]);
  assert.match(chair().deal(1).problem, /different/);
  looks!.pick(1, 1);
  assert.equal(chair().deal(1).run, undefined, 'the body that shows already');
  looks!.pick(2, 1);
  assert.equal(chair().looks, looks, 'it stays while the window is open');
  assert.equal(chair().deal(1).label, 'Change it for free');
  chair().deal(1).run!();
  assert.deepEqual(asked, [['accept', 1, 1, 0n, 0, [1, 1, 2, 1]]]);
  assert.match(refuse(Reason.LOOK_NOT_OFFERED)!, /nothing has happened/);
  chair().deal(1).run!();
  tell({ offersGone: [1], offers: [look(2, 50_000n)] });
  done();
  assert.deepEqual([chair().looks!.hasPicked, chair().price, notes.at(-1)], [false, '50 copper', 'A new look: done for nothing.']);
  chair().looks!.pick(2, 2);
  assert.equal(chair().deal(1).label, 'Change it for 50 copper');
  trades.close();
  open([look(2, 50_000n)]);
  assert.equal(chair().looks!.hasPicked, false);
});
