import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Refused_Reason as Reason, SpeechPart_Kind as Kind, type Item, type Speech } from '@atrinik/play-protocol';
import type { Being } from '../../src/atrinik/others.ts';
import type { Goal } from '../../src/atrinik/steering.ts';
import { Talks } from '../../src/atrinik/talks.ts';
import { UNITS_PER_TILE as TILE, type Spot } from '../../src/atrinik/walk.ts';

const at = (x: number, y: number, level = 0): Spot => ({ level, x: x * TILE, y: y * TILE });
const person = (id: number, x: number, y: number, more: Partial<Being> = {}): Being => ({ id, name: 'Melanye', at: at(x, y), isCreature: true, canBeAttacked: false, canTalk: true, danger: 0, health: 0, ...more });

function start(...beings: Being[]) {
  const people = new Map(beings.map((one) => [one.id, one]));
  const [asked, notes, goals]: [unknown[][], string[], (Goal | undefined)[]] = [[], [], []];
  const around = { now: 0, spot: at(5.5, 5.5), isBlocked: false };
  const talks = new Talks({
    now: () => around.now, own: 1, get spot() { return around.spot; }, get: (id) => people.get(id), all: () => people.values(), sees: () => !around.isBlocked,
    talk: (thing) => asked.push(['talk', thing]), answer: (speech, answer) => asked.push(['answer', speech, answer]), end: () => asked.push(['end']),
    picture: (id) => ({ face: id, who: { id, name: `${id}`, animation: 'human_male' } }), face: () => 9, follow: (goal) => goals.push(goal), note: (text) => notes.push(text),
  });
  const speech = (number: number, text: string, answers: string[] = [], more: Partial<Speech> = {}) => {
    talks.speech({ number, thing: 5, title: 'Melanye', showsPlayer: false, parts: [{ kind: Kind.UNSPECIFIED, text, color: '' }], answers: answers.map((one, index) => ({ number: index + 1, text: one })), asksForWords: false, ...more } as Speech);
    around.now += 1000;
  };
  const text = () => talks.dialogue.value?.parts.map((part) => part.text).join('');
  const answer = (index: number) => talks.dialogue.value!.answers[index]!.give!();
  const done = () => assert.ok(talks.answered(asked.length));
  const refuse = (reason: Reason) => assert.ok(talks.denied(asked.length, reason));
  const talk = (id = 5) => talks.goal(id)!.meet();
  return { talks, people, asked, notes, goals, around, speech, text, answer, done, refuse, talk };
}

test('a talk goes from text to text, and each answer names the one that it is for', () => {
  const { talk, asked, speech, done, text, answer, talks } = start(person(5, 6.5, 5.5));
  talk();
  assert.deepEqual([asked, talks.waits.value, talks.dialogue.value], [[['talk', 5]], true, undefined]);
  speech(1, 'Hello', ['Hi [b]there[/b]', 'Bye']);
  done();
  const { title, face, answers } = talks.dialogue.value!;
  assert.deepEqual([title, face, answers.map((one) => one.text), talks.waits.value], ['Melanye', 5, ['Hi [b]there[/b]', 'Bye'], false]);
  answer(1);
  assert.deepEqual(asked.at(-1), ['answer', 1, 2]);
  assert.equal(text(), 'Hello', 'it stays until the server says more');
  answer(0);
  assert.equal(asked.length, 2, 'one answer after the other');
  speech(2, 'Well', ['Yes']);
  done();
  answer(0);
  assert.deepEqual(asked.at(-1), ['answer', 2, 1]);
  talks.ended();
  done();
  assert.equal(talks.dialogue.value, undefined);
  talks.ended();
  assert.equal(talks.answered(99), false);
});

test('a second click never answers the next text', () => {
  const { talk, asked, speech, done, answer, around } = start(person(5, 6.5, 5.5));
  talk();
  speech(1, 'Hello', ['Hi']);
  done();
  answer(0);
  speech(2, 'Do you want it?', ['Yes']);
  done();
  around.now -= 900;
  answer(0);
  assert.equal(asked.length, 2);
  around.now += 400;
  answer(0);
  assert.equal(asked.length, 3);
});

test('a refused answer leaves the talk open, and one to a talk that is over closes it', () => {
  const { talk, speech, done, answer, refuse, talks, text, asked } = start(person(5, 6.5, 5.5));
  talk();
  speech(1, 'Hello', ['Buy', 'Bye']);
  done();
  answer(0);
  refuse(Reason.NOT_POSSIBLE);
  assert.deepEqual([text(), talks.waits.value], ['Hello', false]);
  assert.match(talks.refused.value, /not possible/);
  answer(1);
  assert.deepEqual([talks.refused.value, asked.at(-1)], ['', ['answer', 1, 2]]);
  // The server has begun another one meanwhile.
  speech(2, 'Halt!', ['What?']);
  refuse(Reason.GONE);
  assert.equal(text(), 'Halt!');
  answer(0);
  refuse(Reason.GONE);
  assert.equal(talks.dialogue.value, undefined);
});

test('closing the window ends the talk once the server has answered what was asked', () => {
  const { talk, speech, done, answer, talks, asked, text } = start(person(5, 6.5, 5.5));
  talks.close();
  assert.deepEqual(asked, [], 'nothing is open');
  talk();
  speech(1, 'Hello', ['Hi']);
  done();
  answer(0);
  talks.close();
  assert.equal(talks.dialogue.value, undefined);
  speech(2, 'More', ['Yes']);
  assert.equal(talks.dialogue.value, undefined, 'it does not open again');
  done();
  assert.deepEqual(asked.at(-1), ['end']);
  // A guard who spoke before the server heard of the end is silent by it, too.
  speech(3, 'Wait!');
  done();
  assert.equal(talks.dialogue.value, undefined);
  // Whatever comes now is another talk.
  speech(4, 'Halt!');
  assert.equal(text(), 'Halt!');
  answer(0);
  assert.deepEqual([asked.at(-1), talks.dialogue.value], [['end'], undefined], 'without an answer there is still a way out');
});

test('nothing is ended that is over by itself', () => {
  const { talk, speech, done, answer, talks, asked } = start(person(5, 6.5, 5.5));
  talk();
  speech(1, 'Hello', ['Bye']);
  done();
  answer(0);
  talks.close();
  talks.ended();
  done();
  assert.equal(asked.length, 2);
  talk();
  assert.equal(asked.length, 3, 'and the next one can begin');
});

test('somebody who is clicked while the server has not answered is talked to after that', () => {
  const { talk, speech, done, talks, asked, answer } = start(person(5, 6.5, 5.5), person(6, 6.5, 6.5, { name: 'Smith' }));
  talk();
  speech(1, 'Hello', ['Hi']);
  done();
  answer(0);
  talks.close();
  talk(6);
  speech(2, 'More');
  done();
  assert.deepEqual(asked.at(-1), ['end']);
  done();
  assert.deepEqual([asked.at(-1), asked.length], [['talk', 6], 4]);
  talk(5);
  talks.close();
  done();
  assert.equal(asked.length, 4, 'closing takes that back');
  talk(5);
  talks.goal(6)!.meet();
  talks.forget();
  done();
  assert.equal(asked.length, 5, 'and so does a click on something else');
});

test('a double click begins one talk', () => {
  const { talk, speech, done, talks, asked } = start(person(5, 6.5, 5.5));
  talk();
  talk();
  speech(1, 'Hello', ['Hi']);
  done();
  assert.deepEqual([asked, talks.waits.value], [[['talk', 5]], false]);
  // Closed between two clicks, the second one is meant.
  talk();
  talks.close();
  talk();
  speech(2, 'Hello again');
  done();
  done();
  assert.deepEqual(asked.slice(1), [['talk', 5], ['end'], ['talk', 5]]);
});

test('an answer that takes the player away says more there, with their own picture', () => {
  const { talk, speech, done, answer, talks, text } = start(person(5, 6.5, 5.5));
  talk();
  speech(1, 'Shall we?', ['Row me']);
  done();
  answer(0);
  talks.arrived();
  assert.equal(talks.dialogue.value, undefined);
  speech(2, 'Here we are', [], { thing: 1 });
  done();
  assert.deepEqual([text(), talks.dialogue.value!.face], ['Here we are', 1]);
  speech(3, 'I think', [], { showsPlayer: true });
  assert.equal(talks.dialogue.value!.face, 1);
  assert.equal(talks.dialogue.value!.who?.id, 1);
});

test('items and what was learned show in their place, and unknown kinds as text and item', () => {
  const { talks, speech } = start(person(5, 6.5, 5.5));
  const item = { name: 'coin', plural: 'coins', givenName: '', count: 3, copper: 0n } as Item;
  speech(1, '', [], { parts: [
    { kind: Kind.UNSPECIFIED, text: 'Take this.', color: 'green' }, { kind: Kind.RECEIVED, text: '', color: '', item }, { kind: Kind.UNSPECIFIED, text: 'Bye.', color: '' },
    { kind: Kind.LEARNED, text: 'probe', color: '' }, { kind: 77, text: 'New', color: '', item },
  ] as Speech['parts'] });
  assert.deepEqual(talks.dialogue.value!.parts, [
    { text: 'Take this.', color: 'green' }, { text: '', shown: { face: 9, name: '3 coins', note: 'You receive' } }, { text: '\nBye.' },
    { text: '', shown: { face: undefined, name: 'probe', note: 'You have learned' } }, { text: '\nNew', shown: { face: 9, name: '3 coins', note: '' } },
  ]);
});

test('the player goes close to whoever they want to talk to, wherever those go', () => {
  const { talks, people, around, asked } = start(person(5, 12.5, 5.5), person(6, 6.5, 5.5, { canTalk: false }));
  assert.deepEqual([talks.goal(6), talks.goal(7)], [undefined, undefined]);
  around.spot = at(5.5, 5.5, 1);
  assert.equal(talks.goal(5), undefined, 'nobody walks to another level');
  around.spot = at(5.5, 5.5);
  const goal = talks.goal(5)!;
  assert.deepEqual([goal.follows, goal.stays, goal.near(around.spot), goal.tile], [true, undefined, false, { x: 12, y: 5 }]);
  people.set(5, person(5, 7.5, 6.5));
  assert.deepEqual([goal.tile, goal.near(around.spot)], [{ x: 7, y: 6 }, true]);
  around.isBlocked = true;
  assert.equal(goal.near(around.spot), false, 'not through a wall');
  around.isBlocked = false;
  assert.equal(goal.near(at(7.5, 6.5, 1)), false);
  goal.meet();
  goal.meet();
  assert.equal(asked.length, 1);
  assert.equal(goal.isOver!(), false);
  people.delete(5);
  assert.equal(goal.isOver!(), true);
});

test('whoever is out of sight on the way is still wanted, also with another number', () => {
  const { talks, people, around, asked } = start(person(5, 12.5, 5.5));
  const goal = talks.goal(5)!;
  people.delete(5);
  assert.deepEqual([goal.isOver!(), goal.tile, goal.near(at(12.5, 5.5))], [false, { x: 12, y: 5 }, false]);
  // The number belongs to somebody else by now.
  people.set(5, person(5, 12.5, 5.5, { name: 'guard', canTalk: false }));
  people.set(8, person(8, 13.5, 6.5));
  people.set(9, person(9, 13.5, 6.5, { name: 'Smith' }));
  assert.deepEqual([goal.isOver!(), goal.tile], [false, { x: 13, y: 6 }]);
  around.spot = at(12.5, 6.5);
  assert.equal(goal.near(around.spot), true);
  goal.meet();
  assert.deepEqual(asked, [['talk', 8]]);
  people.delete(8);
  assert.equal(goal.isOver!(), true, 'they are gone from there');
});

test('greeting finds the target or whoever is nearest', () => {
  const { talks, goals, notes, people } = start(person(5, 9.5, 5.5), person(6, 7.5, 5.5), person(7, 5.5, 6.5, { canTalk: false }), person(8, 5.5, 6.5, { at: at(5.5, 6.5, 1) }), person(9, 25.5, 5.5));
  talks.greet();
  assert.equal(goals.at(-1)!.tile.x, 7);
  talks.greet(5);
  assert.equal(goals.at(-1)!.tile.x, 9);
  people.delete(5);
  people.delete(6);
  talks.greet(5);
  assert.deepEqual([goals.length, notes], [2, ['There is nobody near to talk to.']]);
});

test('whoever does not talk says so in plain words', () => {
  const { talk, refuse, notes, talks, speech, done, text } = start(person(5, 6.5, 5.5), person(6, 6.5, 6.5, { name: 'Smith' }));
  talk();
  speech(1, 'Hello', ['Hi']);
  done();
  for (const reason of [Reason.NOT_POSSIBLE, Reason.NOTHING_TO_SAY, Reason.OUT_OF_REACH, Reason.GONE]) {
    talk(6);
    refuse(reason);
  }
  assert.ok(notes.length === 4 && new Set(notes).size === 4 && notes.every((note) => note.includes('Smith')));
  assert.match(notes[0]!, /^Smith cannot talk to you now\.$/);
  assert.deepEqual([text(), talks.refused.value], ['Hello', ''], 'the other talk goes on');
});
