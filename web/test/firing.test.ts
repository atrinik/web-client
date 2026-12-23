import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Firing, type Cooldown } from '../src/play/firing.ts';

/** A clock that is turned by hand. */
function range() {
  const state = { now: 10_000, cooldown: undefined as Cooldown | undefined, fighting: false, target: 7 as number | undefined };
  const timers = new Set<{ at: number; run: () => void }>();
  const did: unknown[] = [];
  let held = (): void => {};
  let holds = false;
  const firing = new Firing({
    fire: (id) => did.push([id, state.now - 10_000]),
    hold: (then) => {
      if (!state.fighting) return then();
      [held, holds] = [then, true];
      did.push('hold');
    },
    release: () => { if (holds) did.push('release'); holds = false; },
    cooldown: () => state.cooldown, target: () => state.target, now: () => state.now,
    later: (run, ms) => { const timer = { at: state.now + ms, run }; timers.add(timer); return () => timers.delete(timer); },
  });
  const pass = (ms: number) => {
    const end = state.now + ms;
    for (;;) {
      const [next] = [...timers].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at);
      if (!next) break;
      timers.delete(next);
      state.now = Math.max(state.now, next.at);
      next.run();
    }
    state.now = end;
  };
  const start = (seconds: number) => {
    state.cooldown = { since: state.now, seconds };
    firing.started();
  };
  return { state, firing, pass, start, held: () => held(), take: () => did.splice(0) };
}

test('a press goes at once, or when the time is over', () => {
  const { firing, pass, start, take } = range();
  firing.press(5);
  assert.deepEqual([take(), firing.waiting.value], [[[5, 0]], undefined]);
  start(1);
  pass(500);
  firing.press(5);
  assert.deepEqual([take(), firing.waiting.value], [[], 5]);
  pass(500);
  assert.deepEqual([take(), firing.waiting.value], [[[5, 1000]], undefined]);
  start(1);
  pass(5000);
  assert.deepEqual(take(), []);
});

test('only the last press waits, and it can be taken back', () => {
  const { state, firing, pass, start, take } = range();
  start(2);
  firing.press(5);
  firing.press(6);
  firing.press(6);
  assert.equal(firing.waiting.value, 6, 'a hasty second press changes nothing');
  pass(500);
  firing.press(6);
  assert.equal(firing.waiting.value, undefined);
  firing.press(9);
  firing.aimed();
  assert.equal(firing.waiting.value, 9);
  state.target = 8;
  firing.aimed();
  assert.equal(firing.waiting.value, undefined);
  firing.press(9);
  state.target = undefined;
  pass(5000);
  assert.deepEqual([take(), firing.waiting.value], [[], undefined], 'nor does it go at nobody');
});

test('in a fight the striking stops for one press, and the press goes once', () => {
  const { state, firing, pass, start, held, take } = range();
  state.fighting = true;
  start(1.5);
  firing.press(5);
  pass(1490);
  start(1.5); // One more swing, before the server heard of it.
  held();
  pass(1490);
  assert.deepEqual(take(), ['hold']);
  pass(10);
  assert.deepEqual(take(), [[5, 2990], 'release']);
  for (let swing = 0; swing < 4; swing += 1) { start(1.5); pass(1500); }
  assert.deepEqual(take(), [], 'swings as long as the cooldown bring no second one');
  start(1.5);
  firing.press(5);
  firing.cancel();
  assert.deepEqual(take(), ['hold', 'release']);
  held();
  pass(5000);
  assert.deepEqual(take(), [], 'what was taken back stays so when the hold comes');
});

test('without word that the striking has stopped, the press goes all the same', () => {
  const { state, firing, pass, start, take } = range();
  state.fighting = true;
  start(1);
  firing.press(5);
  pass(1900);
  assert.deepEqual(take(), ['hold']);
  pass(200);
  assert.deepEqual(take(), [[5, 2000], 'release']);
});

test('a press that the server found too early waits, but not for ever', () => {
  const { state, firing, pass, start, take } = range();
  assert.equal(firing.early(), false, 'nothing was pressed');
  firing.press(5);
  start(1);
  assert.equal(firing.early(), true, 'the cooldown of something else came first');
  assert.equal(firing.waiting.value, 5);
  pass(1000);
  assert.deepEqual(take(), [[5, 0], [5, 1000]]);
  for (let time = 0; time < 2; time += 1) { assert.equal(firing.early(), true); pass(200); }
  assert.equal(firing.early(), false);
  take();
  pass(1000);
  firing.press(5);
  firing.press(5);
  assert.deepEqual(take().length, 1, 'a double tap is one press');
  firing.cancel();
  assert.equal(firing.early(), false);
  firing.press(6);
  state.target = 9;
  firing.aimed();
  assert.equal(firing.early(), false, 'it was meant for another');
});
