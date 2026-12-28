import assert from 'node:assert/strict';
import { test } from 'node:test';
import { doneOf, mix, newCourse, numberOf, poseAt, restAt, wayTo, type Posture } from '../src/world/poses.ts';
import { BUILDS, YOUNG } from './fake-figures.ts';

const MAN: Readonly<Record<string, number>> = { sit_1: 8, sit_1_3: 3, sit_2: 8, turn_1_3: 4, turn_3_2: 6, rest_1: 4, rest_2: 4, rest_3: 4, sit: 8, rest: 4 };
const WOMAN: Readonly<Record<string, number>> = { sit_2: 8, turn_2_4: 4, turn_2_5: 4, turn_4_6: 4, rest_2: 4, rest_4: 4, rest_5: 4, rest_6: 4, sit: 8, rest: 4 };
const FILES = { man: MAN, woman: WOMAN };
type Build = 'man' | 'woman';
const sits = (build: Build) => BUILDS.get(build)!.sits;
const have = (build: Build) => (action: string): number | undefined => FILES[build][action];
const BEGAN = 120_000;
const posture = (name: string, after: number): Posture => ({ name, began: BEGAN, seated: BEGAN + 30, tick: BEGAN + 30 + after });
/** The first poses of somebody, with the seconds after which each came. */
function course(build: Build, name: string): string {
  const poses: string[] = [];
  let last: number | undefined;
  for (let tick = 0; tick < 20 * 110; tick += 1) {
    const { is } = poseAt(sits(build), posture(name, tick), have(build));
    if (is !== last) poses.push(`${is} at ${(tick / 20).toFixed(2)}`);
    last = is;
  }
  return poses.join(', ');
}

test('the poses are those that other clients of this world work out', () => {
  assert.deepEqual([mix(1), numberOf('Anna'), numberOf('Zoë'), numberOf(''), numberOf('a')], [1364076727, 1282643867, 3265445340, 2166136261, 0xe40c292c]);
  assert.equal(course('man', 'Anna'), '2 at 0.00, 3 at 34.55, 1 at 70.90, 3 at 107.40');
  assert.equal(course('woman', 'Anna'), '2 at 0.00, 5 at 34.55, 2 at 70.90, 4 at 107.40');
  assert.equal(course('man', 'Zoë'), '1 at 0.00, 3 at 30.55, 2 at 52.25, 3 at 86.40');
  assert.equal(course('woman', 'Zoë'), '4 at 0.00, 2 at 30.55, 5 at 52.25, 2 at 86.40');
  assert.equal(course('man', ''), '2 at 0.00, 3 at 24.25, 1 at 46.55, 3 at 75.40');
});

test('going on from the last call gives the same as counting from the beginning', () => {
  for (const build of ['man', 'woman'] as const) {
    const course = newCourse();
    // A long rest, a look back, another person and another rest.
    for (const [name, ticks] of [['Anna', 90_000], ['Anna', 3000], ['Bo', 9000], ['Bo', 400]] as const) for (let tick = ticks - 3000; tick < ticks; tick += 11) {
      const one = { ...posture(name, tick), began: BEGAN - (ticks === 400 ? 7 : 0) };
      assert.deepEqual(poseAt(sits(build), one, have(build), course), poseAt(sits(build), one, have(build)));
    }
    assert.ok(course.change < 30);
  }
});

test('there is a picture for every moment, and each change begins and ends with those of a pose', () => {
  for (const build of ['man', 'woman'] as const) for (const name of ['Anna', 'Zoë', 'Bo', 'Cy', 'Di', '']) {
    let turned = 0;
    for (let tick = 0; tick < 20 * 300; tick += 1) {
      const [action, at] = restAt(sits(build), posture(name, tick), have(build));
      assert.ok(at >= 0 && at < have(build)(action)!, `${action} ${at}`);
      if (action.startsWith('turn')) turned += 1;
    }
    assert.ok(turned >= 24 * 5, `${build} ${name} changed for ${turned} ticks`);
    for (const pose of build === 'man' ? [1, 2, 3] : [2, 4, 5, 6]) for (const [action, at] of wayTo(sits(build), pose, have(build))!) assert.ok(at < have(build)(action)!);
  }
  assert.deepEqual(wayTo(sits('woman'), 6, have('woman'))!.map(([action, at]) => `${action} ${at}`).slice(5), ['sit_2 5', 'sit_2 6', 'turn_2_4 1', 'turn_2_4 2', 'turn_4_6 0', 'turn_4_6 1', 'turn_4_6 2', 'turn_4_6 3']);
});

test('older files show one pose, or none', () => {
  const [one, none] = [(action: string) => ({ sit: 8, rest: 4 })[action], () => undefined];
  assert.equal(wayTo(sits('man'), 3, one)!.at(-1)!.join(), 'sit,7');
  for (let tick = 0; tick < 2000; tick += 7) assert.equal(restAt(sits('man'), posture('Anna', tick), one)[0], 'rest');
  assert.equal(wayTo(sits('man'), 3, none), undefined);
});

test('the way down goes with the time that the server gives it', () => {
  assert.deepEqual([-40, -30, -15, 0, 500].map((after) => doneOf(posture('Anna', after), 8)), [0, 0, 4, 8, 8]);
  assert.equal(doneOf({ name: '', began: 5, seated: 5, tick: 5 }, 8), 8);
});

test('a change takes as long as it has pictures', () => {
  const lasts = (build: Build, change: string, have: (action: string) => number | undefined) => {
    for (let tick = 0, began = 0; tick < 20 * 600; tick += 1) {
      const { is, from, turning } = poseAt(sits(build), posture('Anna', tick), have);
      if (`${from} to ${is}` !== change) continue;
      if (turning === 0) began = tick;
      if (turning === undefined) return began === 0 ? 0 : tick - began;
    }
    return undefined;
  };
  assert.deepEqual([lasts('man', '2 to 3', have('man')), lasts('man', '3 to 1', have('man')), lasts('woman', '2 to 5', have('woman'))], [36, 24, 24]);
  assert.equal(lasts('man', '2 to 3', () => undefined), 0, 'without pictures it is over at once');
});

test('whoever knows one way to sit stays in it', () => {
  const only = YOUNG.builds.get('child')!.sits!;
  const has = (action: string) => ({ sit_2: 8, rest_2: 4 })[action];
  for (const after of [0, 1000, 100_000]) assert.deepEqual([poseAt(only, posture('Roy', after), has).is, restAt(only, posture('Roy', after), has)[0]], [2, 'rest_2']);
});
