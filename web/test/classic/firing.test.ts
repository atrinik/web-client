import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pointed } from '../../src/controls.ts';
import { blank } from '../../src/classic/play/items.ts';
import { Firing } from '../../src/classic/play/firing.ts';
import { Aim, Type } from '../../src/play/items.ts';
import type { Cooldown } from '../../src/play/play.ts';
import type { Someone } from '../../src/world/around.ts';

const [BOLT, SWARM, MISSILE, HEAL, STRENGTH, PARTY, TRAPS, BOW] = [1, 2, 3, 4, 5, 6, 7, 8];
const spell = (id: number, aims: number) => ({ ...blank(id, 1), type: Type.SPELL, aims });
const THINGS = new Map([spell(BOLT, Aim.DIRECTION), spell(SWARM, Aim.DIRECTION), spell(MISSILE, Aim.ENEMY), spell(HEAL, 1 | Aim.SELF | Aim.FRIEND), spell(STRENGTH, 1 | Aim.SELF), spell(PARTY, 1 | Aim.DIRECTION),
  { ...blank(TRAPS, 1), type: Type.SKILL }, { ...blank(BOW, 1), type: 14 }].map((item) => [item.id, item]));
const RAT: Someone = { id: 70, friend: false, x: 1, y: 1, level: 0 };
const ANNA: Someone = { id: 80, friend: true, x: 1, y: 2, level: 0 };

function range() {
  const did: unknown[] = [];
  const state = { now: 10_000, cooldown: undefined as Cooldown | undefined, someone: undefined as Someone | undefined, direction: 3, rests: 0, target: undefined as number | undefined };
  const firing = new Firing({
    fire: (id, direction) => did.push([id, direction]), rest: () => { state.rests += 1; }, get: (id) => THINGS.get(id), means: () => state, select: ({ id }) => did.push(id),
    isTarget: ({ id }) => id === state.target, aside: (run) => { did.push('aside'); run(); }, cooldown: () => state.cooldown, now: () => state.now,
  });
  /** What a press does while somebody, or nobody, is under the pointer. */
  const on = (someone: Someone | undefined, id: number, ...at: [Pointed?]) => {
    state.someone = someone;
    firing.press(id, at.length ? at[0] : {});
    return did.splice(0);
  };
  return { state, on };
}

test('shots and bolts go to the enemy under the pointer, or in its direction', () => {
  const { on, state } = range();
  for (const id of [BOLT, SWARM, BOW, 0]) {
    assert.deepEqual(on(RAT, id), [70, [id, 0]]);
    assert.deepEqual(on(undefined, id), ['aside', [id, 3]]);
    assert.deepEqual(on(ANNA, id), ['aside', [id, 3]], 'a friend is not shot at, only that way');
    assert.deepEqual(on(RAT, id, undefined), [[id, 0]], 'a button goes at the target, or ahead');
  }
  state.target = ANNA.id;
  assert.deepEqual([on(ANNA, BOW), on(ANNA, BOLT)], [[[BOW, 0]], ['aside', [BOLT, 3]]], 'a rod may heal the friend who is the target');
  state.direction = 0;
  assert.deepEqual(on(undefined, BOLT), [[BOLT, 0]], 'right beside the character there is no direction');
});

test('what helps goes to a friend under the pointer, and no spell goes to whom it cannot be for', () => {
  const { on } = range();
  assert.deepEqual([on(ANNA, HEAL), on(RAT, HEAL), on(undefined, HEAL)], [[80, [HEAL, 0]], [[HEAL, 0]], [[HEAL, 0]]]);
  assert.deepEqual([on(RAT, MISSILE), on(ANNA, MISSILE), on(undefined, MISSILE)], [[70, [MISSILE, 0]], [[MISSILE, 0]], [[MISSILE, 0]]], 'it needs an enemy, so the target stays');
  assert.deepEqual([on(RAT, STRENGTH), on(ANNA, STRENGTH), on(undefined, STRENGTH)], [[[STRENGTH, 0]], [[STRENGTH, 0]], [[STRENGTH, 0]]]);
  assert.deepEqual([on(undefined, PARTY), on(RAT, PARTY)], [[[PARTY, 0]], [70, [PARTY, 0]]]);
  assert.deepEqual(on(RAT, TRAPS), [[TRAPS, 3]], 'a skill only knows directions');
});

test('a press that comes too early does nothing at all, now or later', () => {
  const { on, state } = range();
  state.cooldown = { since: 10_000, seconds: 1 };
  assert.deepEqual([on(RAT, BOLT), on(undefined, BOW), state.rests], [[], [], 2], 'but the striking ends, so that the next one can come in time');
  state.now = 10_699;
  assert.deepEqual(on(RAT, BOLT), []);
  // On the way to the server the rest of the time goes by.
  state.now = 10_700;
  assert.deepEqual(on(RAT, BOLT), [70, [BOLT, 0]]);
});
