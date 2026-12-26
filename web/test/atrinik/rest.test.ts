import assert from 'node:assert/strict';
import { test } from 'node:test';
import { poseOf, Rest } from '../../src/atrinik/rest.ts';

function start() {
  const did: string[] = [];
  const around = { now: 1000 };
  let requests = 0;
  const rest = new Rest({ now: () => around.now, settle: () => did.push('settle'), ask: (down) => { did.push(down ? 'down' : 'up'); return requests += 1; } });
  /** The server answers the last request. */
  const answer = () => rest.answered(requests);
  return { rest, around, answer, take: () => did.splice(0) };
}

test('how far somebody is down follows from the two ticks', () => {
  const sitting = { from: 100, seated: 130 };
  assert.deepEqual([90, 100, 115, 130, 5000].map((tick) => poseOf(sitting, tick)), [0, 0, 0.5, 1, 1]);
  assert.equal(poseOf({ from: 100, seated: 100 }, 100), 1, 'at once, if the server wants it so');
});

test('only what the server says makes the character sit, and the same key ends it', () => {
  const { rest, answer, take } = start();
  rest.toggle();
  assert.deepEqual(take(), ['settle', 'down'], 'what would end it is over before the request');
  assert.equal(rest.answered(99), false);
  assert.equal(answer(), true);
  assert.equal(rest.sits.value, false, 'an answer does not mean that it sits');
  rest.saw(true);
  assert.equal(rest.sits.value, true);
  rest.toggle();
  assert.deepEqual([take(), rest.sits.value], [['up'], true]);
  rest.saw(false);
  assert.equal(rest.sits.value, false);
});

test('whoever changes their mind before it sits stays on their feet', () => {
  const { rest, around, answer, take } = start();
  rest.toggle();
  rest.toggle();
  assert.deepEqual(take(), ['settle', 'down'], 'one request at a time');
  answer();
  assert.deepEqual(take(), ['up']);
  answer();
  rest.toggle();
  assert.deepEqual(take(), ['settle', 'down']);
  answer();
  // It never came to it, for example since the player had walked on.
  around.now += 2000;
  rest.toggle();
  assert.deepEqual(take(), ['settle', 'down'], 'a wish that came to nothing is forgotten');
});

test('walking or fighting ends the wish without a request', () => {
  const { rest, answer, take } = start();
  rest.toggle();
  rest.toggle();
  rest.toggle();
  rest.ends();
  take();
  answer();
  assert.deepEqual(take(), [], 'nothing sits down after that');
  rest.toggle();
  assert.deepEqual(take(), ['settle', 'down'], 'and the next press sits down');
});

test('a refused request leaves everything as it is', () => {
  const { rest, take } = start();
  rest.toggle();
  take();
  assert.deepEqual([rest.denied(2), rest.denied(1)], [false, true]);
  rest.toggle();
  assert.deepEqual(take(), ['settle', 'down']);
});
