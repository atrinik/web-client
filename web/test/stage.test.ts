import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Effect, EffectInput, World } from '@seraphinastudios/tilewright-render';
import { FakeWorld } from './fake-world.ts';
import { LOOKS, tinted, type Look } from '../src/world/magic/looks.ts';
import type { At, Lasting, Magic, Moment } from '../src/world/magic/magic.ts';
import { bleeds, spellNamed } from '../src/world/magic/names.ts';
import { Stage, type Ground } from '../src/world/magic/stage.ts';

const ground = (x: number, more: Partial<Ground> = {}): Ground => ({ level: 0, surface: 0, x, y: 0, up: 10, ...more });

function start(refused: readonly string[] = []) {
  const world = new FakeWorld();
  let [lasting, happened]: [Lasting[], Moment[]] = [[], []];
  const magic: Magic = { told() {}, lasting: () => lasting, happened: () => happened.splice(0) };
  const make = (file: EffectInput) => {
    if (refused.some((name) => (LOOKS[name as Look].file as unknown) === file)) throw new Error('refused');
    return { file, lengthMillis: 200, longestLifeMillis: 300 } as unknown as Effect;
  };
  const stage = new Stage(world as unknown as World, make, magic);
  stage.show('all');
  const at: At = { who: '7' };
  let place: Ground | undefined = ground(0);
  const frame = (clock: number) => stage.frame(clock, clock, () => place);
  return {
    world, stage, frame, at,
    lasts: (...looks: Look[]) => { lasting = looks.map((look) => ({ key: look, look, at })); },
    happens: (look: Look) => { happened.push({ look, at }); },
    put: (to: Ground | undefined) => { place = to; },
    shown: () => [...world.effects.values()],
  };
}

test('every effect file is one of the list, and the names of spells lead to them', () => {
  const folder = new URL('../src/world/magic/effects/', import.meta.url);
  const shown = new Set(Object.values(LOOKS).map(({ file }) => JSON.stringify(file)));
  const unused = readdirSync(folder).filter((name) => !shown.has(JSON.stringify(JSON.parse(readFileSync(new URL(name, folder), 'utf8')))));
  assert.deepEqual(unused, ['glow.json'], 'that one is only shown in other colours');
  assert.deepEqual([spellNamed('firebolt')?.look, spellNamed('firebolt.131')?.look, spellNamed('meteor.101')?.look, spellNamed('kobold')], ['fire-bolt', 'fire-bolt', 'fire-rock', undefined]);
  assert.deepEqual(['kobold', 'skeleton', 'slime', ''].map(bleeds), [true, false, false, false]);
});

test('white becomes another colour, and nothing else does', () => {
  const file = { format: 'x', still: 0, emitters: [{ colors: ['#ffffff', '#102030'] }] } as unknown as Parameters<typeof tinted>[0];
  assert.deepEqual(tinted(file, '#4a6eff').emitters, [{ colors: ['#4a6eff', '#102030'] }]);
});

test('what lasts begins once, goes along, and burns out when it is not told any more', () => {
  const { world, frame, lasts, put, shown } = start();
  lasts('asleep');
  put(ground(2, { tall: 30 }));
  frame(100);
  assert.deepEqual(shown().map(({ position, height, startMillis }) => [position, height, startMillis]), [[[2.5, 0.5], 40, 100]], 'over the head');
  put(ground(3, { tall: 30 }));
  frame(116);
  assert.deepEqual(shown().map(({ position, jump }) => [position, jump]), [[[3.5, 0.5], undefined]]);
  put(ground(20, { tall: 30 }));
  frame(132);
  assert.equal(shown()[0]!['jump'], true, 'nothing is drawn along such a way');
  lasts();
  frame(150);
  assert.deepEqual([world.effects.size, shown()[0]!['end']], [1, 150]);
});

test('what is as long as a blade goes along with both its ends', () => {
  const { frame, lasts, put, shown } = start();
  const ends = () => shown().map(({ position, height, to }) => [position, height, to]);
  lasts('blade-fire');
  put(ground(2, { to: { x: 2.25, y: -0.25, up: 30 } }));
  frame(100);
  assert.deepEqual(ends(), [[[2.5, 0.5], 10, { position: [2.75, 0.25], height: 30 }]]);
  put(ground(2, { to: { x: 2.25, y: -0.25, up: 5 } }));
  frame(116);
  assert.deepEqual(ends(), [[[2.5, 0.5], 10, { position: [2.75, 0.25], height: 5 }]], 'also if only the far end moves');
  put(ground(2));
  frame(132);
  assert.deepEqual(ends(), [[[2.5, 0.5], 10, { position: [2.5, 0.5], height: 10 }]], 'and nothing is left of it where there is only a place');
  put(ground(4));
  frame(148);
  assert.deepEqual(ends(), [[[4.5, 0.5], 10, { position: [4.5, 0.5], height: 10 }]], 'nor behind whoever walks on');
});

test('nothing shows where nothing is drawn', () => {
  const { frame, lasts, happens, put, shown } = start();
  put(undefined);
  lasts('asleep');
  happens('blood');
  frame(0);
  assert.equal(shown().length, 0);
});

test('what happens once ends by itself, and is counted until then', () => {
  const { stage, frame, happens, shown } = start();
  happens('blood');
  frame(100);
  assert.deepEqual([shown()[0]!['end'], stage.count], [300, 1]);
  frame(299);
  assert.equal(stage.count, 1);
  frame(300);
  assert.equal(stage.count, 0);
});

test('without motion there are no flashes, and with fewer there are fewer', () => {
  const { world, stage, frame, happens, shown } = start();
  stage.show('still');
  happens('blast');
  happens('fire-hit');
  frame(0);
  assert.equal(shown().length, 1);
  assert.deepEqual(world.set['setEffectStyle']!.get(''), { amount: 1, still: true });
  stage.show('few');
  assert.deepEqual(world.set['setEffectStyle']!.get(''), { amount: 0.4, still: false });
});

test('turned off, everything goes at once and nothing comes', () => {
  const { stage, frame, lasts, happens, shown } = start();
  lasts('asleep');
  happens('blood');
  frame(0);
  assert.equal(shown().length, 2);
  assert.deepEqual([stage.show('few'), stage.show('off')], [false, true], 'pictures change only with on and off');
  assert.equal(shown().length, 0);
  happens('blood');
  frame(16);
  assert.equal(shown().length, 0);
  stage.show('all');
  frame(32);
  assert.deepEqual(shown().map(({ effect }) => effect.file), [LOOKS.asleep.file], 'what happened meanwhile is over');
});

test('effects on a level that goes away go with it', () => {
  const { stage, frame, lasts, put, shown } = start();
  put(ground(0, { level: 1 }));
  lasts('ground-fire');
  frame(0);
  stage.drop((level) => level === 1);
  assert.equal(shown().length, 0);
});

test('a spell whose effect the renderer refuses keeps its picture', () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const { stage } = start(['fire-bolt']);
    assert.deepEqual([stage.known(spellNamed('firebolt')), stage.known(spellNamed('frostbolt'))?.look], [undefined, 'frost-bolt']);
  } finally { console.warn = warn; }
});

test('there are never more than the renderer takes', () => {
  const { stage, frame, happens } = start();
  for (let each = 0; each < 1500; each += 1) happens('blood');
  frame(0);
  assert.ok(stage.count <= 400);
});
