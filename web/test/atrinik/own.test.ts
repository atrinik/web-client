import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signal } from '@preact/signals';
import { decodeServer, Effect_Kind, encodeServer, type Own as Told } from '@atrinik/play-protocol';
import { Own } from '../../src/atrinik/own.ts';
import { partOf } from '../../src/play/condition.ts';

type Message = NonNullable<Parameters<typeof encodeServer>[0]['message']>;
type Init = Extract<Message, { case: 'own' }>['value'];
const progress = (level: number, experience: bigint, levelFrom: bigint, nextLevel: bigint) => ({ level, experience, levelFrom, nextLevel });
const FIRST: Init = {
  isStart: true, vitals: { health: 30, maxHealth: 32, mana: 10, maxMana: 10 }, progress: progress(1, 100n, 0n, 400n),
  skills: [{ id: 1, name: 'unarmed combat', progress: progress(1, 100n, 0n, 400n) }, { id: 2, name: 'swords', progress: progress(3, 900n, 800n, 1000n) }],
  facts: [{ name: 'strength', value: { case: 'number', value: 15_000 } }, { name: 'attack_delay_seconds', value: { case: 'number', value: 1250 } }, { name: 'protection.fire', value: { case: 'number', value: 5000 } }, { name: 'attack.impact', value: { case: 'number', value: 100_000 } }],
};
const WEAK = { id: 1, kind: Effect_Kind.WEAKNESS, name: 'weakness', description: 'You have died.', seconds: 300, isHarmful: true };

function start() {
  const [notes, large]: [string[], string[]] = [[], []];
  const around = { now: 1000 };
  const own = new Own({ now: () => around.now, face: (image) => image.length, note: (text) => notes.push(text), announce: (text) => large.push(text) });
  const tell = (value: Init) => own.receive(decodeServer(encodeServer({ message: { case: 'own', value } })).message.value as Told);
  return { own, tell, notes, large, around };
}

test('an effect gets its picture even if the pictures come later', () => {
  const pictures = signal<number | undefined>(undefined);
  const own = new Own({ now: () => 0, face: () => pictures.value, note: () => {}, announce: () => {} });
  own.receive(decodeServer(encodeServer({ message: { case: 'own', value: { isStart: true, effects: [{ ...WEAK, image: 'weak.1' }] } } })).message.value as Told);
  assert.equal(own.now.value[0]!.face, undefined);
  pictures.value = 5;
  assert.equal(own.now.value[0]!.face, 5);
});

test('the first word tells everything, and later ones only what has changed', () => {
  const { own, tell, notes } = start();
  assert.deepEqual([own.level, own.health, partOf(own.growth)], [0, { now: 0, most: 0 }, 'Highest level']);
  tell(FIRST);
  assert.deepEqual([own.level, own.health, own.mana, partOf(own.growth), notes], [1, { now: 30, most: 32 }, { now: 10, most: 10 }, '25 %', []]);
  tell({ vitals: { health: 12, maxHealth: 32, mana: 10, maxMana: 10 } });
  assert.deepEqual([own.level, own.health.now], [1, 12]);
  tell({ facts: [{ name: 'strength', value: { case: 'number', value: 16_000 } }] });
  const sections = Object.fromEntries(own.sections().map(({ title, rows }) => [title, rows.map(({ name, value }) => `${name} ${value}`)]));
  assert.deepEqual(sections['']!.slice(0, 2), ['Strength 16', 'Dexterity 0']);
  assert.ok(sections['Fighting']!.includes('Time per strike 1.25 s'));
  assert.deepEqual([sections['Protections'], sections['What your strikes are']], [['Fire 5 %'], ['Impact 100 %']]);
  assert.deepEqual(sections['Skills'], ['Swords level 3', 'Unarmed combat level 1'], 'the best first');
});

test('experience and new levels are told, but not again after a new connection', () => {
  const { own, tell, notes, large } = start();
  tell(FIRST);
  tell({ progress: progress(1, 130n, 0n, 400n), skills: [{ id: 1, name: 'unarmed combat', progress: progress(1, 130n, 0n, 400n) }] });
  assert.deepEqual([notes, large], [['You learn from this: 30 experience.'], []]);
  tell({ progress: progress(2, 1400n, 400n, 1600n), skills: [{ id: 1, name: 'unarmed combat', progress: progress(2, 1400n, 400n, 1600n) }] });
  assert.deepEqual(notes.slice(1), ['You learn from this: 1,270 experience.', 'You have reached level 2.', 'Your skill unarmed combat is level 2 now.']);
  assert.deepEqual([large, own.level], [['Level 2'], 2]);
  tell({ ...FIRST, progress: progress(5, 9000n, 8000n, 0n) });
  assert.deepEqual([notes.length, large.length, partOf(own.growth)], [4, 1, 'Highest level']);
});

test('effects count down by the clock of the page, and end when the server says so', () => {
  const { own, tell, around } = start();
  tell({ ...FIRST, effects: [WEAK] });
  assert.deepEqual(own.now.value, [{ key: '1', face: undefined, name: 'Weakness', text: 'You have died.', ends: 301_000, isHarmful: true }]);
  around.now = 5000;
  tell({ effects: [{ id: 2, kind: Effect_Kind.POISON, name: 'poison', image: 'drop', seconds: 0 }, { ...WEAK, seconds: 60 }] });
  assert.deepEqual(own.now.value.map(({ key, face, ends, isHarmful }) => [key, face, ends, isHarmful]), [['1', undefined, 65_000, true], ['2', 4, undefined, true]], 'each keeps its place');
  tell({ effectsGone: [1, 99] });
  assert.deepEqual(own.now.value.map(({ key }) => key), ['2']);
  tell(FIRST);
  assert.deepEqual(own.now.value, []);
});
