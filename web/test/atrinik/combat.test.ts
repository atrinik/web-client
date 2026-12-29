import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Refused_Reason as Reason, Thing_Danger as Danger } from '@atrinik/play-protocol';
import { Walker } from '@seraphinastudios/tilewright-pack/walk';
import { Combat } from '../../src/atrinik/combat.ts';
import type { Being } from '../../src/atrinik/others.ts';
import { Steering } from '../../src/atrinik/steering.ts';
import { UNITS_PER_TILE as TILE, type Spot } from '../../src/atrinik/walk.ts';
import { LayerKind } from '../../src/world/map.ts';

const RULE = { radius: 0.3, speed: 0.34, maxClimb: 12 };
const at = (x: number, y: number, level = 0): Spot => ({ level, x: x * TILE, y: y * TILE });
const rat = (id: number, x: number, y: number, more: Partial<Being> = {}): Being => ({ id, name: 'rat', at: at(x, y), isCreature: true, canBeAttacked: true, canTalk: false, danger: Danger.GREEN, health: 100, ...more });

/** A player among others, with a wall along x = 8. Whoever is clicked is the one on that tile. */
function start(...beings: Being[]) {
  const people = new Map(beings.map((one) => [one.id, one]));
  const [asked, notes]: [[number, boolean][], string[]] = [[], []];
  const around = { now: 0, spot: at(2.5, 5.5), isStuck: false };
  const walker = new Walker(RULE);
  const ground = (x: number) => ({ height: 0, solid: x === 8, radius: 0 });
  const combat: Combat = new Combat({
    now: () => around.now, ask: (thing, attack) => asked.push([thing, attack]), get spot() { return around.spot; }, ground, own: 1,
    get: (id) => people.get(id), all: () => people.values(), follow: (goal) => steering.follow(goal), note: (text) => notes.push(text),
  });
  const steering: Steering = new Steering({
    get spot() { return around.spot; }, settled: true, walkable: { walker, ground, groundNow: ground, speed: RULE.speed, climb: RULE.maxClimb, takesAlong: () => false, exits: 0 },
    goal: ({ id }) => combat.goal(id), meant: () => undefined, someone: ({ who }) => who, choose: (who) => combat.choose(who), changed: () => {}, use: () => {}, isLocked: () => false, stopped: () => {},
  });
  const put = (being: Being) => {
    people.set(being.id, being);
    combat.saw();
  };
  const walk = (most = 200) => {
    for (let left = most; left > 0; left -= 1) {
      const direction = steering.want(around.spot);
      if (!direction) break;
      if (!around.isStuck) around.spot = { level: 0, ...walker.step(ground, around.spot, ...direction) };
    }
    return around.spot;
  };
  const far = (id: number) => Math.hypot(people.get(id)!.at.x - around.spot.x, people.get(id)!.at.y - around.spot.y) / TILE;
  const click = (id: number) => steering.click({ placed: { id, level: 0, x: 0, y: 0, object: { layer: LayerKind.LIVING, flags: 0, face: 1 } } });
  /** The server does what was asked last. */
  const agree = () => {
    const [thing, attacks] = asked.at(-1)!;
    combat.targeted({ thing, attacks });
    combat.answered(asked.length);
  };
  return { combat, steering, people, asked, notes, around, put, walk, far, click, agree };
}

test('only what the server says is the target, with its look and health', () => {
  const { combat, put, asked } = start(rat(5, 4, 5, { danger: Danger.RED, health: 45 }), { ...rat(6, 5, 5), isCreature: false, canBeAttacked: false, name: 'Mira', health: 0 });
  combat.next(false);
  assert.deepEqual([asked, combat.target.value], [[[5, false]], undefined]);
  combat.targeted({ thing: 5, attacks: false });
  assert.deepEqual([combat.target.value, combat.health, combat.fighting.value], [{ id: 5, kind: 'enemy', color: 'ff6b5e', name: 'rat', about: 'dangerous for you', canTalk: false }, 45, false]);
  const before = combat.target.value;
  put(rat(5, 4, 5, { danger: Danger.RED, health: 40 }));
  assert.deepEqual([combat.health, combat.target.value === before], [40, true]);
  combat.targeted({ thing: 6, attacks: false });
  assert.deepEqual([combat.target.value!.kind, combat.target.value!.about, combat.health], ['friend', 'another player', 100]);
  combat.targeted({ thing: 0, attacks: true });
  assert.deepEqual([combat.target.value, combat.fighting.value, combat.foe], [undefined, true, undefined]);
});

test('a click on a creature attacks it, walks there and stays close while it walks', () => {
  const { combat, click, agree, walk, far, put, asked, steering } = start(rat(5, 6.5, 5.5));
  click(5);
  assert.deepEqual([asked, combat.chasing, steering.active], [[[5, true]], true, true]);
  agree();
  walk();
  assert.ok(far(5) <= 1.2 && far(5) > 0.8, `${far(5)} tiles away`);
  const stood = walk();
  put(rat(5, 6.5, 5.7));
  assert.deepEqual(walk(), stood, 'a small step of it moves nobody');
  put(rat(5, 6.5, 1.5));
  walk(8);
  put(rat(5, 4.5, 1.5));
  walk();
  assert.ok(far(5) <= 1.2);
  assert.equal(combat.chasing, true);
  assert.equal(asked.length, 1);
});

test('a key ends walking after it, but not the fight', () => {
  const { combat, click, agree, steering, around, asked } = start(rat(5, 6.5, 5.5));
  click(5);
  agree();
  steering.push(1, 0);
  steering.push(0, 0);
  assert.deepEqual([combat.chasing, steering.want(around.spot), combat.foe, asked.length], [false, undefined, 5, 1]);
  combat.attackTarget();
  assert.deepEqual([combat.chasing, steering.active, asked.length], [true, true, 1], 'and it can be taken up again');
  combat.fight(false);
  assert.deepEqual([combat.chasing, steering.active, asked.at(-1)], [false, false, [5, false]]);
});

test('walking after somebody ends when they are gone, and when no way leads there', () => {
  const { combat, click, agree, people, walk, steering, notes } = start(rat(5, 6.5, 5.5), rat(6, 11.5, 5.5));
  click(5);
  agree();
  walk(3);
  people.delete(5);
  combat.targeted({ thing: 0, attacks: true });
  walk();
  assert.deepEqual([combat.chasing, steering.active, notes], [false, false, []]);
  click(6);
  agree();
  for (let i = 0; i < 5; i += 1) walk();
  assert.deepEqual([combat.chasing, steering.active, notes], [false, false, ['You cannot get to the rat from here.']]);
});

test('whoever is stuck on the way gives up', () => {
  const { around, click, agree, walk, combat, notes } = start(rat(5, 6.5, 5.5));
  click(5);
  agree();
  around.isStuck = true;
  for (let i = 0; i < 5; i += 1) walk();
  assert.deepEqual([combat.chasing, notes], [false, ['You cannot get to the rat from here.']]);
});

test('one request waits at a time, and then only the last wish counts', () => {
  const { combat, asked, agree } = start(rat(5, 3, 5), rat(6, 4, 5), rat(7, 5, 5));
  for (let i = 0; i < 3; i += 1) combat.next(false);
  assert.deepEqual(asked, [[5, false]]);
  agree();
  assert.deepEqual(asked, [[5, false], [7, false]]);
  assert.equal(combat.answered(99), false);
});

test('a refused target is told, and nobody walks there', () => {
  const { combat, click, asked, notes, steering } = start(rat(5, 6.5, 5.5));
  click(5);
  assert.equal(combat.denied(asked.length, Reason.WRONG_TARGET), true);
  assert.deepEqual([notes, combat.chasing], [['You cannot attack them.'], false]);
  assert.equal(steering.want(at(2.5, 5.5)), undefined);
  combat.fight(true);
  combat.denied(asked.length, Reason.GONE);
  assert.equal(notes.length, 1, 'whoever is gone shows that');
});

test('the key for the next enemy begins with the nearest, on this level only, and an attack goes on', () => {
  const { combat, asked, agree, around } = start(rat(5, 5, 5), rat(6, 3, 5), rat(7, 2, 5, { at: at(2, 5, -1) }), rat(8, 3, 5, { canBeAttacked: false }), rat(9, 4, 4, { isCreature: false, canBeAttacked: false }));
  combat.next(false);
  agree();
  combat.next(false);
  agree();
  combat.next(false);
  agree();
  assert.deepEqual(asked.map(([thing]) => thing), [6, 5, 6]);
  combat.fight(true);
  agree();
  around.now = 10_000;
  combat.next(false);
  agree();
  assert.deepEqual(asked.at(-1), [5, true]);
  combat.next(true);
  assert.deepEqual(asked.at(-1), [9, false], 'nobody attacks a friend');
});

test('another place ends the fight without a word of the server', () => {
  const { combat, click, agree } = start(rat(5, 6.5, 5.5));
  click(5);
  agree();
  combat.arrived();
  assert.deepEqual([combat.target.value, combat.fighting.value, combat.chasing], [undefined, false, false]);
});

test('sitting down ends the attack at once, also one that waits to be sent', () => {
  const { combat, asked, agree } = start(rat(5, 4, 5), rat(6, 5, 5));
  combat.attack(5);
  agree();
  combat.rest();
  combat.rest();
  assert.equal(combat.chasing, false);
  combat.next(false);
  assert.deepEqual(asked.at(-1), [6, false], 'the server has not said yet that the attack is over');
  combat.fight(true);
  combat.rest();
  agree();
  assert.deepEqual(asked.at(-1), [6, false]);
  agree();
  combat.attack(6);
  assert.deepEqual(asked.at(-1), [6, true]);
});

test('somebody can be chosen without a step or a fight, and a fight goes on against them', () => {
  const { combat, steering, asked, around } = start(rat(7, 6.5, 5.5), rat(8, 2.5, 8.5), rat(9, 2.5, 2.5, { canBeAttacked: false, canTalk: true }));
  steering.choose({ who: 7 });
  assert.deepEqual([asked.splice(0), combat.chasing, steering.want(around.spot)], [[[7, false]], false, undefined]);
  combat.answered(1);
  combat.targeted({ thing: 7, attacks: false });
  steering.choose({ who: 7 });
  steering.choose({});
  assert.deepEqual(asked, [], 'nothing is new');
  combat.attack(7);
  asked.splice(0);
  combat.answered(1);
  combat.targeted({ thing: 7, attacks: true });
  steering.choose({ who: 8 });
  assert.deepEqual([asked.splice(0), combat.chasing], [[[8, true]], false]);
  combat.answered(1);
  combat.targeted({ thing: 8, attacks: true });
  steering.choose({ who: 9 });
  assert.deepEqual(asked, [[9, false]], 'but not against a friend');
});
