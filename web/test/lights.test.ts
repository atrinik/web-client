import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { World } from '@seraphinastudios/tilewright-render';
import { FakeWorld } from './fake-world.ts';
import { SHINES, SpellLights, type Glow } from '../src/world/magic/lights.ts';

const at = (x: number, more: Partial<Glow> = {}): Glow => ({ look: 'ground-fire', level: 0, x, y: 0, ...more });

function start() {
  const world = new FakeWorld();
  const lights = new SpellLights(world as unknown as World);
  let sent = 0;
  const setLight = (world as any).setLight.bind(world);
  (world as any).setLight = (...all: unknown[]) => { sent += 1; return setLight(...all); };
  const shown = () => [...(world.set['setLight'] ?? new Map()).values()].filter(Boolean);
  const frame = (now: number, ...glows: Glow[]) => { sent = 0; lights.frame(now, glows, 1, [0, 0]); return shown(); };
  return { lights, shown, frame, sent: () => sent };
}
const red = (light: any) => light.color[0];

test('a fire gives light where it burns, comes and goes softly, and costs nothing while nothing changes', () => {
  const { frame, sent } = start();
  const fire = at(4, { key: 'a' });
  const [low] = frame(0, fire);
  const [full] = frame(400, fire);
  assert.ok(red(low) < red(full) && red(full) === SHINES['ground-fire']!.color[0]);
  assert.deepEqual(full.position, [4.5, 0.5]);
  frame(500, fire);
  assert.equal(sent(), 0);
  const [less] = frame(700);
  assert.ok(red(frame(800)[0]) < red(less));
  assert.deepEqual(frame(1200), []);
});

test('what burns side by side gives one light, and a hit fades by itself', () => {
  const { frame } = start();
  assert.equal(frame(0, at(0, { key: 'a' }), at(1, { key: 'b' }), at(2, { key: 'c' }), at(3, { key: 'd' })).length, 2);
  const other = start();
  const [hit] = other.frame(0, at(0, { look: 'fire-hit' }));
  assert.ok(red(other.frame(200)[0]) < red(hit));
  assert.deepEqual(other.frame(500), []);
  assert.deepEqual(other.frame(600, at(0, { look: 'asleep', key: 'z' })), [], 'a mark over the head gives none');
});

test('a second hit on the same place is as bright as the first', () => {
  const { frame } = start();
  const blast = at(0, { look: 'blast' });
  const [first] = frame(0, blast);
  assert.ok(red(frame(700)[0]) < red(first) / 2);
  assert.equal(red(frame(720, blast)[0]), red(first));
});

test('the light of a bolt goes along in steps', () => {
  const { frame, sent } = start();
  const bolt = (x: number) => at(x, { look: 'fire-bolt', key: 'bolt' });
  frame(0, bolt(0));
  frame(500, bolt(0));
  assert.deepEqual(frame(510, bolt(0.1))[0].position, [0.5, 0.5]);
  assert.equal(sent(), 0);
  assert.deepEqual(frame(520, bolt(0.6))[0].position, [1, 0.5]);
  assert.equal(frame(540, { ...bolt(0.6), level: 1 })[0].level, 1, 'also to another level');
});

test('there are never more than eight, and two that move; the nearest come first', () => {
  const { frame } = start();
  assert.equal(frame(0, ...[30, 20, 10, 5].map((x) => at(x, { look: 'fire-bolt', key: `bolt ${x}` }))).length, 2);
  const lit = start().frame(0, ...Array.from({ length: 20 }, (_, i) => at((20 - i) * 3, { key: `${i}` })));
  assert.equal(lit.length, 8);
  assert.equal(Math.max(...lit.map(({ position }: any) => position[0])), 24.5);
});

test('what is much nearer takes the place of the farthest', () => {
  const { lights, shown } = start();
  const fires = Array.from({ length: 12 }, (_, i) => at(i * 3, { key: `${i}` }));
  const places = () => shown().map(({ position }) => position[0]).sort((a, b) => a - b);
  lights.frame(0, fires, 1, [0, 0]);
  assert.equal(Math.max(...places()), 21.5);
  lights.frame(16, [...fires, at(33, { look: 'blast' })], 1, [33, 0]);
  assert.equal(places().filter((x) => x === 33.5).length, 2, 'the fire and the blast beside the player');
  assert.equal(places().length, 8);
});

test('lights go at once with their level', () => {
  const { lights, frame, shown } = start();
  frame(0, at(0, { key: 'a' }), at(9, { key: 'b', level: 1 }));
  lights.drop((level) => level === 1);
  assert.deepEqual(shown().map(({ level }: any) => level), [0]);
  lights.clear();
  assert.deepEqual([shown(), lights.count], [[], 0]);
});
