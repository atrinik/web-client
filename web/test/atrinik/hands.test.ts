import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeServer, encodeServer, ItemGroup, ItemUse, MAXIMUM_ITEM_REQUESTS, Refused_Reason as Reason, Slot, Spell_Aim, type Item, type Own as Told } from '@atrinik/play-protocol';
import { MOST } from '../../src/atrinik/belongings.ts';
import { HAND_REQUESTS, Hands, type Handled } from '../../src/atrinik/hands.ts';
import type { Deed, Thing } from '../../src/play/inventory.ts';

type Message = NonNullable<Parameters<typeof encodeServer>[0]['message']>;
type Init = Exclude<Extract<Message, { case: 'own' }>['value'], { $typeName: string }>;
const BULLET = { id: 1, name: 'magic bullet', description: 'It [b]hurts[/b].', image: 'bullet.1', mana: 5, aim: Spell_Aim.LINE, tiles: 10 };
const HEAL = { id: 2, name: 'minor healing', description: 'It helps.', image: 'heal.12', mana: 7, aim: Spell_Aim.PLAYER, tiles: 3 };
const FIRST: Init = { isStart: true, vitals: { health: 30, maxHealth: 32, mana: 10, maxMana: 10 }, progress: { level: 1, experience: 0n, levelFrom: 0n, nextLevel: 400n }, spells: [BULLET, HEAL] };
const slot = (number: number, item: number, name = `thing ${item}`) => ({ slot: number, name, image: 'x', ...(item > 0 && { what: { case: 'item' as const, value: item } }) });

function start(more: Init = {}) {
  const [asked, refused, done]: [Handled[], string[], string[]] = [[], [], []];
  const around = { now: 1000, enemy: undefined as { id: number; isTold: boolean } | undefined, facing: 64, mana: 10 };
  const carried = new Map<number, { item: Item; thing: Thing }>();
  const hands = new Hands({
    now: () => around.now, ask: (message) => asked.push(message), get enemy() { return around.enemy; }, get facing() { return around.facing; }, get mana() { return around.mana; },
    skills: [{ id: 1, name: 'wizardry', image: '', level: 3, growth: { gained: 1, needed: 2 } }],
    carried: (id) => carried.get(id), worn: (place) => [...carried.values()].map(({ item }) => item).find(({ worn }) => worn === place),
    face: (image) => image.length, refuse: (text) => refused.push(text),
  });
  const tell = (value: Init) => hands.receive(decodeServer(encodeServer({ message: { case: 'own', value } as Message })).message.value as Told);
  const have = (id: number, name: string, deed: Partial<Deed>, worn: Slot = Slot.UNSPECIFIED, count = 1) => {
    const thing = { id, name, called: name, count, face: id, isUsed: worn !== Slot.UNSPECIFIED, isBad: false, deeds: () => [{ label: 'Use', run: () => done.push(name), ...deed }] } as unknown as Thing;
    carried.set(id, { thing, item: { id, name, count, worn, group: ItemGroup.MAGIC, use: ItemUse.OTHER } as unknown as Item });
  };
  tell({ ...FIRST, ...more });
  return { hands, asked, refused, done, around, tell, have, carried, take: () => asked.splice(0) };
}
const cast = (hands: Hands, name: string) => hands.lists('spells')[0]!.crafts.find((one) => one.name === name)!.use();
const spell = (id: number, at: object) => ({ case: 'cast', value: { spell: id, at } });
const shot = (at: object) => ({ case: 'shoot', value: { at } });
const [thing, direction] = [(value: number) => ({ case: 'thing', value }), (value: number) => ({ case: 'direction', value })];

test('shots and spells go to the enemy that was chosen, and else ahead; whom a healing helps is for the server to say', () => {
  const { hands, asked, around } = start();
  hands.shoot();
  hands.answered(1);
  around.enemy = { id: 7, isTold: true };
  cast(hands, 'Magic bullet');
  hands.answered(2);
  cast(hands, 'Minor healing');
  hands.answered(3);
  hands.shoot();
  hands.answered(4);
  around.enemy = { id: 8, isTold: false };
  hands.shoot();
  const nobody = { case: undefined };
  assert.deepEqual(asked, [shot(direction(64)), spell(1, thing(7)), spell(2, nobody), shot(nobody), shot(thing(8))], 'a wand may heal, which is not for an enemy');
});

test('one press is one shot, and a press that comes a little early waits for its turn', () => {
  const { hands, asked, tell, around } = start({ busyTicks: 40 });
  assert.deepEqual(hands.cooldown.value, { since: 1000, seconds: 2 });
  hands.shoot();
  assert.equal(hands.waits, true);
  hands.shoot();
  assert.equal(asked.length, 1, 'the same does not take its own place');
  assert.equal(hands.lists('spells')[0]!.crafts.some(({ waits }) => waits), false);
  tell({ busyTicks: 20 });
  assert.equal(hands.answered(1), true);
  assert.deepEqual([hands.waits, hands.cooldown.value], [false, { since: 1000, seconds: 1 }]);
  around.now = 2000;
  hands.shoot();
  assert.equal(hands.waits, false, 'nothing is left to wait for');
  hands.shoot();
  assert.equal(asked.length, 3);
});

test('what is wanted counts until it is answered, with the newest word of when its turn is', () => {
  const { hands, tell, around } = start();
  const wanted = () => hands.wanted;
  assert.equal(wanted(), undefined);
  hands.shoot();
  const { recovered, ...rest } = wanted()!;
  assert.deepEqual([recovered <= 1000, rest], [true, { since: 1000, shoots: true }]);
  // The arrow before it has just flown.
  around.now = 1050;
  tell({ busyTicks: 40 });
  assert.deepEqual(wanted(), { since: 1000, recovered: 3050, shoots: true });
  cast(hands, 'Minor healing');
  assert.deepEqual(wanted(), { since: 1050, recovered: 3050, shoots: false }, 'it takes the place of the shot');
  hands.denied(1, Reason.INTERRUPTED);
  assert.deepEqual(wanted(), { since: 1050, recovered: 3050, shoots: false });
  hands.answered(2);
  assert.equal(wanted(), undefined);
});

test('late answers belong to their requests, whatever was answered meanwhile', () => {
  const { hands, take, refused, around } = start({ busyTicks: 40 });
  cast(hands, 'Magic bullet');
  around.facing = 128;
  cast(hands, 'Magic bullet');
  assert.deepEqual(take(), [spell(1, direction(64)), spell(1, direction(128))]);
  // No third one goes while two have no answer, and of those only the last counts.
  hands.shoot();
  cast(hands, 'Minor healing');
  assert.deepEqual(take(), []);
  assert.equal(hands.denied(1, Reason.INTERRUPTED), true);
  assert.deepEqual([take(), refused], [[spell(2, { case: undefined })], []]);
  assert.equal(hands.answered(9), false);
  assert.equal(hands.denied(2, Reason.TOO_LITTLE_MANA), true);
  assert.deepEqual(refused, ['You do not have enough mana for magic bullet.']);
});

test('a refusal says what is wrong, without a guess where the server does not tell', () => {
  const { hands, refused } = start();
  const say = (reason: Reason, act: () => void) => {
    act();
    let request = 1;
    while (!hands.denied(request, reason)) request += 1;
    return refused.at(-1);
  };
  assert.equal(say(Reason.NO_AMMUNITION, () => hands.shoot()), 'There is nothing left to shoot with it.');
  assert.match(say(Reason.NOTHING_TO_SHOOT, () => hands.shoot())!, /nothing ready to shoot/);
  assert.equal(say(Reason.OUT_OF_REACH, () => cast(hands, 'Minor healing')), 'They are too far away.');
  assert.equal(say(Reason.NOT_POSSIBLE, () => cast(hands, 'Magic bullet')), 'You cannot cast magic bullet here.');
});

test('a quick slot shows and uses what is in it', () => {
  const { hands, tell, have, take, done, around } = start({ quickSlots: [slot(1, 5), { slot: 2, what: { case: 'spell', value: 2 } }, slot(3, 6), slot(4, 0, 'potion'), slot(32, 8)] });
  have(5, 'bow', { label: 'Put away' }, Slot.RANGED);
  have(6, 'letter', { label: 'Drop', isRash: true });
  const seen = (at: number) => {
    const { what, called, verb, problem, isAction } = hands.in(at) ?? {};
    return [what?.id, called, verb, problem, isAction];
  };
  assert.deepEqual(seen(0), [5, 'bow', 'Shoot', '', true]);
  assert.deepEqual([hands.in(1)?.what, hands.in(1)?.face], [{ kind: 'spell', id: 2 }, 7]);
  assert.deepEqual(seen(2), [6, 'letter', '', 'nothing to use', false]);
  assert.deepEqual(seen(3), [undefined, 'potion', '', 'none left', false]);
  assert.deepEqual([seen(31), hands.in(5)], [[undefined, 'thing 8', '', 'none left', false], undefined], 'the item may still come');
  for (let at = 0; at < 6; at += 1) hands.press(at);
  assert.deepEqual([take(), done], [[shot(direction(64)), spell(2, { case: undefined })], []]);
  have(8, 'potion', { label: 'Drink' });
  hands.press(31);
  assert.deepEqual([seen(31), done], [[8, 'potion', 'Drink', '', false], ['potion']]);
  around.mana = 6;
  assert.equal(hands.in(1)!.problem, 'not enough mana');
  tell({ quickSlots: [{ slot: 1 }], spellsGone: [2] });
  assert.deepEqual([hands.in(0), hands.in(1)], [undefined, undefined]);
  tell(FIRST);
  assert.equal(hands.in(31), undefined, 'a new start forgets them');
});

test('slots are changed one after the other, and what was there changes places with what comes', () => {
  const { hands, take, have, refused } = start({ quickSlots: [slot(1, 5), slot(2, 6)] });
  have(5, 'bow', {});
  have(6, 'wand', {});
  const set = (number: number, what: object = { case: undefined }) => ({ case: 'setQuickSlot', value: { slot: number, what } });
  const item = (value: number) => ({ case: 'item', value });
  hands.put(1, { kind: 'item', id: 5 }, 0);
  assert.deepEqual(take(), [set(2, item(5))]);
  hands.answered(1);
  assert.deepEqual(take(), [set(1, item(6))]);
  hands.put(4, { kind: 'spell', id: 1 });
  hands.empty(4);
  hands.empty(7);
  hands.empty(32);
  assert.deepEqual(take(), []);
  assert.equal(hands.denied(1, Reason.GONE), true);
  assert.deepEqual([take(), refused], [[set(5)], ['That could not be put into the quick slot.']]);
  hands.answered(1);
  assert.deepEqual(take(), [set(8)], 'the last wish for a slot counts, and there is no slot 33');
  hands.put(0, { kind: 'item', id: 5 });
  hands.answered(1);
  assert.deepEqual(take(), [], 'it is there already');
  hands.put(0, { kind: 'item', id: 6 });
  hands.put(0, { kind: 'item', id: 5 });
  hands.answered(1);
  assert.deepEqual(take(), [set(1, item(6)), set(1, item(5))], 'back again, before the server has answered');
  hands.answered(2);
  hands.put(3, { kind: 'item', id: 5 });
  hands.put(0, { kind: 'item', id: 5 });
  hands.answered(1);
  assert.deepEqual(take(), [set(4, item(5)), set(1, item(5))], 'to another slot and back');
});

test('the last press counts, also if it is for what waits already', () => {
  const { hands, take } = start({ busyTicks: 20 });
  hands.shoot();
  cast(hands, 'Magic bullet');
  cast(hands, 'Minor healing');
  cast(hands, 'Magic bullet');
  assert.equal(take().length, 2);
  hands.answered(1);
  assert.deepEqual(take(), [], 'the healing is not wanted any more');
});

test('a quick slot never puts anything away into what is open', () => {
  const { hands, have, done } = start({ quickSlots: [slot(1, 5)] });
  have(5, 'gem', { id: 'put', label: 'Put into chest' });
  assert.deepEqual([hands.in(0)!.verb, hands.in(0)!.problem], ['', 'nothing to use']);
  hands.press(0);
  assert.deepEqual(done, []);
});

test('the window has the spells and skills by name', () => {
  const { hands } = start();
  const [bullet, heal] = hands.lists('spells')[0]!.crafts;
  assert.deepEqual([bullet!.name, bullet!.note, bullet!.about, bullet!.facts, bullet!.text], ['Magic bullet', '5 mana', 'flies straight ahead', ['takes 5 mana', 'flies straight ahead', 'reaches 10 tiles'], 'It hurts.']);
  assert.equal(heal!.about, 'for you or another player');
  assert.deepEqual(hands.lists('skills')[0]!.crafts.map(({ name, note, what }) => [name, note, what]), [['Wizardry', 'level 3', undefined]]);
});

test('all kinds of requests together are never more than the server allows', () => {
  // Things, and shots and slots; a target, sitting down, a talk and two of a trade.
  assert.ok(MOST > 6 && MOST + HAND_REQUESTS + 5 <= MAXIMUM_ITEM_REQUESTS);
});
