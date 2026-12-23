import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Firing, type Cooldown } from '../src/play/firing.ts';
import { Stat } from '../src/play/stats.ts';

/** A clock that is turned by hand. */
function range() {
  const state = { now: 10_000, cooldown: undefined as Cooldown | undefined, fighting: false, target: 7 as number | undefined };
  const stats = new Map<number, number>([[Stat.WEAPON_SPEED, 1.5], [Stat.RANGED_SPEED, 1]]);
  const [fired, timers]: [[number, number][], Set<{ at: number; run: () => void }>] = [[], new Set()];
  const firing = new Firing({
    fire: (id) => fired.push([id, state.now - 10_000]),
    cooldown: () => state.cooldown, stats: () => stats, fighting: () => state.fighting, target: () => state.target, delay: () => 40, now: () => state.now,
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
  const start = (seconds: number, paid = false) => {
    state.cooldown = { since: state.now, seconds };
    firing.started(seconds, paid);
  };
  return { state, firing, pass, start, take: () => fired.splice(0) };
}

test('a press goes at once, or when the time is over', () => {
  const { firing, pass, start, take } = range();
  firing.press(5);
  assert.deepEqual([take(), firing.waiting.value], [[[5, 0]], undefined]);
  start(1);
  pass(300);
  firing.press(5);
  assert.deepEqual([take(), firing.waiting.value], [[], 5]);
  pass(700);
  assert.deepEqual(take(), [[5, 1000]]);
  start(1, true);
  assert.equal(firing.waiting.value, undefined);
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
  firing.press(0);
  firing.aimed();
  assert.equal(firing.waiting.value, 0);
  state.target = 8;
  firing.aimed();
  assert.equal(firing.waiting.value, undefined);
  pass(5000);
  assert.deepEqual(take(), []);
});

test('in a fight the press comes before the next swing, and again if the swing was first', () => {
  const { state, firing, pass, start, take } = range();
  state.fighting = true;
  start(1.5);
  firing.press(5);
  pass(1450);
  assert.deepEqual(take(), [[5, 1400]]);
  pass(40);
  start(1.5);
  assert.equal(firing.waiting.value, 5, 'that was the swing');
  pass(1450);
  assert.deepEqual(take(), [[5, 2890]]);
  start(1.125, true);
  assert.equal(firing.waiting.value, undefined);
  assert.equal(firing.early(), true, 'a spare try was too early, which is no news');
  pass(1000);
  assert.equal(firing.early(), false);
});

test('a press is forgotten when nothing answers, or after too many swings', () => {
  const { state, firing, pass, start, take } = range();
  start(1);
  firing.press(9, true);
  pass(3000);
  assert.deepEqual([take(), firing.waiting.value], [[[9, 1000]], undefined]);
  state.fighting = true;
  start(1.5);
  firing.press(5);
  for (let swing = 0; swing < 5; swing += 1) { pass(1500); start(1.5); }
  assert.equal(firing.waiting.value, 5);
  pass(1500);
  start(1.5);
  assert.equal(firing.waiting.value, undefined);
});

test('a press that the server found too early waits, but not for ever', () => {
  const { firing, pass, take } = range();
  assert.equal(firing.early(), false, 'nothing was pressed');
  firing.press(5);
  assert.equal(firing.early(), true);
  for (let time = 0; time < 6; time += 1) { pass(125); assert.equal(firing.early(), true); }
  pass(125);
  assert.equal(firing.early(), false);
  assert.equal(firing.waiting.value, undefined);
  assert.equal(take().length, 8);
});
