import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signal } from '@preact/signals';
import { decodeServer, encodeServer, ItemGroup, ItemLook_Takes as Takes, Refused_Reason as Reason, Slot, type Inventory as Told, type ItemDetails, type Trade as Message } from '@atrinik/play-protocol';
import type { Gear } from '../../src/assets/looks.ts';
import { Belongings, type Asked } from '../../src/atrinik/belongings.ts';
import { Fitting } from '../../src/atrinik/fitting.ts';
import { Trades } from '../../src/atrinik/trades.ts';

type Content = NonNullable<Parameters<typeof encodeServer>[0]['message']>;
/** As it comes from the server, which also shows that it may say so. */
const message = <T>(content: Content): T => decodeServer(encodeServer({ message: content })).message.value as T;
type Carrying = Extract<Content, { case: 'inventory' }>['value'];
type One = NonNullable<Carrying['items']>[number];
type Look = NonNullable<Extract<Content, { case: 'itemDetails' }>['value']['look']>;

const [WOAD, STEEL, GREY] = [0x01203060, 0x01708090, 0x01808080];
const item = (id: number, name: string, more: object = {}): One => ({ id, name, plural: `${name}s`, group: ItemGroup.CLOTHING, count: 1, grams: 1000, image: name, identified: true, ...more });
const dye = (id: number, name: string, colour: number, forMetal = false) => item(id, `pot of ${name}`, { group: ItemGroup.MATERIALS, dye: { name, colour, forMetal } });
const look = (slot: Slot, name: string, ...takes: Takes[]): Look => ({ parts: [{ slot, name, colours: takes.map(() => GREY), numbers: takes.map((_, at) => at + 1) }], takes });
const LOOKS: Readonly<Record<number, Look | undefined>> = {
  1: look(Slot.CLOAK, 'cape', Takes.DYE), 2: look(Slot.BODY, 'shirt', Takes.METAL, Takes.DYE, Takes.DYE), 3: look(Slot.FEET, 'boots', Takes.DYE),
  51: look(Slot.BODY, 'coat', Takes.DYE), 52: look(Slot.HEAD, 'hat', Takes.UNSPECIFIED),
};
const CARRIED = [item(1, 'cloak', { fits: Slot.CLOAK }), item(2, 'robe', { fits: Slot.BODY, worn: Slot.BODY }), item(3, 'boots', { fits: Slot.FEET }), item(4, 'ring', { fits: Slot.RIGHT_RING })];
const GOODS = [item(51, 'coat', { fits: Slot.BODY }), item(52, 'odd hat', { fits: Slot.HEAD, identified: false }), item(53, 'gem'), dye(54, 'woad', WOAD), dye(55, 'steel', STEEL, true)];
const GEAR: Gear = { parts: [{ slot: 'cloak', name: 'cape', colours: [], magic: 0 }, { slot: 'body', name: 'rags', colours: [], magic: 0 }], conditions: [] };

function start(carried: readonly One[] = CARRIED, animation = 'human_female') {
  const asked: Asked[] = [];
  const who = signal({ name: 'Ada', animation, gear: GEAR as Gear | undefined });
  const own = new Belongings({ ask: (what) => asked.push(what), face: () => 1, note: () => undefined });
  const fitting = new Fitting({ carried: () => own.carried(), details: (one) => own.details(one), get look() { return who.value; } });
  const never = () => assert.fail('a look asks for nothing else');
  const trades = new Trades({
    now: () => 1000, carried: () => own.carried(), show: (one) => own.show(one), offered: (all) => own.offered(all), trial: (one, thing) => fitting.of(one, thing), money: 100n,
    accept: never, sell: never, end: never, face: () => 1, note: never,
  });
  own.inventory(message<Told>({ case: 'inventory', value: { isStart: true, items: [...carried], money: { copper: 100n, grams: 1 }, load: { grams: 1, limitGrams: 9 } } }));
  trades.receive(message<Message>({ case: 'trade', value: { thing: 7, isStart: true, title: 'Tamsin', offers: GOODS.map((value, at) => ({ id: at + 1, price: 1000n, gets: { case: 'item' as const, value } })) } }));
  const ware = (name: string) => trades.stall.value!.counters[0]!.wares.find((one) => one.name === name)!;
  let answered = 0;
  /** Answers what is asked about items while something is looked at. Nobody tells about those that are `gone`. */
  const see = (name: string, gone: readonly number[] = []) => {
    for (let round = 0; round < 40; round += 1) {
      ware(name).study?.();
      ware(name).trial?.study();
      if (answered === asked.length) return ware(name).trial;
      const what = asked[answered++]!;
      assert.equal(what.case, 'examine');
      const { item: id } = what.value as { item: number };
      if (gone.includes(id)) {
        own.denied(answered, Reason.GONE);
        continue;
      }
      const its = LOOKS[id];
      own.answered(answered, message<ItemDetails>({ case: 'itemDetails', value: { request: answered, item: id, description: '', copper: 1n, ...(its && { look: its }) } }));
    }
    return assert.fail('it asks again and again');
  };
  const carry = (items: readonly One[]) => own.inventory(message<Told>({ case: 'inventory', value: { items: [...items] } }));
  return { ware, see, asked, who, carry };
}
const parts = (model: { readonly gear: Gear } | undefined) => model?.gear.parts.map(({ slot, name, colours }) => [slot, name, ...colours]);

test('clothes for sale are worn in place of the own ones, without what covers them', () => {
  const { ware, see } = start();
  assert.equal(ware('coat').trial, undefined, 'nobody has asked about it');
  const trial = see('coat')!;
  assert.deepEqual(parts(trial.now), [['body', 'rags']], 'the cloak would hide it');
  assert.deepEqual(parts(trial.then), [['body', 'coat', GREY]]);
  assert.deepEqual([trial.caption, trial.note, trial.dyes], ['With it', '', undefined]);
  assert.equal(see('coat'), trial);
  assert.equal(trial.then, trial.then, 'the same figure is not drawn again');
});

test('what cannot be seen on somebody offers no look', () => {
  const { see } = start();
  assert.equal(see('gem'), undefined);
  assert.equal(start(CARRIED, 'dragon').see('coat'), undefined);
  assert.equal(start(CARRIED, 'dragon').see('pot of woad'), undefined);
});

test('a thing that is not identified shows only its plain kind, and says so', () => {
  const { see } = start();
  const trial = see('odd hat')!;
  assert.match(trial.note, /not identified/);
  assert.ok(trial.then!.gear.parts.every(({ magic }) => magic === 0));
});

test('the figure follows what the player wears', () => {
  const { see, who } = start();
  const trial = see('coat')!;
  who.value = { ...who.value, gear: { parts: [{ slot: 'feet', name: 'sandals', colours: [], magic: 0 }], conditions: [] } };
  assert.deepEqual(parts(trial.now), [['feet', 'sandals']]);
  assert.deepEqual(parts(trial.then), [['body', 'coat', GREY], ['feet', 'sandals']]);
});

test('a dye begins on what is worn, with the first part that takes it', () => {
  const { see } = start();
  const trial = see('pot of woad')!;
  assert.equal(trial.caption, 'With woad');
  assert.deepEqual([trial.dyes!.item?.thing.name, trial.dyes!.area?.number], ['robe', 2]);
  assert.deepEqual(parts(trial.now), [['body', 'shirt', GREY, GREY, GREY]]);
  assert.deepEqual(parts(trial.then), [['body', 'shirt', GREY, WOAD, GREY]]);
  assert.deepEqual(trial.dyes!.items.filter(({ why }) => why === '').map(({ thing }) => thing.name), ['boots', 'cloak', 'robe']);
});

test('of all that is worn, a dye begins on what shows most', () => {
  const { see } = start([item(3, 'boots', { fits: Slot.FEET, worn: Slot.FEET }), item(1, 'cloak', { fits: Slot.CLOAK, worn: Slot.CLOAK }), item(2, 'robe', { fits: Slot.BODY })]);
  assert.equal(see('pot of woad')!.dyes!.item?.thing.name, 'cloak');
});

test('the choice of thing and part stays, also for the next dye, as long as it takes that', () => {
  const { see, ware } = start();
  const woad = see('pot of woad')!;
  woad.dyes!.useArea(3);
  see('pot of woad');
  assert.equal(woad.dyes!.area?.number, 3);
  woad.dyes!.useItem(3);
  see('pot of woad');
  assert.deepEqual(parts(woad.then)?.[0], ['feet', 'boots', WOAD]);
  assert.equal(ware('pot of steel').trial!.then, undefined, 'never in the colour of the other one');
  const steel = see('pot of steel')!;
  assert.deepEqual([steel.dyes!.item?.thing.name, steel.dyes!.area?.number], ['robe', 1], 'boots take no dye for metal');
  assert.deepEqual(parts(steel.then), [['body', 'shirt', STEEL, GREY, GREY]]);
});

test('after a change of clothes a dye begins on what is worn now, unless the player has chosen', () => {
  const [cloak, robe] = [CARRIED[0]!, CARRIED[1]!];
  const { see, carry } = start();
  const change = (isRobe: boolean) => carry([{ ...robe, worn: isRobe ? Slot.BODY : Slot.UNSPECIFIED }, { ...cloak, worn: isRobe ? Slot.UNSPECIFIED : Slot.CLOAK }]);
  assert.equal(see('pot of woad')!.dyes!.item?.thing.name, 'robe');
  change(false);
  assert.equal(see('pot of woad')!.dyes!.item?.thing.name, 'cloak');
  see('pot of woad')!.dyes!.useItem(1);
  change(true);
  assert.equal(see('pot of woad')!.dyes!.item?.thing.name, 'cloak');
});

test('a small change of a thing takes away neither it nor the chosen part', () => {
  const { see, carry, ware } = start();
  const robe = CARRIED[1]!;
  carry([{ ...robe, grams: 900 }]);
  see('pot of woad');
  carry([{ ...robe, grams: 800 }]);
  const { dyes } = ware('pot of woad').trial!;
  ware('pot of woad').trial!.study();
  assert.equal(dyes!.item?.thing.name, 'robe', 'nobody has answered yet');
  see('pot of woad');
  dyes!.useArea(3);
  carry([{ ...robe, grams: 700 }]);
  ware('pot of woad').trial!.study();
  see('pot of woad');
  assert.deepEqual([dyes!.item?.thing.name, dyes!.area?.number], ['robe', 3]);
});

test('what the player has chosen comes back with a dye that it takes', () => {
  const { see, carry } = start();
  see('pot of woad')!.dyes!.useItem(3);
  assert.equal(see('pot of steel')!.dyes!.item?.thing.name, 'robe');
  carry([{ ...CARRIED[1]!, worn: Slot.UNSPECIFIED }]);
  assert.equal(see('pot of woad')!.dyes!.item?.thing.name, 'boots');
});

test('a thing that the server tells nothing about does not hold up the rest', () => {
  const { see } = start();
  assert.equal(see('pot of woad', [2])!.dyes!.item?.thing.name, 'cloak');
});

test('whoever has nothing for a dye is told so by an empty choice', () => {
  const { see } = start([CARRIED[3]!]);
  const trial = see('pot of woad')!;
  assert.deepEqual([trial.dyes!.items.filter(({ why }) => why === ''), trial.dyes!.item, trial.now, trial.then], [[], undefined, undefined, undefined]);
});
