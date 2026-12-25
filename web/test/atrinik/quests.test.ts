import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QuestState as State, type Journal } from '@atrinik/play-protocol';
import { Quests } from '../../src/atrinik/quests.ts';

const quest = (id: number, name = `Quest ${id}`, state: State = State.RUNNING) => ({ id, name, state });
const part = (id: number, of: number, more: object = {}) => ({ id, quest: of, inside: 0, name: `Part ${id}`, text: '', state: State.RUNNING, ...more });
const need = (have: number, count = 2) => ({ need: { kind: 1, name: 'herbs', image: 'herb.1', count, have } });

function start() {
  const around = { now: 0 };
  const told: string[] = [];
  const own = new Quests({ now: () => around.now, face: () => 3, tell: (text) => told.push(text) });
  const say = (what: { isStart?: boolean; quests?: object[]; parts?: object[]; questsGone?: number[] }, later = 5000) => {
    around.now += later;
    own.receive({ isStart: false, quests: [], parts: [], questsGone: [], ...what } as unknown as Journal);
  };
  const names = () => own.quests.value.map(({ name, state, parts }) => [name, state, parts.map((one) => one.name)]);
  return { own, told, say, names, around };
}

test('the first journal, in however many messages, is no news', () => {
  const { own, told, say, names } = start();
  say({ isStart: true, quests: [quest(1)], parts: [part(1, 1)] });
  say({ quests: [quest(2, 'Old', State.COMPLETED)], parts: [part(2, 1), part(3, 2)] }, 0);
  assert.deepEqual(names(), [['Quest 1', 'running', ['Part 1', 'Part 2']], ['Old', 'completed', ['Part 3']]]);
  assert.deepEqual([told, own.news.value.size], [[], 0]);
});

test('what is new or different is told in words and marked until the player looks', () => {
  const { own, told, say } = start();
  say({ isStart: true });
  say({ quests: [quest(1, 'Herbs')], parts: [part(1, 1, need(0))] });
  say({ parts: [part(1, 1, need(1))] });
  say({ parts: [part(1, 1, { state: State.COMPLETED }), part(2, 1)] });
  assert.deepEqual([...own.news.value], [1]);
  own.seen();
  assert.equal(own.news.value.size, 0);
  say({ quests: [quest(1, 'Herbs', State.COMPLETED)], parts: [part(2, 1, { state: State.COMPLETED })] });
  assert.deepEqual([...own.news.value], [1]);
  say({ quests: [quest(2, 'Bad')] });
  say({ quests: [quest(2, 'Bad', State.FAILED)] });
  assert.deepEqual(told, [
    'New quest: “Herbs”. Your journal tells you more.', 'Herbs: 1 of 2 herbs.', 'Herbs: “Part 1” is done.', 'Herbs: there is more to do. Your journal tells you what.', 'You have completed the quest “Herbs”.',
    'New quest: “Bad”. Your journal tells you more.', 'The quest “Bad” has failed.',
  ]);
});

test('parts are inside of others once those have begun, and no circle hangs the page', () => {
  const { own, say } = start();
  const shape = () => own.quests.value.map(function tree({ id, parts }): unknown { return [id, parts.map(tree as never)]; });
  say({ isStart: true, quests: [quest(1)], parts: [part(5, 1), part(6, 1, need(1))] });
  assert.deepEqual(shape(), [[1, [[5, []], [6, []]]]]);
  assert.deepEqual(own.quests.value[0]!.parts[1]!.need, { name: 'herbs', face: 3, count: 2, have: 1 });
  say({ parts: [part(7, 1), part(5, 1, { inside: 7 })] });
  assert.deepEqual(shape(), [[1, [[6, []], [7, [[5, []]]]]]]);
  say({ parts: [part(6, 1, { inside: 99 }), part(8, 1, { inside: 8 })] });
  assert.deepEqual(shape(), [[1, [[6, []], [7, [[5, []]]], [8, []]]]]);
  say({ parts: [part(9, 1, { inside: 10 }), part(10, 1, { inside: 9 })] });
  assert.deepEqual((shape()[0] as [number, [number][]])[1].map(([id]) => id), [6, 7, 8, 9, 10], 'all of them show');
});

test('a quest that begins again is another one, and unknown states count as running', () => {
  const { own, told, say, names } = start();
  say({ isStart: true, quests: [quest(1, 'Hunt', State.COMPLETED), quest(2, 'Odd', 9 as State)], parts: [part(1, 1)] });
  say({ questsGone: [1], quests: [quest(3, 'Hunt')], parts: [part(4, 3)] });
  assert.deepEqual(names(), [['Odd', 'running', []], ['Hunt', 'running', ['Part 4']]]);
  assert.deepEqual([told, [...own.news.value]], [['New quest: “Hunt”. Your journal tells you more.'], [3]]);
  say({ isStart: true });
  assert.deepEqual([names(), own.news.value.size], [[], 0]);
});

test('after a cut the journal stays until it comes again, with its marks', () => {
  const [before, after] = [start(), start()];
  before.say({ isStart: true, quests: [quest(1, 'Seen')] });
  before.say({ quests: [quest(2, 'New')] });
  after.own.resume(before.own);
  assert.equal(after.names().length, 2);
  after.say({ isStart: true, quests: [quest(1, 'New'), quest(2, 'Seen')] });
  assert.deepEqual([[...after.own.news.value], after.told], [[1], []]);
});

test('what happened while the line was cut is marked, and the rest is not', () => {
  const [before, between, after] = [start(), start(), start()];
  before.say({ isStart: true, quests: [quest(1, 'Same'), quest(2, 'Done'), quest(3, 'Counted')], parts: [part(1, 1, need(1)), part(2, 3, need(0))] });
  between.own.resume(before.own);
  // Cut once more before the journal came.
  after.own.resume(between.own);
  after.say({ isStart: true, quests: [quest(4, 'Same'), quest(5, 'Done', State.COMPLETED), quest(6, 'Counted'), quest(7, 'Begun')], parts: [part(5, 4, { ...need(1), name: 'Part 1' })] });
  after.say({ parts: [part(6, 6, { ...need(1), name: 'Part 2' })] }, 0);
  assert.deepEqual([...after.own.news.value].sort(), [5, 6, 7]);
});

test('a journal that was cut off in the middle makes no news of the rest', () => {
  const [before, between, after] = [start(), start(), start()];
  before.say({ isStart: true, quests: [quest(1, 'Old'), quest(2, 'Older')] });
  before.say({ quests: [quest(3, 'New')] });
  between.own.resume(before.own);
  between.say({ isStart: true, quests: [quest(4, 'Old')] });
  after.own.resume(between.own);
  after.say({ isStart: true, quests: [quest(5, 'Old'), quest(6, 'Older'), quest(7, 'New')] });
  assert.deepEqual([...after.own.news.value], [7], 'only what the player has not looked at');
});
