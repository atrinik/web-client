import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signal } from '@preact/signals';
import { decodeServer, encodeClient, encodeServer, ItemGroup, ItemLook_Takes as Takes, Refused_Reason as Reason, Slot, type Inventory as Told, type ItemDetails } from '@atrinik/play-protocol';
import type { Gear } from '../../src/assets/looks.ts';
import { Belongings, type Asked } from '../../src/atrinik/belongings.ts';
import { Dyes } from '../../src/atrinik/dyes.ts';

type Message = NonNullable<Parameters<typeof encodeServer>[0]['message']>;
/** As it comes from the server, which also shows that it may say so. */
const message = <T>(content: Message): T => decodeServer(encodeServer({ message: content })).message.value as T;
type Carrying = Extract<Message, { case: 'inventory' }>['value'];
type One = NonNullable<Carrying['items']>[number];
type Look = NonNullable<Extract<Message, { case: 'itemDetails' }>['value']['look']>;

const item = (id: number, name: string, more: object = {}): One => ({ id, name, plural: `${name}s`, group: ItemGroup.CLOTHING, count: 1, grams: 1000, image: name, identified: true, ...more });
const [WOAD, MADDER, GOLD] = [0x01203060, 0x01a03020, 0x01e0c040];
const pot = (id: number, name: string, colour: number, more: object = {}): One => item(id, `pot of ${name}`, { group: ItemGroup.MATERIALS, dye: { name, colour }, ...more });
const CLOAK = item(1, 'cloak', { fits: Slot.CLOAK });
const COATS = item(2, 'coat', { fits: Slot.BODY, count: 3 });
const MAIL = item(3, 'mail', { fits: Slot.BODY });
const RING = item(4, 'ring', { fits: Slot.RIGHT_RING });
const RIDDLE = item(5, 'odd hat', { fits: Slot.HEAD, identified: false });
const POTS = [pot(11, 'woad', WOAD, { count: 2 }), pot(12, 'madder', MADDER)];
const LOOKS: Readonly<Record<number, Look | undefined>> = {
  1: { parts: [{ slot: Slot.CLOAK, name: 'cloak', colours: [0x01808080], numbers: [1] }], takes: [Takes.DYE] },
  2: { parts: [{ slot: Slot.BODY, name: 'shirt', colours: [0x01f0f0f0, 0x01101010], numbers: [1, 2] }, { slot: Slot.BODY, name: 'belt', colours: [0x01101010, 0x01c0c0c0, 0], numbers: [2, 3, 4] }], takes: [Takes.DYE, Takes.DYE, Takes.METAL, 9 as Takes] },
  3: { parts: [{ slot: Slot.BODY, name: 'plate', colours: [0x01c0c0c0], numbers: [1] }], takes: [Takes.METAL] },
  5: { parts: [{ slot: Slot.HEAD, name: 'hat', colours: [0], numbers: [1] }], takes: [Takes.UNSPECIFIED] },
};
const GEAR: Gear = { parts: [{ slot: 'cloak', name: 'cape', colours: [], magic: 0 }, { slot: 'body', name: 'rags', colours: [], magic: 0 }, { slot: 'feet', name: 'boots', colours: [], magic: 0 }], conditions: [] };

function start(items: readonly One[] = [CLOAK, COATS, MAIL, RING, RIDDLE, ...POTS], animation = 'human_female') {
  const [asked, notes]: [Asked[], string[]] = [[], []];
  const around = { now: 0 };
  const look = signal({ name: 'Ada', animation, gear: GEAR as Gear | undefined });
  const own: Belongings = new Belongings({
    ask: (what) => {
      // It may be said to the server.
      encodeClient({ message: { case: what.case, value: { ...what.value, request: 1 } } as never });
      return asked.push(what);
    },
    face: () => 1, note: (text) => notes.push(text), dyes: (chosen) => dyes.start(chosen),
  });
  const dyes: Dyes = new Dyes({
    now: () => around.now, carried: () => own.carried(), details: (one) => own.details(one), dye: (...what) => own.dye(...what), get look() { return look.value; }, note: (text) => notes.push(text),
  });
  const tell = (value: Carrying) => own.inventory(message<Told>({ case: 'inventory', value }));
  /** Answers all questions about items. */
  const answer = (looks = LOOKS) => {
    for (let round = 0; round < 9; round += 1) {
      const from = asked.length;
      dyes.study();
      asked.slice(from).forEach((what, at) => {
        assert.equal(what.case, 'examine');
        const { item: id } = what.value as { item: number };
        const request = from + at + 1;
        const one = looks[id];
        own.answered(request, message<ItemDetails>({ case: 'itemDetails', value: { request, item: id, description: '', copper: 1n, ...(one && { look: one }) } }));
      });
      if (asked.length === from) return;
    }
    assert.fail('it asks again and again');
  };
  tell({ isStart: true, items: [...items], money: { copper: 1n, grams: 1 }, load: { grams: 1, limitGrams: 9 } });
  around.now = 1000;
  const deeds = (id: number) => own.get(id)!.thing.deeds().map(({ label }) => label);
  const dyed = (id: number) => {
    assert.ok(own.answered(asked.length, undefined, id));
    around.now += 1000;
  };
  return { own, dyes, asked, notes, around, look, tell, answer, deeds, dyed };
}
const names = (things: readonly { readonly thing: { readonly name: string } }[]) => things.map(({ thing }) => thing.name);

test('dyeing begins at a pot, and at everything that takes a dye', () => {
  const { own, dyes, answer, deeds, tell } = start();
  assert.deepEqual([deeds(11)[0], deeds(1).includes('Dye…')], ['Dye…', false], 'nobody knows yet what the cloak takes');
  answer();
  assert.deepEqual([1, 2, 3, 4, 5].map((id) => deeds(id).includes('Dye…')), [true, true, true, false, false]);
  assert.deepEqual(own.outfit.deeds(own.get(1)!.thing, undefined).map(({ label }) => label), ['Wear', 'Dye…']);
  tell({ items: [{ ...CLOAK, conditionPercent: 50 }] });
  assert.ok(deeds(1).includes('Dye…'), 'the button stays while a changed thing is looked up again');
  own.get(11)!.thing.deeds()[0]!.run(0);
  assert.deepEqual([dyes.open.value, dyes.pot?.tint, dyes.item], [1, { name: 'woad', color: '#203060' }, undefined]);
  own.get(1)!.thing.deeds().find(({ label }) => label === 'Dye…')!.run(0);
  assert.deepEqual([dyes.open.value, dyes.pot, dyes.item?.thing.name], [2, undefined, 'cloak']);
  dyes.close();
  assert.equal(dyes.open.value, undefined);
});

test('without dyeing on the server nothing offers it', () => {
  const own = new Belongings({ ask: () => 1, face: () => 1, note: () => undefined });
  own.inventory(message<Told>({ case: 'inventory', value: { isStart: true, items: [CLOAK, ...POTS] } }));
  assert.deepEqual([1, 11].map((id) => own.get(id)!.thing.deeds().map(({ label }) => label)), [['Wear', 'Drop'], ['Drop']]);
});

test('what cannot be dyed says why', () => {
  const { dyes, answer, tell } = start([CLOAK, COATS, MAIL, RING, RIDDLE, ...POTS, pot(13, 'gilt', GOLD, { dye: { name: 'gilt', colour: GOLD, forMetal: true } })]);
  dyes.start({ pot: 11 });
  assert.ok(dyes.items.every(({ why }) => why === ''), 'not before it is known');
  answer();
  const why = () => Object.fromEntries(dyes.items.flatMap(({ thing, why }) => (why ? [[thing.name, why]] : [])));
  assert.deepEqual(why(), {
    mail: 'It is all metal, which only takes dyes for metal.', ring: 'Nobody can see it on you, so it cannot be dyed.', 'odd hat': 'It is not identified. Find out what it is before you dye it.',
  });
  dyes.useItem(3);
  assert.deepEqual([dyes.deal.note, dyes.deal.run], [why()['mail'], undefined]);
  dyes.usePot(13);
  assert.deepEqual([Object.keys(why()), why()['cloak']], [['cloak', 'odd hat', 'ring'], 'No part of it is metal, and this dye is only for metal.']);
  tell({ items: [{ ...MAIL, isUnusable: true }] });
  assert.ok(!names(dyes.items).includes('mail'));
});

test('each part has its colour with a name, and a reason if this dye is not for it', () => {
  const { dyes, answer } = start([{ ...COATS, dyes: ['', 'dark_madder'], dyeColours: [0, MADDER] }, ...POTS]);
  dyes.start({ item: 2 });
  assert.equal(dyes.deal.note, 'Looking at it…');
  answer();
  assert.deepEqual(dyes.areas!.map(({ number, tint, why }) => [number, tint.name, tint.color, why]), [
    [1, 'not dyed', '#f0f0f0', ''], [2, 'dark madder', '#a03020', ''], [3, 'not dyed', '#c0c0c0', ''], [4, 'not dyed', undefined, 'takes no dye'],
  ]);
  assert.equal(dyes.deal.note, 'Choose a dye.');
  dyes.usePot(11);
  assert.equal(dyes.areas![2]!.why, 'metal, takes only dyes for metal');
  assert.deepEqual([dyes.deal.note, dyes.deal.run], ['Choose which part to dye.', undefined]);
  dyes.useArea(3);
  assert.equal(dyes.area, undefined, 'metal cannot be chosen for this dye');
  dyes.useArea(2);
  assert.deepEqual([dyes.deal.label, dyes.deal.note], ['Dye it with woad', 'This uses up one pot. It dyes one of your 3 coats. The dark madder that is there now will be gone.']);
});

test('a dye is asked for once, and goes on with the dyed one of a stack', () => {
  const { dyes, asked, answer, tell, dyed, around, notes } = start();
  dyes.start({ pot: 11 });
  dyes.useItem(2);
  answer();
  dyes.useArea(1);
  const count = asked.length;
  dyes.deal.run!();
  dyes.deal.run!();
  assert.deepEqual([asked.length - count, asked.at(-1)], [1, { case: 'dye', value: { pot: 11, item: 2, number: 1, count: 3 } }]);
  dyes.useItem(1);
  assert.equal(dyes.item!.thing.id, 2, 'nothing else is chosen meanwhile');
  tell({ items: [{ ...COATS, count: 2 }, { ...COATS, id: 20, count: 1, dyes: ['woad'], dyeColours: [WOAD] }, { ...POTS[0]!, count: 1 }] });
  dyed(20);
  assert.deepEqual([dyes.waits.value, dyes.item!.thing.id, dyes.news.value], [false, 20, { text: 'The coat is dyed with woad.', isBad: false }]);
  assert.equal(notes.at(-1), 'The coat is dyed with woad.');
  assert.deepEqual([dyes.areas!.length, dyes.areas![0]!.tint.name], [4, 'woad'], 'its parts stay while the server is asked about it');
  assert.deepEqual([dyes.deal.note, dyes.deal.run], ['This part is dyed with woad already.', undefined]);
  dyes.useArea(2);
  assert.equal(dyes.deal.run, undefined, 'not before the server has told what it is like now');
  answer({ ...LOOKS, 20: LOOKS[2] });
  around.now -= 900;
  dyes.deal.run!();
  assert.equal(dyes.waits.value, false, 'a click right after the answer was meant for the last one');
  around.now += 900;
  dyes.deal.run!();
  assert.deepEqual(asked.at(-1), { case: 'dye', value: { pot: 11, item: 20, number: 2, count: 1 } });
});

test('without the new number it still worked, and nothing is chosen any more', () => {
  const { own, dyes, asked, answer } = start();
  dyes.start({ pot: 12 });
  dyes.useItem(1);
  answer();
  assert.equal(dyes.area!.number, 1, 'the only part needs no choice');
  dyes.deal.run!();
  own.answered(asked.length);
  assert.deepEqual([dyes.news.value!.isBad, dyes.item, dyes.deal.note], [false, undefined, 'Choose something to dye.']);
});

test('a refusal says why in the window, and leaves everything as it was', () => {
  const { own, dyes, asked, answer, around } = start();
  dyes.start({ pot: 12 });
  dyes.useItem(1);
  answer();
  for (const [reason, text] of [[Reason.GONE, /not as it was any more/], [Reason.CANNOT_USE, /not a pot/], [Reason.CANNOT_DYE, /does not take this dye/], [Reason.SAME_DYE, /already/], [Reason.TOO_MANY_ITEMS, /too many different things/], [Reason.UNSPECIFIED, /cannot dye/]] as const) {
    around.now += 1000;
    dyes.deal.run!();
    own.denied(asked.length, reason);
    assert.match(dyes.news.value!.text, text);
    assert.deepEqual([dyes.news.value!.isBad, dyes.waits.value, dyes.item!.thing.id, dyes.pot!.thing.id], [true, false, 1, 12]);
  }
});

test('an answer leaves alone what was opened since', () => {
  const { own, dyes, asked, answer, dyed, around, notes } = start();
  const ask = () => {
    dyes.start({ pot: 12 });
    dyes.useItem(1);
    answer();
    dyes.deal.run!();
    assert.equal(dyes.waits.value, true);
  };
  ask();
  dyes.close();
  dyes.start({ item: 2 });
  answer();
  dyes.usePot(11);
  dyes.useArea(2);
  assert.deepEqual([dyes.pot!.thing.id, dyes.area!.number, dyes.deal.note, dyes.deal.run], [11, 2, 'The last dye is not done yet. One moment…', undefined], 'it can be chosen from, but not dyed yet');
  dyed(1);
  assert.deepEqual([dyes.item!.thing.id, dyes.pot!.thing.id, dyes.areas!.length, dyes.news.value, notes.at(-1)], [2, 11, 4, undefined, 'The cloak is dyed with madder.']);
  assert.ok(dyes.deal.run);

  ask();
  dyes.close();
  around.now += 1000;
  own.denied(asked.length, Reason.TOO_MANY_ITEMS);
  assert.match(notes.at(-1)!, /too many different things/, 'nobody sees the window any more');
  assert.deepEqual([dyes.waits.value, dyes.news.value], [false, undefined]);
});

test('the last pot leaves the choice of another', () => {
  const { dyes, answer, tell, dyed } = start();
  dyes.start({ pot: 12 });
  dyes.useItem(1);
  answer();
  dyes.deal.run!();
  tell({ items: [{ ...CLOAK, dyes: ['madder'], dyeColours: [MADDER] }], gone: [12] });
  dyed(1);
  assert.deepEqual([dyes.pot, dyes.deal.note], [undefined, 'Choose a dye.']);
  tell({ gone: [11] });
  assert.equal(dyes.deal.note, 'You have no more dye.');
});

test('the figure wears the thing in its new colour, without what covers it', () => {
  const { dyes, answer, look } = start();
  dyes.start({ item: 2 });
  assert.equal(dyes.now, undefined);
  answer();
  const parts = (model = dyes.now) => model!.gear.parts.map(({ slot, name, colours }) => [slot, name, ...colours]);
  assert.deepEqual(parts(), [['body', 'shirt', 0x01f0f0f0, 0x01101010], ['body', 'belt', 0x01101010, 0x01c0c0c0, 0], ['feet', 'boots']]);
  assert.deepEqual([dyes.now!.body, dyes.now!.name, dyes.then], ['woman', 'Ada', undefined]);
  dyes.usePot(11);
  dyes.useArea(2);
  assert.deepEqual(parts(dyes.then).slice(0, 2), [['body', 'shirt', 0x01f0f0f0, WOAD], ['body', 'belt', WOAD, 0x01c0c0c0, 0]], 'the same number everywhere');
  assert.equal(dyes.then, dyes.then, 'the same object while nothing changes');
  assert.deepEqual([1, 2].map((area) => parts(dyes.lit(area))[0]!.slice(2)), [[0x01181818, 0x01101010], [0x01f0f0f0, 0x01ffffff]], 'what is bright turns dark, and all else bright');
  assert.equal(dyes.lit(1), dyes.lit(1));
  dyes.useItem(1);
  assert.deepEqual(parts(), [['cloak', 'cloak', 0x01808080], ['body', 'rags'], ['feet', 'boots']]);
  look.value = { ...look.value, gear: undefined };
  assert.deepEqual(parts(), [['cloak', 'cloak', 0x01808080]]);
});

test('whoever has no such pictures can dye all the same', () => {
  const { dyes, answer } = start(undefined, 'dwarf_male');
  dyes.start({ pot: 11 });
  dyes.useItem(1);
  answer();
  assert.deepEqual([dyes.now, dyes.then, dyes.lit(1), dyes.deal.run !== undefined], [undefined, undefined, undefined, true]);
});

test('dyes show in words and as spots', () => {
  const { own } = start([{ ...COATS, dyes: ['woad', '', 'dark_madder', 'woad'], dyeColours: [WOAD, 0, MADDER, WOAD] }, { ...CLOAK, dyes: ['lost'] }, ...POTS]);
  const thing = (id: number) => own.get(id)!.thing;
  assert.ok(thing(2).facts.includes('dyed woad and dark madder'));
  assert.deepEqual([thing(2).spots, thing(1).spots, thing(11).spots], [['#203060', '#a03020'], undefined, undefined]);
  assert.ok(thing(1).facts.includes('dyed lost'), 'a dye without a colour has its name');
  assert.ok(thing(11).facts.includes('the dye woad, for cloth, leather and wood'));
});
