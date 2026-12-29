import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { FigureLibrary, TilewrightError, type World, type TilewrightRenderer } from '@seraphinastudios/tilewright-render';
import { ADULTS, ADULTS_FILE, BODIES_FILE, BODY_FILES, BOW_ACTIONS, BUILDS, CASTING, CASTS, CHOICES_FILE, COLOURS, DWARVES, FALLS, FEET_AT, FILES, HURTS, LOOKS_FILE, NAMED_OUTFITS, OLDER, OLD_AND_NEW, OUTFITS, PEOPLE_FILE, RATS, RAT_ACTIONS, SHOOTING, SITTING, SPLIT, WIDTH, WOMAN_SITS, YOUNG, YOUNG_BODIES_FILE, bodiesOf, fakeFigures, likeMen, splitBoth } from './fake-figures.ts';
import { FakeWorld, type Any } from './fake-world.ts';
import { Bodies, type BodyFile } from '../src/assets/bodies.ts';
import { readBuilds } from '../src/assets/builds.ts';
import { readChoices } from '../src/assets/choices.ts';
import { Figures, figureFiles, lookOf, type FigureFiles } from '../src/assets/figures.ts';
import { partsOf, type Gear } from '../src/assets/looks.ts';
import { gone } from '../src/net/version.ts';
import type { AnimationEntry } from '../src/assets/animations.ts';
import { Cover } from '../src/world/cover.ts';
import { tileKey, type MapObject, type MapState, type Tile } from '../src/world/map.ts';
import { MOST_LINES } from '../src/world/hidden.ts';
import { Scene } from '../src/world/scene.ts';
import { Poses } from '../src/posing.ts';
import { restAt, type Posture } from '../src/world/poses.ts';
import { OWN_SIGN } from '../src/world/signs.ts';
import type { Figure, Live } from '../src/world/source.ts';
import { Mason } from '../src/world/walls.ts';
import type { At, Magic } from '../src/world/magic/magic.ts';
import { Stage } from '../src/world/magic/stage.ts';

const NAMES = ['', 'human_male', 'human_female', 'half_elf_male', 'half_elf_female', 'dwarf_male', 'dwarf_female', 'thelra_male', 'thelra_female', 'guard', 'constructor', 'childm2', 'childf1', 'teen_helena', 'rat_b'];
/** Every animation has one face for all: a hundred more than its number. */
const ANIMATIONS: AnimationEntry[] = NAMES.map((name, at) => ({ name, facings: 25, faces: Array.from({ length: 25 }, () => 100 + at) }));
const [LIVING, EFFECT] = [5, 6];
const [MOVES, STRIKES] = [1, 2];
const somebody = (animation: string, { direction = 6, flags = 0, ...more }: Partial<MapObject> & { direction?: number } = {}): MapObject =>
  ({ layer: LIVING, face: NAMES.indexOf(animation), flags: 0, animated: { speed: 1, direction, flags, state: 0 }, ...more });
const FLOOR: MapObject = { layer: 0, face: 1, flags: 0 };
const tile = (...objects: MapObject[]): Tile => ({
  height: 0, fog: false, light: [0], local: [0], occluder: { bits: 0, sides: 0, down: 0 }, objects: new Map([FLOOR, ...objects].map((each) => [each.layer, each])),
});
/** The player is at 0,0 of level 0, on ground of 17 by 17 tiles. */
const place = (people: Record<string, MapObject> = {}, levels = [0]): MapState => ({
  generation: 1, info: { name: '', music: '', weather: '', region: '', regionId: '', path: '' }, width: 17, height: 17, player: { x: 0, y: 0, level: 0, subLayer: 0 }, position: [0, 0],
  levels: new Map(levels.map((level) => [level, new Map(Array.from({ length: 17 * 17 }, (_, at) => {
    const [x, y] = [at % 17 - 8, Math.floor(at / 17) - 8];
    const who = level === 0 ? people[`${x},${y}`] : undefined;
    return [tileKey(x, y), tile(...(who ? [who] : []))];
  }))])),
});

/** What somebody wears, as [slot, picture], as a server would say it. */
const gearOf = (...worn: (readonly [slot: string, picture: string])[]): Gear => ({ parts: worn.flatMap(([slot, picture]) => partsOf(FILES.looks!, slot, picture)), conditions: [] });
const SETS = [gearOf(['body', 'plate_mail.1']), gearOf(['weapon', 'axe.1'], ['ranged', 'bow.1']), gearOf(['cloak', 'robe_midnight.1'], ['head', 'helm.1']), gearOf()];

/** What goes on loading would keep a test that has failed from ending. */
const begun: ReturnType<typeof fakeFigures>[] = [];
afterEach(() => { for (const { figures } of begun.splice(0)) figures.destroy(); });
/** Lets happen what can between two frames. What has arrived is unpacked then, however busy the computer is. */
async function pause(): Promise<void> {
  const from = performance.now();
  do {
    await new Promise((done) => setTimeout(done, 1));
    // Far more than the slowest computer needs. Only a sheet that cannot be unpacked at all gets here.
    assert.ok(performance.now() - from < 20_000, 'a sheet that has arrived is never there');
  } while (begun.some(({ isUnpacking }) => isUnpacking()));
}

/** A scene with people. A frame asks for their pictures and then checks that every one that shows is there, as the renderer does. */
function start(bytes?: number, files = FILES, patience?: number) {
  const store = fakeFigures(bytes, files, patience);
  begun.push(store);
  const world = new FakeWorld();
  const missing = new Set<number>();
  const faces = new Set<number>();
  const scene = new Scene(world as unknown as World, {
    get: (face) => { faces.add(face); return missing.has(face) ? undefined : { texture: { id: face } as never, frame: { x: 0, y: 0, width: 48, height: 60 } }; },
    loading: (face) => missing.has(face), outline: () => undefined, pieces: () => undefined, name: () => 'x',
  }, ANIMATIONS, new Cover(), new Mason((id) => ({ id }) as never), store.figures);
  let clock = 0;
  const show = (state: MapState, reset = false) => scene.apply({ state, reset: reset || scene.state === undefined, changed: new Map([...state.levels].map(([level, tiles]) => [level, new Set(tiles.keys())])), hits: [] }, new Set(), clock);
  /** What the own character wears, as [slot, picture]. */
  const own = { gear: undefined as Gear | undefined, shoots: false, seats: undefined as ReadonlyMap<number, Posture> | undefined };
  const wear = (...worn: (readonly [slot: string, picture: string])[]) => (own.gear = { parts: worn.flatMap(([slot, picture]) => partsOf(files.looks!, slot, picture)), conditions: [] });
  const frame = (others?: readonly Figure[], { passed = 16, zoom = 2, live = undefined as Live | undefined } = {}) => {
    clock += passed;
    scene.frame(clock, live, others);
    scene.dress(clock, zoom, own.gear, own.shoots, own.seats);
    world.submit();
    for (const { id, texture, animation } of world.objects.values()) for (const each of animation?.frames ?? [{ texture }]) {
      if (each.texture?.id >= 900_000) assert.ok(store.textures.has(each.texture.id), `object ${id} shows texture ${each.texture.id}, which is gone`);
    }
  };
  /** Whether somebody shows something else than they are to, since the picture of that is not there yet. Nobody waits for what is withheld. */
  const isWaiting = () => !store.asked.some((name) => store.rules.waits(name) || store.rules.fails(name))
    && Object.values(store.figures.state()).some((bodies) => Object.values(bodies).some(({ waiting, waitingForRoom }) => waiting > waitingForRoom));
  /** Draws until nothing is on its way. */
  const settle = async (others?: readonly Figure[], options: { passed?: number; zoom?: number; live?: Live } = {}) => {
    for (let calm = 0, left = 500; calm < 5; left -= 1) {
      assert.ok(left > 0, 'something is still on its way');
      frame(others, options);
      await pause();
      calm = scene.pending === 0 && !scene.dressing && !isWaiting() ? calm + 1 : 0;
    }
  };
  const people = () => [...world.objects.values()].filter((each) => each['rank'] === LIVING);
  return { ...store, world, scene, own, wear, show, frame, settle, people, faces, missing, at: (now: number) => { clock = now; }, now: () => clock };
}
const isNew = ({ animation, texture }: Any): boolean => (animation?.frames[0].texture ?? texture).id >= 1_000_000;
const isOld = ({ animation, texture }: Any): boolean => (animation?.frames[0].texture ?? texture).id < 900;
const other = (key: number, object: MapObject, x = 2, y = 2, level = 0): Figure => ({ key, who: key, level, x, y, object, ...(object.name && { label: object.name }) });

test('a name always gives the same skin, hair and clothes, as the content says', () => {
  const picks = (body: 'man' | 'woman', name: string) => {
    const { dyes, parts } = lookOf(OUTFITS, body, name);
    return [dyes![0], parts!.map(({ shape, dyes }) => [shape, dyes![0]])];
  };
  // The three examples of `docs/FIGURES.md` in atrinik/content: porcelain with blond hair and the outfit 9, dark with 14, and dark with 4.
  assert.deepEqual(picks('woman', 'Ingrid'), [1, [['hair', 15], ['shirt', 256 + 9], ['gloves', 256 + 9]]]);
  const [borin, asta] = [picks('man', 'Borin'), picks('woman', 'Ásta')] as [any, any];
  assert.deepEqual([borin[0], borin[1][1], borin[1][2]], [6, ['shirt', 256 + 14], ['trousers', 256 + 14]]);
  assert.deepEqual([asta[0], asta[1][1]], [6, ['shirt', 256 + 4]]);
  assert.deepEqual(picks('man', 'BORIN'), borin, 'however it is written');
});

test('humans and half-elves are new people, and all others keep their pictures', async () => {
  const { show, settle, people, faces } = start();
  show(place(Object.fromEntries(NAMES.slice(1).map((name, at) => [`${at - 5},2`, somebody(name, { target: { id: at + 1, friend: true } })]))));
  await settle();
  assert.deepEqual(people().map(isNew), [true, true, true, true, ...NAMES.slice(5).map(() => false)]);
  assert.deepEqual([101, 102, 103, 104].filter((face) => faces.has(face)), [], 'and nobody loads the old ones for nothing');
  assert.deepEqual(new Set(people().slice(0, 4).map(({ animation }) => Math.floor(animation.frames[0].texture.id / 1_000_000))), new Set([1, 2]), 'men and women');
});

test('what flies past people is a thing, whatever its pictures are called', async () => {
  const { show, settle, world } = start();
  const living = somebody('human_male');
  const flying: MapObject = { ...living, layer: EFFECT };
  show(place());
  await settle([other(1, living), { ...other(2, flying, 3), flies: 24 }]);
  const at = (x: number) => [...world.objects.values()].find(({ rank, tile }) => rank !== 0 && tile[0] === x)!;
  assert.deepEqual([isNew(at(2)), isNew(at(3)), isOld(at(3))], [true, false, true]);
  assert.deepEqual([at(3)['z'] - at(2)['z'], at(3)['alpha'] ?? 1], [24, 1], 'it is above the ground, and there at once');
});

test('without pictures of people everybody looks as before', () => {
  const world = new FakeWorld();
  const scene = new Scene(world as unknown as World, { get: (face) => ({ texture: { id: face } as never, frame: { x: 0, y: 0, width: 48, height: 60 } }), loading: () => false, outline: () => undefined, pieces: () => undefined, name: () => 'x' },
    ANIMATIONS, new Cover(), new Mason((id) => ({ id }) as never));
  scene.apply({ state: place({ '1,1': somebody('human_male') }), reset: true, changed: new Map(), hits: [] }, new Set(), 0);
  scene.dress(16, 2);
  assert.deepEqual([scene.pending, [...world.objects.values()].filter(({ rank }) => rank === LIVING).map(({ texture }) => texture.id)], [0, [101]]);
});

test('a picture that takes long to unpack is waited for, not missed', async () => {
  const { show, settle, rules, scene, people } = start();
  show(place());
  rules.unpacks = 40;
  await settle([other(1, somebody('human_male'))]);
  assert.equal(scene.pending, 0);
  await settle([other(1, somebody('human_male', { flags: STRIKES }))]);
  assert.equal(people()[0]!['animation'].frames.length, 8, 'a strike');
  await settle([other(1, somebody('human_male'))], { zoom: 1 });
  assert.deepEqual([people()[0]!['scale'], scene.pending], [[1, 1], 0], 'the half-size set');
});

test('people face where the server says, and the viewer without a direction', async () => {
  const { show, settle, people } = start();
  const all8 = place(Object.fromEntries(Array.from({ length: 10 }, (_, direction) => [`${direction - 5},1`, somebody('human_male', { direction, target: { id: direction + 1, friend: true } })])));
  show(all8);
  await settle();
  const all = people();
  // Equal looks on the same side share their picture.
  const texture = (direction: number) => all.find(({ tile: [x] }) => x === direction - 5)!['animation'].frames[0].texture.id;
  assert.equal(new Set(Array.from({ length: 8 }, (_, at) => texture(at + 2))).size, 8);
  assert.deepEqual([texture(0), texture(1)], [texture(5), texture(5)], '5 on the wire is south-east, towards the viewer');
});

test('the feet are in the middle of the tile, and shadow, name and offset do not move with the pictures', async () => {
  const { show, settle, world, scene } = start();
  show(place());
  const [calm, wild] = [somebody('human_male', { name: 'Borin' }), somebody('human_male', { name: 'Borin', flags: STRIKES })];
  const look = (object: MapObject) => [other(1, object, 2.25, 2)];
  const seen = () => {
    const each = [...world.objects.values()].find(({ rank }) => rank === LIVING)!;
    return { ...each, up: (each['animation'].frames[0].pivot[1] - (FEET_AT - 2)) * each['scale'][1], spot: [...scene.labels()][0]!.spot };
  };
  await settle(look(calm));
  const before = seen() as Any;
  // The strip is cut two pixels above its highest piece, at 4.
  assert.deepEqual([before['up'], before['scale'], before['offset'], before['tile']], [12, [0.5, 0.5], [6, 3], [2, 2]]);
  assert.ok(before['contact'] && before['shadow']);
  await settle(look(wild));
  const after = seen() as Any;
  assert.equal(after['animation'].frames.length, 8, 'a strike');
  for (const name of ['up', 'scale', 'offset', 'shadow', 'contact', 'spot']) assert.deepEqual(after[name], before[name], name);
  await settle(look(calm), { zoom: 1 });
  const small = seen() as Any;
  assert.deepEqual([small['up'], small['scale'], Math.floor(small['animation'].frames[0].texture.id / 1_000_000)], [12, [1, 1], 3], 'the half-size set at zoom 1');
  assert.deepEqual([small['shadow'], small['spot']], [before['shadow'], before['spot']]);
});

test('somebody who is larger stands on the same place', async () => {
  const { show, settle, people } = start();
  show(place({ '1,1': somebody('human_male', { zoom: [200, 200] }) }));
  await settle();
  const [{ scale, animation }] = people() as [Any];
  assert.deepEqual([scale, (animation.frames[0].pivot[1] - (FEET_AT - 2)) * scale[1]], [[1, 1], 12]);
});

test('a strike begins with its first picture, however long the page is open, and is finished', async () => {
  const { show, settle, frame, people, at, now } = start();
  show(place());
  const [calm, wild] = [somebody('human_male'), somebody('human_male', { flags: STRIKES })];
  await settle([other(1, calm)]);
  await settle([other(1, wild)]);
  await settle([other(1, calm)], { passed: 100 });
  /** The picture that the renderer shows of a loop. */
  const picture = () => {
    const { frames, phaseMillis = 0, mode } = people()[0]!['animation'];
    assert.ok(Number.isInteger(phaseMillis) && phaseMillis >= 0 && mode === undefined);
    const length = frames.reduce((sum: number, { millis }: Any) => sum + millis, 0);
    let left = (now() + phaseMillis) % length;
    return [frames.length, frames.findIndex(({ millis }: Any) => (left -= millis) < 0)];
  };
  for (const clock of [1_000_007, 2_345_678]) {
    at(clock - 10);
    frame([other(1, wild)], { passed: 10 });
    const seen = [picture()];
    // The server says it for a moment only.
    for (let i = 0; i < 7; i += 1) {
      frame([other(1, calm)], { passed: 63 });
      seen.push(picture());
    }
    assert.deepEqual(seen, Array.from({ length: 8 }, (_, at) => [8, at]));
    frame([other(1, calm)], { passed: 63 });
    assert.equal(picture()[0], 4, 'and then they stand');
  }
  at(3_000_000);
  frame([other(1, wild)]);
  for (let i = 0; i < 8; i += 1) frame([other(1, wild)], { passed: 63 });
  assert.deepEqual(picture(), [8, 0], 'whoever goes on striking begins the next one');
});

const kinds = (seen: readonly (readonly [string, number])[]) => seen.map(([kind]) => kind).filter((kind, at, all) => kind !== all[at - 1]);
/** What the first of the people does, and which picture of it shows. How many were put together with that one tells which strip it is from. */
function deed({ people, composed }: Pick<ReturnType<typeof start>, 'people' | 'composed'>): readonly [string, number] {
  const { frames } = people()[0]!['animation'];
  const { texture, frame } = frames[0];
  const { length } = composed.find(({ id }) => id === texture.id)!.layers[0]!.parts;
  return [frames.length > 1 ? 'idle' : { 8: 'walk', 12: 'run' }[length]!, Math.round(frame.x / frame.width)];
}

/** Somebody of the new server, moved from frame to frame. Tells which pictures of steps showed: how many their round has, and which one it was. */
async function walks(files = FILES, animation = 'human_female') {
  const scene = start(undefined, files);
  scene.show(place());
  const walker = somebody(animation, { flags: MOVES });
  await scene.settle([other(1, walker, 0, 2)]);
  let x = 0;
  /** At so many tiles a second for so many frames of 10 ms. With `every` they get on only in each second or third of them. */
  const go = async (pace: number, frames: number, every = 1) => {
    const seen: (readonly [string, number])[] = [];
    for (let i = 0; i < frames; i += 1) {
      if (i % every === every - 1) x = (x + (pace * every) / 100) % 6;
      scene.frame([other(1, walker, x, 2)], { passed: 10 });
      const next = deed(scene);
      if (seen.at(-1)?.join() !== next.join()) seen.push(next);
      await pause();
    }
    return seen;
  };
  // The first time, the pictures have to be made.
  await go(1, 30);
  await go(6, 30);
  await go(0, 30);
  return { ...scene, go, x: (to = x) => (x = to) };
}

test('steps go with the way: nobody walks on the spot, and whoever is quicker takes quicker steps', async () => {
  const { go } = await walks();
  assert.deepEqual(kinds(await go(0, 20)), ['idle'], 'the server says that they move, but they do not');
  await go(1, 10);
  const slow = await go(1, 160);
  assert.ok(slow.length >= 16 && slow.length <= 17, `two rounds of eight pictures on 1.6 tiles, not ${slow.length}`);
  assert.ok(slow.every(([kind, at], i) => kind === 'walk' && (i === 0 || at === (slow[i - 1]![1] + 1) % 8)), 'one after the other');
  await go(5, 60);
  const quick = await go(5, 136);
  assert.ok(quick.length >= 24 && quick.length <= 25, `two rounds of twelve pictures on 6.8 tiles, not ${quick.length}`);
  assert.ok(quick.every(([kind, at], i) => kind === 'run' && (i === 0 || at === (quick[i - 1]![1] + 1) % 12)));
  const most = await go(20, 90);
  assert.ok(most.length >= 24 && most.length <= 25, `not more than a round in 0.45 s, or nobody could see the steps: ${most.length} pictures in 0.9 s`);
  assert.deepEqual(kinds(await go(0, 20)), ['run', 'idle'], 'whoever stops does not walk first');
});

test('whoever is fast runs, with a margin, and the same foot stays in front', async () => {
  const { go } = await walks();
  assert.deepEqual(kinds(await go(3, 100)), ['walk'], 'not yet');
  const up = await go(5, 60);
  assert.deepEqual(kinds(up), ['walk', 'run']);
  const at = up.findIndex(([kind]) => kind === 'run');
  const [before, after] = [up[at - 1]![1] / 8, up[at]![1] / 12];
  const apart = Math.abs(before - after);
  assert.ok(Math.min(apart, 1 - apart) <= 1 / 8, `from ${before} to ${after} of a round`);
  assert.deepEqual(kinds(await go(1.7, 100)), ['run'], 'still');
  assert.deepEqual(kinds(await go(1.3, 100)), ['run', 'walk']);
  await go(0, 20);
  assert.deepEqual(kinds(await go(2.4, 100, 3)), ['idle', 'walk'], 'frames without any way between the steps make nobody faster');
  await go(4, 60, 3);
  assert.deepEqual(kinds(await go(4, 100, 3)), ['run'], 'or slower');
});

test('nobody runs before they have walked 1.5 tiles, and whoever is fast does right after that', async () => {
  const { go } = await walks();
  // At 6.8 tiles a second that takes 0.22 seconds.
  assert.deepEqual(kinds(await go(6.8, 22)), ['walk']);
  assert.deepEqual(kinds(await go(6.8, 3)), ['run']);
});

test('whoever runs goes on running after a pause without frames', async () => {
  for (const pace of [3.4, 6.8]) {
    const { frame, go, x } = await walks();
    await go(pace, 100);
    // The page hangs for a second, and they are more than three tiles further.
    frame([other(1, somebody('human_female', { flags: MOVES }), x() + pace, 2)], { passed: 1000 });
    x(x() + pace);
    assert.deepEqual(kinds(await go(pace, 60)), ['run'], `at ${pace} tiles a second`);
  }
});

test('whoever runs goes on running while the smaller pictures are on their way', async () => {
  const { go, rules, frame, people, composed, x } = await walks();
  await go(6.8, 60);
  rules.waits = (name) => name.startsWith('woman.1.');
  for (let i = 0; i < 40; i += 1) {
    frame([other(1, somebody('human_female', { flags: MOVES }), x(x() + 0.07), 2)], { passed: 10, zoom: 1 });
    assert.equal(deed({ people, composed })[0], 'run');
    await pause();
  }
});

test('until the pictures to run are there people walk, and in the right direction', async () => {
  for (const rule of ['waits', 'fails'] as const) {
    const scene = start();
    scene.rules[rule] = (name) => name.includes('run');
    scene.show(place());
    await scene.settle([other(1, somebody('human_male'))]);
    let x = -6;
    const go = async (way: number, direction: number) => {
      for (let i = 0; i < 40; i += 1) {
        scene.frame([other(1, somebody('human_male', { direction, flags: MOVES }), (x += way * 0.1), 2)]);
        await pause();
      }
      return [deed(scene)[0], scene.people()[0]!['animation'].frames[0].texture.id];
    };
    const [there, back, again] = [await go(1, 4), await go(-1, 8), await go(1, 4)];
    assert.deepEqual([there[0], back[0]], ['walk', 'walk'], rule);
    assert.notEqual(back[1], there[1], 'another picture after the turn');
    assert.deepEqual(again, there);
    if (rule === 'fails') continue;
    scene.rules.waits = () => false;
    assert.equal((await go(-1, 8))[0], 'run', 'as soon as they have arrived');
  }
});

/** Somebody of the live server, who gets a tile further, or `way`, each time after so many milliseconds. Tells what they did in each frame. */
async function glides(way: readonly [number, number], times: readonly number[]) {
  const scene = start();
  const who = somebody('human_male', { target: { id: 7, friend: true } });
  const at = (tiles: number) => place({ [[-6 + tiles * way[0], -6 + tiles * way[1]].join()]: { ...who } });
  scene.show(at(0));
  await scene.settle();
  const seen: (readonly [string, number])[] = [];
  for (const [tiles, time] of [...times, 700].entries()) {
    if (tiles > 0) scene.show(at(tiles));
    for (let passed = 0; passed < time; passed += 12.5) {
      scene.frame(undefined, { passed: 12.5 });
      seen.push(deed(scene));
      await pause();
    }
  }
  return seen;
}

test('on the live server nobody runs for a single step, but whoever hurries on does', async () => {
  for (const way of [[1, 0], [1, 1]] as const) {
    assert.deepEqual(kinds(await glides(way, [100])), ['idle', 'walk', 'idle'], `one step of ${way}`);
    assert.deepEqual(kinds(await glides(way, [100, ...Array(5).fill(800)])), Array.from({ length: 13 }, (_, at) => (at % 2 ? 'walk' : 'idle')), 'one now and then');
    assert.deepEqual(kinds(await glides(way, [100, ...Array(11).fill(250)])), ['idle', 'walk', 'run', 'idle'], 'on and on');
  }
  // A tile takes two ticks of the server or three, and with an uneven connection it seems to be one or four at times. That is close to the pace at which people begin to run.
  for (const times of [[250, 375], [250, 250, 375], [250, 375, 375], [250, 375, 250, 500, 125, 375]]) {
    assert.deepEqual(kinds(await glides([1, 0], [100, ...Array.from({ length: 12 }, (_, at) => times[at % times.length]!)])), ['idle', 'walk', 'run', 'idle'], `once, and not back and forth: ${times}`);
  }
});

test('a round of the run takes no longer than 0.7 seconds, and no less than 0.45', async () => {
  const { go } = await walks();
  await go(6, 60);
  // At 4.9 tiles a second a round covers all of its 3.4 tiles for the first time.
  for (const [pace, round] of [[3.2, 0.7], [4.5, 0.7], [4.9, 3.4 / 4.9], [6.8, 0.5], [7.5, 3.4 / 7.5], [12, 0.45]] as const) {
    await go(pace, 60);
    const seen = await go(pace, 210);
    const due = (2.1 / round) * 12;
    assert.ok(seen.every(([kind]) => kind === 'run') && Math.abs(seen.length - due) <= 1.5, `${seen.length} pictures and not ${due.toFixed(1)} at ${pace} tiles a second`);
  }
});

test('whoever runs faster or slower, turns back or is suddenly elsewhere goes on with the next picture', async () => {
  const { go } = await walks();
  await go(6, 60);
  let last = (await go(6, 10)).at(-1)!;
  // With a pace below zero they go back. Every 6 tiles they are put back to the start, which is no way.
  for (const pace of [2.5, 6.8, 2.5, 20, 3.2, 4.5, 3.2, -6.8, 6.8, -3.2]) {
    for (const next of await go(pace, 40)) {
      assert.equal(next[0], 'run');
      assert.ok(next[1] === last[1] || next[1] === (last[1] + 1) % 12, `from ${last[1]} to ${next[1]} at ${pace} tiles a second`);
      last = next;
    }
  }
  assert.deepEqual(kinds(await go(0, 20)), ['run', 'idle']);
  const again = await go(6, 60);
  assert.deepEqual(kinds(again), ['walk', 'run'], 'and after standing they set out as before');
  assert.ok(again.every(([, at]) => Number.isInteger(at)));
});

test('with a release that has no pictures to run everybody walks', async () => {
  const { go, scene, asked } = await walks(OLDER);
  const quick = await go(6.8, 160);
  assert.deepEqual([kinds(quick), scene.pending], [['walk'], 0]);
  assert.ok(quick.length >= 39 && quick.length <= 42, `a round in 0.32 s at most: ${quick.length} pictures in 1.6 s`);
  assert.deepEqual(asked.filter((name) => name.startsWith('woman')).sort(), ['woman.2.fight.png', 'woman.2.move.png']);
});

test('on a slow device, too, people walk and do not slide', async () => {
  const { show, settle, frame, people } = start();
  show(place());
  const walker = somebody('human_female', { flags: MOVES });
  let x = -6;
  await settle([other(1, walker, x, 2)]);
  const seen: number[] = [];
  // Five frames a second at the full pace of the new server.
  for (let i = 0; i < 9; i += 1) {
    frame([other(1, walker, (x += 1.36), 2)], { passed: 200 });
    seen.push(people()[0]!['animation'].frames.length);
  }
  assert.deepEqual(seen.slice(2), Array(7).fill(1));
});

test('on the live server people walk while they glide from tile to tile', async () => {
  const { show, settle, frame, people } = start();
  const who = somebody('human_male', { target: { id: 7, friend: true } });
  show(place({ '1,1': who }));
  await settle();
  show(place({ '2,1': { ...who } }));
  const counts = new Set<number>();
  for (let i = 0; i < 12; i += 1) {
    frame();
    counts.add(people()[0]!['animation'].frames.length);
  }
  assert.ok(counts.has(1), 'a picture of a step');
  await settle(undefined, { passed: 100 });
  assert.deepEqual([people().length, people()[0]!['animation'].frames.length, people()[0]!['tile']], [1, 4, [2, 1]]);
});

test('the own character walks where the player steers it, with the name at rest above the head', async () => {
  const { show, settle, frame, people, scene } = start();
  show(place({ '0,0': somebody('human_male', { name: 'Ingo' }) }));
  const live = (x: number) => ({ level: 0, x, y: 0, jump: 0, label: 'Ingo' });
  await settle([], { live: live(0) });
  const label = () => [...scene.labels()].map(({ key, text }) => [key, text]);
  assert.deepEqual([people().length, isNew(people()[0]!), label().length], [1, true, 1]);
  const height = [...scene.labels()][0]!.spot.height;
  const seen = new Set<number>();
  for (let i = 1; i <= 25; i += 1) {
    frame([], { live: live(i / 60) });
    seen.add(people()[0]!['animation'].frames.length);
    assert.equal([...scene.labels()][0]!.spot.height, height);
  }
  assert.ok(seen.has(1), 'steps');
  await settle([], { live: live(25 / 60), passed: 50 });
  assert.equal(people()[0]!['animation'].frames.length, 4);
});

test('before the game begins the pictures to stand and walk of all bodies in sight are waited for, and those to run and strike follow', async () => {
  const { rules, scene, show, frame, settle, asked, figures } = start();
  const both = [other(1, somebody('human_male', { name: 'Ingo' })), other(2, somebody('human_female', { name: 'Ingrid' }), 3, 3)];
  show(place());
  rules.waits = (name) => name.startsWith('woman');
  for (let i = 0; i < 20; i += 1) {
    frame(both);
    await pause();
  }
  assert.deepEqual([figures.opened, scene.pending > 0, asked.sort()], [false, true, ['man.2.move.png', 'woman.2.move.png']]);
  rules.waits = () => false;
  await settle(both);
  for (let i = 0; i < 20; i += 1) {
    frame(both);
    await pause();
  }
  assert.deepEqual([scene.pending, asked.sort()], [0, ['man.2.fight.png', 'man.2.move.png', 'man.2.run.png', 'woman.2.fight.png', 'woman.2.move.png', 'woman.2.run.png']], 'and nothing for zoom 1');
  assert.equal(figures.state().fine['man']!.sheets, 3);
});

test('a game that begins without those pictures, as they take too long, shows the old ones after a while', async () => {
  const { rules, show, frame, people, figures, scene } = start();
  rules.waits = () => true;
  show(place({ '1,1': somebody('human_male') }));
  for (let i = 0; i < 300; i += 1) frame();
  assert.deepEqual([people().map(isOld), people().map(isNew), scene.pending], [[false], [false], 2]);
  figures.opened = true;
  for (let i = 0; i < 190; i += 1) frame();
  assert.deepEqual([people().map(isOld), scene.pending], [[true], 0]);
  rules.waits = () => false;
});

test('without the pictures of a body its people show the old ones at once', async () => {
  const { rules, show, settle, people } = start();
  rules.fails = (name) => name.startsWith('woman');
  show(place({ '1,1': somebody('human_female', { target: { id: 1, friend: true } }), '2,2': somebody('human_male', { target: { id: 2, friend: true } }) }));
  await settle();
  assert.deepEqual(people().map(({ animation }) => animation.frames[0].texture.id === 102), [true, false]);
  assert.deepEqual(people()[0]!['animation'].frames[0].pivot, [24, 60], 'where the old picture always stood');
});

test('while the pictures to stand cannot be loaded people show the old ones at once, though those to strike are there', async () => {
  const { rules, show, settle, frame, people } = start();
  rules.fails = (name) => name === 'woman.2.move.png';
  show(place());
  await settle([]);
  for (let i = 0; i < 20; i += 1) {
    frame([other(1, somebody('human_female', { name: 'Ingrid' }))]);
    await pause();
  }
  assert.deepEqual(people().map(isOld), [true]);
});

test('the own character shows in every frame, also on a new map and with others who wait', async () => {
  const { show, settle, frame, people } = start();
  const own = (direction: number) => ({ '0,0': somebody('human_male', { name: 'Ingo', direction }) });
  show(place(own(4)));
  await settle();
  show(place({ ...own(5), ...Object.fromEntries(Array.from({ length: 12 }, (_, at) => [`${at - 6},2`, somebody('human_male', { name: `n${at}`, target: { id: at + 1, friend: true } })])) }), true);
  for (let i = 0; i < 30; i += 1) {
    frame(undefined, { passed: 100 });
    assert.ok(isNew(people().find(({ tile: [x, y] }) => x === 0 && y === 0)!), `frame ${i}`);
  }
});

test('people keep their look when the server marks their name, and get another one with another name', async () => {
  const { show, settle, people } = start();
  const texture = async (name: string) => {
    show(place({ '1,1': somebody('human_male', { name, target: { id: 1, friend: true } }) }));
    await settle();
    return people()[0]!['animation'].frames[0].texture.id;
  };
  const borin = await texture('Borin');
  for (const name of ['Borin [AFK]', 'Borin [OP]', 'Borin [OP] [AFK]']) assert.equal(await texture(name), borin, name);
  assert.notEqual(await texture('Ingo'), borin);
});

test('all pictures of people have one limit together, and their sheets another, in any size and also on seats', async () => {
  const { show, settle, figures, own, people } = start(undefined, SITTING);
  show(place({ '1,1': somebody('human_male'), '2,1': somebody('human_female') }));
  await settle();
  const { library } = figures.wear('fine', figures.look('man', '')).wardrobe;
  const limits = () => [library!.maximumBytes, library!.maximumSheetBytes].map((bytes) => bytes / 1024 / 1024);
  assert.deepEqual(limits(), [32, 64]);
  await settle(undefined, { zoom: 1 });
  assert.deepEqual(limits(), [32, 64]);
  own.seats = new Map([[1, sitting(200)]]);
  await settle([other(1, somebody('human_male', { name: 'Ingo' }))]);
  assert.ok(people().some((one) => libraryOf(one) > 4), 'somebody sits');
  assert.deepEqual(limits(), [32, 64]);
});

test('the pictures can be let go of after the renderer broke down', async () => {
  const { show, settle, figures, rules, asked } = start();
  show(place({ '1,1': somebody('human_male') }));
  await settle();
  rules.breaks = true;
  figures.destroy();
  rules.breaks = false;
  const before = asked.length;
  figures.wear('half', figures.look('man', '')).figure.strip('idle', 1);
  figures.work('half');
  assert.equal(asked.length, before, 'and nothing is loaded any more');
});

test('whoever gets no picture for three seconds shows the old one, the own character sooner, and nobody goes back to it', async () => {
  const { show, settle, frame, people, composed, figures, faces, missing } = start();
  const olaf = [other(9, somebody('human_male', { name: 'Olaf' }))];
  show(place());
  await settle(olaf);
  for (let i = 0; i < 60; i += 1) frame([]);
  // From now on nothing new can be made, as when the store is full.
  const before = composed.length;
  const state = figures.state().fine['man']!.bytes;
  assert.ok(before > 0 && state > 0);
  const { library } = figures.wear('fine', figures.look('man', '')).wardrobe;
  const work = library!.work.bind(library);
  (library as { work: unknown }).work = () => {};
  const other1 = { '1,1': somebody('human_male', { name: 'Borin', target: { id: 1, friend: true } }), '0,0': somebody('human_male', { name: 'Ingo' }) };
  show(place(other1));
  const old = () => people().map((each) => [each['tile'][0], isOld(each)]).sort();
  frame();
  assert.deepEqual(old(), [[0, false], [1, false]]);
  missing.add(101);
  for (let i = 0; i < 10; i += 1) frame();
  assert.deepEqual([old(), faces.has(101)], [[[0, false], [1, false]], true], 'the old picture has to arrive as well');
  missing.delete(101);
  frame();
  assert.deepEqual(old(), [[0, true], [1, false]]);
  for (let i = 0; i < 160; i += 1) frame();
  assert.deepEqual(old(), [[0, true], [1, false]]);
  // A tab in the background draws no frames for a while.
  frame(undefined, { passed: 60_000 });
  assert.deepEqual(old(), [[0, true], [1, false]]);
  for (let i = 0; i < 10; i += 1) frame();
  assert.deepEqual(old(), [[0, true], [1, true]]);
  (library as { work: unknown }).work = work;
  await settle();
  assert.deepEqual(people().map(isNew), [true, true]);
  // Another direction without a picture shows the one before it.
  (library as { work: unknown }).work = () => {};
  show(place({ ...other1, '1,1': somebody('human_male', { direction: 3, name: 'Borin', target: { id: 1, friend: true } }) }));
  for (let i = 0; i < 400; i += 1) frame();
  assert.deepEqual(people().map(isNew), [true, true]);
});

test('a newcomer fades in from the first picture on', async () => {
  const { show, settle, frame, people, rules } = start();
  show(place());
  await settle([]);
  rules.waits = () => true;
  const small = { zoom: 1 };
  frame([], small);
  for (let i = 0; i < 30; i += 1) frame([other(1, somebody('human_male'))], small);
  const [waiting] = people() as [Any];
  assert.deepEqual([isNew(waiting), waiting['alpha']], [false, 0], 'the smaller pictures are on their way');
  rules.waits = () => false;
  const seen: number[] = [];
  for (let i = 0; i < 100 && seen.at(-1) !== 1; i += 1) {
    frame([other(1, somebody('human_male'))], small);
    if (isNew(people()[0]!)) seen.push(people()[0]!['alpha']);
    await pause();
  }
  assert.ok(seen[0]! < 0.2 && seen.at(-1) === 1, `from ${seen[0]} to ${seen.at(-1)}`);
});

test('at another zoom people keep their pictures until those of the other size are there', async () => {
  const { show, settle, frame, people, rules, figures } = start();
  show(place({ '1,1': somebody('human_male') }));
  await settle();
  const size = () => Math.floor(people()[0]!['animation'].frames[0].texture.id / 1_000_000);
  rules.waits = () => true;
  for (let i = 0; i < 400; i += 1) {
    frame(undefined, { zoom: i % 7 === 0 ? 2 : 1 });
    assert.equal(size(), 1);
  }
  rules.waits = () => false;
  await settle(undefined, { zoom: 1 });
  for (let i = 0; i < 50 && size() === 1; i += 1) {
    frame(undefined, { zoom: 1 });
    await pause();
  }
  assert.equal(size(), 3);
  assert.ok(figures.state().half['man']!.strips > 0);
});

test('a name that the pictures do not have draws nothing in its place', async () => {
  const { figures, show, frame, settle, composed } = start();
  show(place(INGO()));
  await settle();
  for (let i = 0; i < 20; i += 1) { frame(); await pause(); }
  const look = { body: 'man', dyes: [1], parts: [{ shape: 'sword_flaming', place: 'sword', dyes: [2] }, { shape: '__proto__' }, { shape: 'No name!' }, { shape: 'boots', dyes: [3] }] } as const;
  const before = composed.length;
  const { figure } = figures.wear('fine', look);
  figure.strip('idle', 1);
  frame();
  for (let tries = 0; composed.length === before && tries < 100; tries += 1) { figure.strip('idle', 1); frame(); await pause(); }
  assert.deepEqual(composed.at(-1)!.layers.length, 2, 'the body and the boots');
});

test('no picture that shows is ever gone, with hardly any room and many who come, go, fade, turn, walk, change level and size', async () => {
  // Room for a handful: one strip of eight pictures takes about 12 kB.
  const { show, frame, scene, textures, figures, people } = start(60_000);
  let seed = 7;
  const random = (below: number) => { seed = (seed * 48271) % 2147483647; return seed % below; };
  const levels = [0, 1];
  show(place({}, levels));
  const kinds = NAMES.slice(1, 6);
  const crowd = new Map<number, { x: number; y: number; level: number; object: MapObject }>();
  let [key, most, news, clear] = [0, 0, 0, 0];
  for (let i = 0; i < 1500; i += 1) {
    if (crowd.size < 40 && random(3) === 0) crowd.set((key += 1), { x: random(14) - 7, y: random(14) - 7, level: random(2), object: somebody(kinds[random(5)]!, { name: `n${random(30)}` }) });
    for (const [who, each] of crowd) {
      if (random(120) === 0) crowd.delete(who);
      if (random(20) === 0) each.object = somebody(kinds[random(5)]!, { direction: random(10), flags: random(4), name: each.object.name!, ...(random(2) === 0 && { gear: SETS[random(SETS.length)]!, shoots: random(3) === 0 }) });
      if (random(200) === 0) each.level = 1 - each.level;
      if (random(3) === 0) each.x = Math.max(-7, Math.min(7, each.x + (random(9) - 4) / 20));
    }
    // Others live on the tiles, as on the live server, and glide.
    if (i % 9 === 0) show(place(Object.fromEntries(Array.from({ length: 12 }, (_, at) => [`${random(3) + at - 6},${random(3)}`, somebody(kinds[random(5)]!, { direction: random(10), flags: random(4), name: `t${at}`, target: { id: 1000 + at, friend: true } })])), i % 90 === 0 ? [0] : levels), i % 400 === 0);
    frame([...crowd].map(([who, { object, x, y, level }]) => other(who, object, x, y, level)), { zoom: Math.floor(i / 100) % 3 === 1 ? 1 : 2, passed: random(40) });
    most = Math.max(most, figures.state().fine['man']!.bytes);
    news += people().filter(isNew).length;
    clear += scene.pending > 0 ? 1 : 0;
    if (i % 10 === 0) await pause();
  }
  assert.ok(most <= 60_000 && news > 5000 && clear > 100, `${most} bytes, ${news} new people, ${clear} frames with somebody waiting`);
  assert.ok([...textures].some((id) => id > 1_000_100), 'and many pictures were made');
});

test('the lists come first, and the files of a body once somebody has it', async (context) => {
  const answers: Record<string, unknown> = { man: BODY_FILES.man.fine, woman: BODY_FILES.woman.fine, 'man.half': BODY_FILES.man.half, 'woman.half': BODY_FILES.woman.half, outfits: OUTFITS, bodies: BODIES_FILE, looks: LOOKS_FILE };
  const asked: string[] = [];
  context.mock.method(console, 'warn', () => {});
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    asked.push(url);
    const found = answers[/figures\/(.*)\.json$/.exec(url)![1]!];
    // A site without them answers with its page.
    return found ? Response.json(found) : new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });
  });
  const { sitting, bodies, base, outfits, looks, choices } = (await figureFiles('https://play.test/x?y'))!;
  assert.deepEqual([bodies.names, base, outfits, looks, choices], [['man', 'woman'], 'https://play.test/figures/', OUTFITS, FILES.looks, undefined]);
  assert.deepEqual(asked.map((url) => url.split('/').at(-1)).sort(), ['bodies.json', 'choices.json', 'creatures.json', 'looks.json', 'outfits.json', 'people.json'], 'those of bodies come when somebody has them');
  assert.deepEqual([bodies.get('man'), bodies.get('man'), bodies.get('__proto__')], [undefined, undefined, undefined]);
  await pause();
  // Never `deepEqual` for whole files: to tell how two of them differ takes all memory.
  assert.ok(isDeepStrictEqual(bodies.get('man'), BODY_FILES.man), 'the files as they are');
  assert.deepEqual(asked.slice(6).map((url) => url.split('/').at(-1)), ['man.json', 'man.half.json'], 'each once, and nothing of the other body');
  await assert.rejects(sitting!('fine', 'man'), /no man\.sit/);
  answers['woman.sit.half'] = { small: true };
  assert.deepEqual(await sitting!('half', 'woman'), { small: true });
  delete answers['woman'];
  assert.equal(bodies.isMissing('woman'), false);
  bodies.get('woman');
  await pause();
  assert.deepEqual([bodies.get('woman'), bodies.isMissing('woman'), bodies.isMissing('man'), asked.filter((url) => url.endsWith('/woman.json')).length], [undefined, true, false, 1], 'it is not asked for again at once');
  answers['outfits'] = { ...OUTFITS, version: 2 };
  assert.ok(await figureFiles('https://play.test/') === undefined, 'a new form of the lists');
  answers['outfits'] = { ...OUTFITS, outfits: { ...OUTFITS.outfits, dwarf_man: OUTFITS.outfits['man'], '../x': OUTFITS.outfits['man'], bare: [] } };
  assert.deepEqual((await figureFiles('https://play.test/'))!.bodies.names, ['man', 'woman'], 'nobody has a body of an unknown height');
  answers['bodies'] = { ...BODIES_FILE, bodies: { ...BODIES_FILE.bodies, dwarf_man: BODIES_FILE.bodies.man } };
  assert.deepEqual((await figureFiles('https://play.test/'))!.bodies.names, ['man', 'woman', 'dwarf_man'], 'new bodies need only the lists');
  answers['outfits'] = { ...DWARVES.outfits, bodies: { ...DWARVES.outfits.bodies, man_2: { outfits: 'dwarf_man' }, man_3: { outfits: 'constructor' }, man_4: { outfits: OUTFITS.outfits['man'] } } };
  answers['bodies'] = { ...BODIES_FILE, bodies: Object.fromEntries(['man', 'woman', 'dwarf_man', 'man_2', 'man_3', 'man_4'].map((body) => [body, BODIES_FILE.bodies.man])) };
  assert.deepEqual((await figureFiles('https://play.test/'))!.bodies.names, ['man', 'woman', 'dwarf_man', 'man_4'], 'with the clothes of a body that has a list, or with a list of their own');
  for (const looks of [{ ...LOOKS_FILE, version: 2 }, { ...LOOKS_FILE, items: { axe: [['axe', 'no such colour']] } }, undefined]) {
    answers['looks'] = looks;
    const files = (await figureFiles('https://play.test/'))!;
    assert.deepEqual([files.looks, files.outfits.version], [undefined, 1], 'without the list of items there are people all the same');
  }
  [answers['outfits'], answers['bodies']] = [NAMED_OUTFITS, YOUNG_BODIES_FILE];
  for (const [people, names, count] of [[PEOPLE_FILE, ['man', 'woman', 'child', 'teen'], 3], [{ ...PEOPLE_FILE, version: 2 }, ['man', 'woman'], 0], [undefined, ['man', 'woman'], 0]] as const) {
    answers['people'] = people;
    const files = (await figureFiles('https://play.test/'))!;
    assert.deepEqual([files.bodies.names, files.fixed!.size], [names, count], 'a bad list of children takes the pictures of nobody else');
  }
});

test('files that never arrive do not keep the game from beginning', async (context) => {
  context.mock.method(console, 'warn', () => {});
  context.mock.method(globalThis, 'fetch', (_: string, { signal }: RequestInit = {}) => new Promise((_done, fail) => signal?.addEventListener('abort', () => fail(signal.reason))));
  // Such a clock alone does not keep the test running.
  const running = setTimeout(() => {}, 1000);
  assert.ok(await figureFiles('https://play.test/', 20) === undefined, 'they take too long');
  clearTimeout(running);
});

/** What the own character shows, or somebody else who stands as far along x as along y: the action, which pictures it has, and the names of the colours of what it wears. Fails if it is not one of the new people. */
function seen({ people, composed }: ReturnType<typeof start>, column = 0) {
  const own = people().find(({ tile: [x, y] }) => x === column && y === column)!;
  assert.ok(isNew(own), 'it shows');
  const { texture, frame } = own['animation'].frames[0];
  const { layers } = composed.find(({ id }) => id === texture.id)!;
  const names = Object.entries(COLOURS);
  const plain = layers.flatMap(({ dyes }) => dyes ?? []).filter((dye) => dye !== null && dye.color >= 256 && dye.color < 0x2000).length;
  const worn = layers.flatMap(({ dyes }) => dyes ?? []).flatMap((dye) => names.filter(([, color]) => dye?.color === color).map(([name]) => name));
  return { worn: [...new Set(worn)].sort().join(), plain, moments: layers[0]!.parts.length, size: Math.floor(texture.id / 1_000_000), wide: frame.width, texture: texture.id };
}
const INGO = (more: Parameters<typeof somebody>[1] = {}) => ({ '0,0': somebody('human_male', { name: 'Ingo', ...more }) });
const PLATE = ['body', 'plate_mail.101'] as const;
/** The game has begun, and the own character stands there in its plain clothes. */
async function dressed(...worn: (readonly [string, string])[]) { return dress(start(), ...worn); }
async function dress(scene: ReturnType<typeof start>, ...worn: (readonly [string, string])[]) {
  scene.show(place(INGO()));
  if (worn.length > 0) scene.wear(...worn);
  await scene.settle();
  for (let i = 0; i < 20; i += 1) { scene.frame(); await pause(); }
  /** Draws so many frames and tells what the own character wore in each, without repeating it. */
  const go = async (count: number, options: Parameters<typeof scene.frame>[1] = {}, others?: readonly Figure[]) => {
    const looks: string[] = [];
    for (let i = 0; i < count; i += 1) {
      scene.frame(others, options);
      const { worn } = seen(scene);
      if (looks.at(-1) !== worn) looks.push(worn);
      await pause();
    }
    return looks;
  };
  return { ...scene, go, seen: () => seen(scene) };
}

test('the own character wears what it has on over its plain clothes, and nobody else does', async () => {
  const { seen, wear, go, show, settle, people, composed } = await dressed();
  const bare = seen();
  assert.deepEqual([bare.worn, bare.plain], ['', 2], 'a shirt and trousers');
  wear(PLATE, ['ring', 'ring_gold.101'], ['weapon', 'whip.101'], ['ammunition', 'arrow.101']);
  assert.deepEqual(await go(30), ['', 'steel']);
  assert.equal(seen().plain, 2, 'with both under it');
  wear(PLATE, ['legs', 'chausses.101']);
  assert.deepEqual([await go(30), seen().plain], [['steel', 'iron,steel'], 1], 'the trousers are gone');
  wear(['body', 'coat.101']);
  assert.deepEqual([await go(30), seen().plain], [['iron,steel', 'brown,linen'], 1], 'a coat instead of the shirt');
  show(place({ ...INGO(), '2,2': somebody('human_male', { name: 'Ingo', target: { id: 5, friend: true } }) }));
  await settle();
  const other = people().find(({ tile: [x] }) => x === 2)!;
  assert.ok(composed.find(({ id }) => id === other['animation'].frames[0].texture.id)!.layers.every(({ dyes }) => dyes!.every((dye) => dye === null || dye.color < 0x2000)));
  wear();
  assert.deepEqual(await go(30), ['brown,linen', '']);
  assert.equal(seen().texture, bare.texture, 'and it is as it was');
});

test('while the pictures of something new are on their way the own character goes on in what it wore before', async () => {
  for (const waits of ['move', 'run', 'fight']) {
    const { rules, wear, go, seen, show, scene } = await dressed(['body', 'coat.101']);
    wear(['body', 'coat.101'], ['weapon', 'axe.101']);
    rules.waits = (name) => name === `man.2.axe.${waits}.png`;
    assert.deepEqual(await go(40), ['brown,linen'], `without ${waits}`);
    // It turns and strikes meanwhile, and does not stand there as if frozen.
    const before = seen();
    show(place(INGO({ direction: 2 })));
    await go(5);
    const turned = seen();
    show(place(INGO({ animated: { speed: 1, direction: 2, flags: STRIKES, state: 0 } })));
    await go(5);
    assert.deepEqual([turned.texture !== before.texture, before.moments, seen().moments, seen().worn], [true, 4, 8, 'brown,linen']);
    show(place(INGO()));
    assert.ok(scene.dressing);
    rules.waits = () => false;
    assert.deepEqual(await go(60), ['brown,linen', 'brown,linen,wood']);
  }
});

test('on a new map and at another zoom the own character keeps on what it wears', async () => {
  const { rules, wear, go, show } = await dressed(PLATE, ['weapon', 'axe.101']);
  show(place(INGO({ direction: 3 })), true);
  assert.deepEqual(await go(10), ['steel,wood']);
  // The death: it is somewhere else, and has less on.
  rules.waits = (name) => name.includes('spear');
  wear(PLATE, ['weapon', 'spear.101']);
  assert.deepEqual(await go(5), ['steel,wood']);
  show(place(INGO({ direction: 5 })), true);
  assert.deepEqual(await go(20), ['steel,wood'], 'also if it was just changing');
  rules.waits = (name) => name.startsWith('man.1.');
  assert.deepEqual(await go(20, { zoom: 1 }), ['steel,wood']);
  rules.waits = (name) => name.startsWith('man.1.plate.');
  assert.deepEqual(await go(40, { zoom: 1 }), ['steel,wood'], 'the smaller plain clothes are there');
  rules.waits = () => false;
  assert.deepEqual(await go(60, { zoom: 1 }), ['steel,wood', 'bronze,steel']);
  for (let i = 0; i < 40; i += 1) assert.deepEqual(await go(1, { zoom: 1 + (i % 2) }), ['bronze,steel']);
});

test('however often the own character changes, it always shows something that it had on as a whole', async () => {
  const { wear, go, rules } = await dressed(PLATE);
  const sets = [[PLATE], [['body', 'coat.1']], [['cloak', 'cape.1'], PLATE], [['weapon', 'axe.1'], ['shield', 'buckler.1']], [], [['cloak', 'robe_midnight.1'], ['body', 'dress.1']], [['head', 'helm.1'], ['weapon', 'spear.1']]] as const;
  const whole = new Set(['steel', 'brown,linen', 'gold,steel', 'white,wood', '', 'silver', 'bronze,iron']);
  rules.waits = (name) => name.includes('spear') || name.includes('robe');
  const all = new Set<string>();
  for (let i = 0; i < 300; i += 1) {
    if (i === 200) rules.waits = () => false;
    wear(...sets[(i * 5) % sets.length]!);
    for (const look of await go(1 + (i % 4), { zoom: Math.floor(i / 50) % 2 === 1 ? 1 : 2 })) all.add(look);
  }
  assert.ok([...all].every((look) => whole.has(look)) && all.size > 3, [...all].join(' | '));
  wear(['weapon', 'axe.1'], ['shield', 'buckler.1']);
  assert.equal((await go(60)).at(-1), 'white,wood');
});

test('what cannot be loaded counts as not worn, and shows as soon as it can be', async () => {
  const { rules, wear, go, seen, asked } = await dressed();
  const { plain } = seen();
  rules.fails = (name) => name === 'man.2.robe.run.png';
  const from = performance.now();
  wear(['cloak', 'robe_midnight.1'], ['weapon', 'axe.1']);
  assert.deepEqual(await go(40), ['', 'wood']);
  assert.equal(seen().plain, plain, 'nobody loses the shirt over it');
  const tries = asked.filter((name) => name.includes('robe.run')).length;
  // After 5 ms, and then after twice as long each time.
  const most = 1 + Math.log2((performance.now() - from) / 5 + 1);
  assert.ok(tries >= 2 && tries <= most, `asked ${tries} times, less and less often, and not ${most}`);
  rules.fails = () => false;
  for (let i = 0; i < 300 && seen().worn === 'wood'; i += 1) assert.ok(['wood', 'silver,wood'].includes((await go(1))[0]!));
  assert.equal(seen().worn, 'silver,wood');
});

test('a picture that never arrives counts as not worn after a while', async () => {
  const { rules, wear, go } = await dress(start(undefined, FILES, 20));
  rules.waits = (name) => name === 'man.2.robe.run.png';
  wear(['cloak', 'robe_midnight.1'], ['weapon', 'axe.1']);
  assert.equal((await go(60)).at(-1), 'wood');
  rules.waits = () => false;
  for (let i = 0; i < 300 && (await go(1))[0] === 'wood'; i += 1);
  assert.deepEqual(await go(1), ['silver,wood']);
});

test('worn things are loaded a few at a time, after what everybody needs', async () => {
  const scene = start();
  scene.show(place(INGO()));
  scene.wear(PLATE, ['cloak', 'cape.1'], ['weapon', 'axe.1'], ['shield', 'buckler.1'], ['head', 'helm.1']);
  const worn = (names: Iterable<string>) => [...names].filter((name) => /^man\.2\.\w+\.\w+\.png$/.test(name)).length;
  scene.rules.waits = () => true;
  for (let i = 0; i < 40; i += 1) { scene.frame(); await pause(); }
  assert.deepEqual([scene.asked.sort(), worn(scene.asked)], [['man.2.fight.png', 'man.2.move.png', 'man.2.run.png'], 0], 'and nothing of another body');
  scene.rules.waits = (name) => worn([name]) > 0;
  for (let i = 0; i < 60; i += 1) { scene.frame(); await pause(); }
  assert.equal(worn(scene.coming), 6);
  let [most, turn] = [0, 0];
  scene.rules.waits = (name) => { most = Math.max(most, worn(scene.coming)); return worn([name]) > 0 && (turn += 1) % 3 > 0; };
  for (let i = 0; i < 500 && (i < 5 || scene.scene.dressing); i += 1) { scene.frame(); await pause(); }
  assert.deepEqual([most, seen(scene).worn], [6, 'gold,iron,steel,white,wood']);
});

test('nothing is loaded for a game that is over', async (context) => {
  const { rules, wear, go, figures, asked, coming } = await dressed();
  rules.waits = (name) => name.includes('plate');
  rules.fails = (name) => name.includes('axe');
  wear(PLATE, ['weapon', 'axe.1']);
  await go(20);
  assert.ok([...coming].some((name) => name.includes('plate')) && asked.some((name) => name.includes('axe')));
  const warned = context.mock.method(console, 'warn', () => {});
  figures.destroy();
  const { length } = asked;
  for (let i = 0; i < 100; i += 1) await pause();
  assert.deepEqual([asked.length, coming.size, warned.mock.callCount()], [length, 0, 0]);
});

test('with the same things on, another name or body shows', async () => {
  const { seen, go, show } = await dressed(PLATE);
  assert.deepEqual([seen().size, seen().worn], [1, 'steel']);
  show(place({ '0,0': somebody('human_female', { name: 'Ingo' }) }));
  await go(40);
  assert.deepEqual([seen().size, seen().worn], [2, 'steel']);
});

test('with a full store the own character still gets what it puts on, and shows all the time', async () => {
  // Room for a few strips only, all of which show.
  const scene = start(40_000);
  scene.show(place(INGO()));
  await scene.settle();
  const crowd = Array.from({ length: 12 }, (_, at) => other(at + 1, somebody('human_male', { name: `n${at}` }), (at % 6) - 3, 3));
  for (let i = 0; i < 60; i += 1) { scene.frame(crowd); await pause(); }
  assert.ok(scene.figures.state().fine['man']!.waitingForRoom > 0, 'it is full');
  scene.wear(PLATE);
  let at = 0;
  for (; at < 400 && seen(scene).worn === ''; at += 1) { scene.frame(crowd); await pause(); }
  assert.equal(seen(scene).worn, 'steel', `after ${at} frames`);
});

test('the bow shows for as long as the character shoots, and its pictures are there before', async () => {
  const { own, go, asked, rules } = await dressed(['weapon', 'axe.1'], ['ranged', 'bow.1']);
  assert.ok(asked.includes('man.2.bow.fight.png'));
  rules.waits = () => true;
  own.shoots = true;
  assert.deepEqual(await go(15), ['brown'], 'at once');
  own.shoots = false;
  assert.deepEqual(await go(15), ['wood']);
  rules.waits = () => false;
});

test('before the game begins the own character has everything on, and that is loaded before what others may need', async () => {
  const scene = start();
  scene.show(place({ ...INGO(), '2,2': somebody('human_female', { target: { id: 5, friend: true } }) }));
  scene.wear(PLATE);
  // While something is still missing of what it wears, nothing that others would need only later is asked for.
  scene.rules.waits = (name) => name.includes('plate');
  for (let i = 0; i < 40; i += 1) { scene.frame(); await pause(); }
  assert.deepEqual([scene.scene.dressing, scene.asked.includes('woman.2.move.png'), scene.asked.includes('woman.2.run.png')], [true, true, false]);
  scene.rules.waits = () => false;
  let first: string | undefined;
  for (let i = 0; i < 300; i += 1) {
    scene.frame();
    if (scene.scene.pending === 0 && !scene.scene.dressing) { first = seen(scene).worn; break; }
    await pause();
  }
  assert.equal(first, 'steel');
  for (let i = 0; i < 40; i += 1) { scene.frame(); await pause(); }
  assert.ok(scene.asked.includes('woman.2.run.png'), 'and then it is');
});

test('somebody who puts on what looks the same has the same look', () => {
  const { figures } = fakeFigures();
  const plain = figures.look('man', 'Ingo');
  const [first, second] = ['plate_mail.1', 'plate_mail.2'].map((picture) => figures.dressed('fine', plain, { parts: partsOf(FILES.looks!, 'body', picture), conditions: [] }, false));
  assert.ok(first === second && first !== plain);
});

test('with a release that does not say what items look like everybody wears plain clothes', async () => {
  const { looks: _, ...rest } = FILES;
  const { figures } = fakeFigures(undefined, rest);
  const plain = figures.look('man', 'Ingo');
  assert.equal(figures.dressed('fine', plain, { parts: partsOf(FILES.looks!, 'body', 'plate_mail.1'), conditions: [] }, false), plain);
});

// What a server says that people wear.
const [STEEL, AXE_AND_BOW] = [gearOf(PLATE), gearOf(['weapon', 'axe.1'], ['ranged', 'bow.1'])];
const wearing = (gear: Gear | undefined, more: Partial<MapObject> = {}, name = 'Ingo') => other(1, somebody('human_male', { name, ...(gear && { gear }), ...more }));
/** The game has begun, with one other person at (2, 2). `look` draws so many frames and gives all that this one wore in them. */
async function crowd(first: Figure, patience?: number) {
  const scene = start(undefined, FILES, patience);
  scene.show(place(INGO()));
  await scene.settle([first]);
  const look = async (count: number, figure: Figure, options: Parameters<typeof scene.frame>[1] = {}) => {
    const looks: string[] = [];
    for (let i = 0; i < count; i += 1) {
      scene.frame([figure], options);
      const { worn } = seen(scene, 2);
      if (looks.at(-1) !== worn) looks.push(worn);
      await pause();
    }
    return looks;
  };
  return { ...scene, look, other: () => seen(scene, 2) };
}

test('others wear what the server says over their plain clothes, and go on in the old things until the new ones are there', async () => {
  const bare = wearing(undefined);
  const { look, other: shown, rules } = await crowd(bare);
  assert.deepEqual(await look(5, bare), ['']);
  const { texture, moments } = shown();
  rules.waits = (name) => name.includes('plate');
  assert.deepEqual(await look(20, wearing(STEEL)), ['']);
  const strikes = wearing(STEEL, { animated: { speed: 1, direction: 3, flags: STRIKES, state: 0 } });
  await look(10, strikes);
  assert.deepEqual([moments, shown().moments, shown().worn], [4, 8, ''], 'they are not frozen meanwhile');
  rules.waits = () => false;
  assert.deepEqual(await look(40, wearing(STEEL)), ['', 'steel']);
  assert.deepEqual(await look(40, wearing(gearOf(PLATE, ['weapon', 'axe.1']))), ['steel', 'steel,wood']);
  assert.deepEqual(await look(40, bare), [''], 'at once, since those pictures are there');
  assert.equal(shown().texture, texture, 'as it was');
});

test('whoever first runs in worn things walks in them until the pictures of that are there, and in the right direction', async () => {
  const scene = start();
  scene.show(place());
  let x = -6;
  const worn = () => { const { composed, people } = scene; const { texture } = people()[0]!['animation'].frames[0]; return composed.find(({ id }) => id === texture.id)!.layers.some(({ dyes }) => dyes?.some((dye) => dye?.color === COLOURS.steel)); };
  const go = async (way: number, direction: number) => {
    for (let i = 0; i < 40; i += 1) {
      scene.frame([other(1, somebody('human_male', { direction, flags: MOVES, gear: STEEL }), (x += way * 0.1), 2)]);
      await pause();
    }
    return [deed(scene)[0], worn(), scene.people()[0]!['animation'].frames[0].texture.id];
  };
  await scene.settle([other(1, somebody('human_male', { gear: STEEL }), x, 2)]);
  scene.rules.waits = (name) => name.includes('plate.run');
  const [there, back, again] = [await go(1, 4), await go(-1, 8), await go(1, 4)];
  assert.deepEqual([there.slice(0, 2), back.slice(0, 2)], [['walk', true], ['walk', true]]);
  assert.notEqual(back[2], there[2], 'another picture after the turn');
  assert.deepEqual(again, there);
  scene.rules.waits = () => false;
  assert.deepEqual((await go(-1, 8)).slice(0, 2), ['run', true], 'as soon as they have arrived');
});

test('whoever turns or stops while the pictures to run are missing never shows an old side again', async () => {
  const scene = start();
  scene.show(place());
  const picture = () => scene.people()[0]!['animation'].frames[0].texture.id as number;
  let x = -6;
  const go = async (count: number, direction: number, way: number) => {
    const all: number[] = [];
    for (let i = 0; i < count; i += 1) {
      scene.frame([other(1, somebody('human_male', { direction, flags: way === 0 ? 0 : MOVES, gear: STEEL }), (x += way * 0.1), 2)]);
      if (all.at(-1) !== picture()) all.push(picture());
      await pause();
    }
    return all;
  };
  await scene.settle([other(1, somebody('human_male', { gear: STEEL }), x, 2)]);
  scene.rules.waits = (name) => name.includes('plate.run');
  // The picture from before the wait shows this side.
  const first = (await go(40, 4, 1)).at(-1)!;
  await go(30, 8, -1);
  for (const [direction, way] of [[6, 1], [2, -1], [3, 0]] as const) assert.ok(!(await go(30, direction, way)).includes(first), `on the way to ${direction}`);
  scene.rules.waits = () => false;
});

test('whoever first strikes in worn things stands in them until the pictures of that are there', async () => {
  const { look, other: shown, rules } = await crowd(wearing(STEEL));
  const strikes = (direction: number) => wearing(STEEL, { animated: { speed: 1, direction, flags: STRIKES, state: 0 } });
  const { texture, moments } = shown();
  assert.equal(moments, 4);
  rules.waits = (name) => name.includes('plate.fight');
  assert.deepEqual(await look(30, strikes(3)), ['steel'], 'in the same things');
  assert.equal(shown().moments, 4);
  assert.notEqual(shown().texture, texture, 'and turns to whom they strike');
  rules.waits = () => false;
  assert.deepEqual(await look(20, strikes(3)), ['steel']);
  assert.equal(shown().moments, 8);
});

test('whoever comes into sight shows after half a second, also if something changes meanwhile', async () => {
  const more = { shoots: { shoots: true }, gear: { gear: SETS[2]! }, zoom: {} };
  for (const what of ['shoots', 'gear', 'zoom'] as const) {
    const { frame, rules, people } = await crowd(wearing(undefined));
    rules.waits = (name) => ['axe', 'bow', 'cloak', 'helmet'].some((each) => name.includes(each));
    const comes = (rest = {}) => ({ ...wearing(AXE_AND_BOW, rest), key: 2, who: 2, x: -3, y: -3 });
    const shows = () => people().find((each) => each.tile[0] === -3 && each['alpha'] !== 0);
    let at = 0;
    for (; at < 250 && !shows(); at += 1) { frame([at < 18 ? comes() : comes(more[what])], { zoom: what === 'zoom' && at >= 18 ? 1 : 2 }); await pause(); }
    assert.ok(at * 16 < 900 && isNew(shows()!), `after ${at * 16} ms, with another ${what}`);
    rules.waits = () => false;
  }
});

test('in a full store whoever changes clothes all the time shows new ones, too', async () => {
  const scene = start(40_000);
  scene.show(place(INGO()));
  await scene.settle();
  const people = (gear?: Gear) => [wearing(gear, {}, 'Olaf'), ...Array.from({ length: 12 }, (_, at) => other(at + 2, somebody('human_male', { name: `n${at}` }), (at % 6) - 3, 3))];
  for (let i = 0; i < 60; i += 1) { scene.frame(people()); await pause(); }
  let at = 0;
  for (; at < 600 && seen(scene, 2).worn === ''; at += 1) { scene.frame(people(Math.floor(at / 60) % 2 === 0 ? STEEL : AXE_AND_BOW)); await pause(); }
  assert.notEqual(seen(scene, 2).worn, '', `after ${at} frames`);
});

test('what people wear who come into sight shows at once if it is there, and else after their plain clothes', async () => {
  const { look, frame, rules, people, world } = await crowd(wearing(STEEL));
  assert.deepEqual(await look(1, wearing(STEEL)), ['steel']);
  rules.waits = (name) => name.includes('axe');
  const second = { ...wearing(AXE_AND_BOW), key: 2, who: 2, x: -3, y: -3 };
  const shows = () => people().some((each) => each.tile[0] === -3 && isNew(each) && each['alpha'] > 0);
  let at = 0;
  for (; at < 100 && !shows(); at += 1) { frame([wearing(STEEL), second]); await pause(); }
  assert.ok(at * 16 > 450 && at * 16 < 900, `after ${at * 16} ms`);
  assert.ok(world.objects.size > 0);
  rules.waits = () => false;
});

test('worn things of others that cannot be loaded count as not worn until they can', async () => {
  const both = wearing(gearOf(PLATE, ['weapon', 'axe.1']));
  const { look, rules } = await crowd(wearing(undefined));
  rules.fails = (name) => name.includes('axe');
  assert.deepEqual(await look(60, both), ['', 'steel']);
  rules.fails = () => false;
  for (let i = 0; i < 300 && (await look(1, both))[0] === 'steel'; i += 1);
  assert.deepEqual(await look(1, both), ['steel,wood']);
});

test('others hold the bow while they have just shot, and keep their clothes at another zoom', async () => {
  const { look } = await crowd(wearing(AXE_AND_BOW));
  assert.deepEqual(await look(5, wearing(AXE_AND_BOW)), ['wood']);
  assert.deepEqual(await look(40, wearing(AXE_AND_BOW, { shoots: true })), ['wood', 'brown']);
  assert.deepEqual(await look(20, wearing(AXE_AND_BOW)), ['wood']);
  assert.deepEqual(await look(40, wearing(AXE_AND_BOW), { zoom: 1 }), ['wood']);
});

test('what burns in a hand is where the picture of this moment has the weapon, and nowhere while another thing is in it', async () => {
  const scene = await crowd(wearing(undefined));
  const asked: At[] = [{ who: '7', on: 'weapon' }, { who: '7', on: 'bow' }];
  const magic: Magic = { told() {}, lasting: () => asked.map((at) => ({ key: 'on' in at ? `${at.on}` : '', look: 'blade-fire', at })), happened: () => [] };
  scene.scene.stage = new Stage(scene.world as unknown as World, (file) => ({ file, lengthMillis: 100, longestLifeMillis: 100 }) as never, magic);
  scene.scene.enchant('all');
  const person = (more: Partial<MapObject> = {}): Figure => ({ ...wearing(AXE_AND_BOW, more), who: 7 });
  let clock = 0;
  const burning = async (figure: Figure, count = 40) => {
    await scene.look(count, figure);
    // Always at the same of the four pictures of standing.
    scene.scene.cast(clock += 1200, clock);
    return [...scene.world.effects.values()].filter(({ end }) => end === undefined).map((one) => one as unknown as { position: [number, number]; height: number; subLayer: number; to: { position: [number, number]; height: number } });
  };
  const [axe, ...more] = await burning(person());
  assert.ok(axe && more.length === 0, 'the bow is on the back');
  // From the feet, which are in the middle of tile (2, 2): right and up on the screen.
  const right = ([x, y]: readonly [number, number]) => (x - y) * 24;
  assert.ok(right(axe.to.position) > right(axe.position) && right(axe.position) > 0, 'to the right of the feet');
  assert.ok(axe.to.height > axe.height && axe.height > 0, 'and up');
  assert.equal(axe.position[0] + axe.position[1], 5, 'at the depth of the feet');
  const facing = async (direction: number) => (await burning(person({ animated: { speed: 1, direction, flags: 0, state: 0 } })))[0]!.subLayer;
  const orders = [await facing(1), await facing(2), await facing(3), await facing(4), await facing(5), await facing(6), await facing(7), await facing(8)];
  assert.equal(new Set(orders).size, 2, 'before the body, and behind it when somebody looks away');
  // The renderer counts heights from the ground under the hand, which may be another than that under the feet.
  const atEdge = async () => {
    const [{ height, to }] = await burning({ ...person(), x: 2.48 }) as [Awaited<ReturnType<typeof burning>>[number]];
    return { height, tip: to.height, body: [...scene.scene.labels()].find(({ who }) => who === 7)!.spot.height };
  };
  const flat = await atEdge();
  /** All ground at one height, but for one tile. */
  const land = (height: number, [x, y]: readonly [number, number], odd: Tile) => {
    const state = place(INGO());
    const tiles = state.levels.get(0) as Map<number, Tile>;
    for (const [key, each] of tiles) tiles.set(key, key === tileKey(x, y) ? odd : { ...each, ...floors(height, ...[...each.objects.values()].filter(({ layer }) => layer % 7 !== 0)) });
    scene.show(state);
  };
  const floors = (height: number, ...more: MapObject[]): Tile => {
    const one = tile();
    const [floor] = one.objects.values();
    return { ...one, height, objects: new Map([{ ...floor!, height }, ...more].map((each) => [each.layer, each])) };
  };
  land(0, [3, 2], floors(10));
  const step = await atEdge();
  assert.ok(step.body > flat.body, 'the body is a little higher there');
  for (const end of ['height', 'tip'] as const) assert.ok(Math.abs(step[end] + 10 - step.body - (flat[end] - flat.body)) < 1e-6, `the ${end} stays at the body`);
  // Where the ground rises gently, the renderer joins the two floors at their edge, so both ends count from the same height.
  land(0, [3, 2], floors(8));
  const slope = await atEdge();
  for (const end of ['height', 'tip'] as const) assert.ok(Math.abs(slope[end] - flat[end]) < 1e-6, `the ${end} does not fall on a slope: ${slope[end]}`);
  // Below a bridge that is as high as the bank, the ground of the bank's surface is at 0.
  const [floor] = tile().objects.values();
  land(20, [3, 2], { ...floors(0, { ...floor!, layer: 7, height: 20 }), height: 20 });
  const bridge = await atEdge();
  for (const end of ['height', 'tip'] as const) assert.ok(Math.abs(bridge[end] - 20 - flat[end]) < 1e-6, `the ${end} does not fall beside a bridge: ${bridge[end]}`);
  const [bow, ...rest] = await burning(person({ shoots: true }));
  assert.ok(bow && rest.length === 0, 'now only the bow');
});

test('names that the pictures do not have, magic and conditions change nothing', async () => {
  const unknown: Gear = { parts: [{ slot: 'head', name: 'crown_of_tomorrow', colours: [], magic: 0 }, { slot: 'right_ring', name: '', colours: [], magic: 3 }, ...STEEL.parts], conditions: [2, 99] };
  const { look, other: shown, composed } = await crowd(wearing(STEEL));
  const { texture } = shown();
  const { length } = composed;
  assert.deepEqual(await look(20, wearing(unknown)), ['steel']);
  assert.deepEqual([shown().texture, composed.length], [texture, length], 'nor is any picture made for them');
});

test('what the server says of the own character counts before its inventory', async () => {
  const { go, show, wear } = await dressed(PLATE);
  show(place(INGO({ gear: AXE_AND_BOW })));
  assert.deepEqual(await go(40), ['steel', 'wood']);
  wear(['body', 'coat.1']);
  assert.deepEqual(await go(20), ['wood']);
  show(place(INGO({ gear: gearOf() })));
  assert.deepEqual(await go(40), ['wood', ''], 'also if that is nothing');
  show(place(INGO()));
  assert.deepEqual((await go(40)).at(-1), 'brown,linen', 'and without a word of the server the inventory does');
});

test('with a full store others still get what they put on', async () => {
  const scene = start(40_000);
  scene.show(place(INGO()));
  await scene.settle();
  // Of another name than the own character, whose picture has to stay.
  const people = (gear?: Gear) => [wearing(gear, {}, 'Olaf'), ...Array.from({ length: 12 }, (_, at) => other(at + 2, somebody('human_male', { name: `n${at}` }), (at % 6) - 3, 3))];
  for (let i = 0; i < 60; i += 1) { scene.frame(people()); await pause(); }
  assert.ok(scene.figures.state().fine['man']!.waitingForRoom > 0, 'it is full');
  let at = 0;
  for (; at < 400 && seen(scene, 2).worn === ''; at += 1) { scene.frame(people(STEEL)); await pause(); }
  assert.equal(seen(scene, 2).worn, 'steel', `after ${at} frames`);
});

test('a crowd that changes clothes all the time does not fill the memory with looks', () => {
  const { figures } = fakeFigures();
  const plain = figures.look('man', 'Ingo');
  const dyed = (colour: number): Gear => ({ parts: [{ slot: 'body', name: 'plate', colours: [0x0100_0000 + colour], magic: 0 }], conditions: [] });
  const first = figures.dressed('fine', plain, dyed(0), false);
  const second = figures.dressed('fine', plain, dyed(1), false);
  for (let colour = 2; colour < 1500; colour += 1) {
    figures.dressed('fine', plain, dyed(colour), false);
    assert.equal(figures.dressed('fine', plain, dyed(0), false), first, 'what is asked for again stays');
  }
  assert.notEqual(figures.dressed('fine', plain, dyed(1), false), second, 'and the rest is forgotten');
});

/** Somebody who sits down at tick 1000, seen for so many ticks. */
const sitting = (ticks: number, name = 'Anna'): Posture => ({ name, began: 1000, seated: 1030, tick: 1000 + ticks });
/** The library that a picture is from: 1 to 4 for those who stand, 5 to 8 for those who sit. */
const libraryOf = ({ animation }: Any): number => Math.floor(animation.frames[0].texture.id / 1_000_000);
/** The strip a picture is on, and where. */
const frameOf = ({ animation }: Any): readonly [id: number, x: number] => [animation.frames[0].texture.id, animation.frames[0].frame.x];

/** One other person with a bow, whose pictures are there. `go` draws so many frames of 10 ms and tells what showed in them: how many pictures it has, and of which library. */
async function archer(gear = gearOf(['ranged', 'bow.1']), files = SHOOTING, fails?: string) {
  const scene = start(undefined, files);
  if (fails) scene.rules.fails = (name) => name === fails;
  scene.show(place(INGO()));
  let x = 2;
  const drawn = () => scene.people().find(({ tile, alpha }: Any) => tile[0] !== 0 && alpha !== 0)!;
  const go = async (count: number, more: Partial<MapObject> = {}, step = 0) => {
    const all: string[] = [];
    for (let i = 0; i < count; i += 1) {
      x += step;
      scene.frame([other(1, somebody('human_male', { name: 'Ingo', gear, ...more }), x)], { passed: 10 });
      const each = drawn();
      const { id } = each['animation'].frames[0].texture;
      const shows = `${Object.entries(BOW_ACTIONS).find(([, many]) => many === scene.composed.find((one) => one.id === id)?.layers[0]!.parts.length)?.[0] ?? 'other'} ${libraryOf(each)}`;
      if (all.at(-1) !== shows) all.push(shows);
      await pause();
    }
    return all;
  };
  await go(60);
  return { ...scene, go, drawn };
}

test('whoever has a bow in the hand has it ready, draws it, lets go, and has it ready again', async () => {
  const { go, drawn, asked } = await archer();
  assert.deepEqual(await go(5), ['idle 9']);
  assert.deepEqual(await go(70, { aims: 'draw' }), ['draw 9'], 'and holds it');
  assert.deepEqual(drawn().animation.frames.length, 1, 'in the last picture');
  assert.equal(frameOf(drawn())[1] / WIDTH, 4);
  assert.deepEqual([(await go(25, { aims: 'shoot' })).at(-1), await go(30)], ['shoot 9', ['shoot 9', 'idle 9']], 'three pictures of 100 ms, however long that is said');
  assert.deepEqual(await go(5, { aims: 'draw' }), ['draw 9'], 'once more');
  assert.equal(drawn().animation.frames.length, 5, 'from the beginning');
  assert.deepEqual((await go(40)).slice(-2), ['lower 9', 'idle 9'], 'nothing came of it');
  assert.ok(!asked.some((name) => name.includes('robe')));
});

test('an archer walks with the bow ready and runs as before, and goes on walking after a shot', async () => {
  const { go } = await archer();
  assert.equal((await go(40, {}, 0.02)).at(-1), 'walk 9');
  assert.equal((await go(20, { aims: 'draw' }, 0.02)).at(-1), 'draw 9');
  assert.deepEqual(await go(20, {}, 0.02), ['walk 9'], 'who walks does not lower it first');
  const running = await go(120, {}, 0.05);
  assert.equal(running.at(-1), 'other 1', 'the pictures to run are in the first file');
  assert.equal((await go(60, { aims: 'shoot' }, 0)).at(-1), 'idle 9');
});

test('whoever wears something without a picture for the bow shows all of it as before, and so does a body without such files', async () => {
  const robed = await archer(gearOf(['ranged', 'bow.1'], ['body', 'robe_midnight.1']));
  assert.deepEqual(await robed.go(5), ['idle 1']);
  assert.deepEqual(await robed.go(20, { aims: 'draw' }), ['idle 1']);
  assert.ok((await robed.go(20, { aims: 'shoot' })).includes('walk 1'), 'a strike, which has as many pictures as a walk');
  const plain = await archer(undefined, FILES);
  assert.deepEqual(await plain.go(5), ['idle 1']);
  const lacking = await archer(undefined, SHOOTING, 'man.2.sit.png');
  assert.ok((await lacking.go(40, { aims: 'shoot' })).includes('walk 1'), 'the file is there, but not its pictures');
  const armed = await archer(gearOf(['ranged', 'bow.1'], ['weapon', 'axe.1'], ['shield', 'buckler.1']));
  assert.deepEqual(await armed.go(5), ['idle 1'], 'with an axe in the hand');
  assert.equal((await armed.go(40, { shoots: true })).at(-1), 'idle 9', 'the shield is put away as well');
});

test('without shoes somebody who sits is lower, as the list says, near and far', async () => {
  const { man, woman } = BODIES_FILE.bodies;
  const builds = readBuilds({ version: 1, bodies: { woman, man: { ...man, sits: { ...man.sits, barefoot: { sit_1: Array(8).fill(4), sit_1_3: Array(3).fill(4), sit_2: Array(8).fill(4), rest_1: Array(4).fill(4), rest_2: Array(4).fill(4), rest_3: Array(4).fill(4) } } } } });
  const { show, settle, own, wear, world } = start(undefined, { ...SITTING, builds });
  const low = () => [...world.objects.values()].find(({ tile, rank }: Any) => rank === LIVING && tile[0] === 0)!.animation.frames[0].pivot[1];
  show(place(INGO()));
  const heights: number[] = [];
  for (const zoom of [2, 1]) for (const seats of [undefined, new Map([[OWN_SIGN, sitting(100, 'Ingo')]])]) for (const shoes of [[], [['feet', 'high_boots.1']]] as const) {
    wear(...shoes);
    own.seats = seats;
    await settle(undefined, { zoom, passed: 50 });
    heights.push(low());
  }
  const [bare, shod, bareSits, shodSits, farBare, farShod, farBareSits, farShodSits] = heights as [number, number, number, number, number, number, number, number];
  assert.deepEqual([bare - shod, shodSits - bareSits], [0, 4], 'only sitting');
  assert.deepEqual([farBare - farShod, farShodSits - farBareSits], [0, 2], 'half as many small pixels');
});

test('nobody wears plain clothes with something that covers enough by itself', async () => {
  const { man, woman } = BODIES_FILE.bodies;
  const builds = readBuilds({ version: 1, bodies: { woman, man: { ...man, pieces: { plate: { whole: true } } } } });
  const { seen, wear, go } = await dress(start(undefined, { ...FILES, builds }));
  assert.equal(seen().plain, 2, 'a shirt and trousers');
  wear(PLATE);
  assert.deepEqual([await go(30), seen().plain], [['', 'steel'], 0]);
  wear(['legs', 'chausses.101']);
  assert.deepEqual([(await go(30)).at(-1), seen().plain], ['iron', 1], 'and the shirt is back without it');
});

test('nobody is ever without the plain clothes or something that covers as much, however they stand, sit or shoot, and whatever the files lack', async (context) => {
  const shown = new Map<unknown, readonly string[]>();
  const { figure } = FigureLibrary.prototype;
  context.mock.method(FigureLibrary.prototype, 'figure', function (this: FigureLibrary, look: Parameters<typeof figure>[0], before: Parameters<typeof figure>[1]) {
    const made = figure.call(this, look, before);
    shown.set(made, (look.parts ?? []).map(({ shape }) => shape));
    return made;
  });
  const { man, woman } = BODIES_FILE.bodies;
  // A dress covers enough by itself. The files of those who sit or shoot are of other releases, and lack some things.
  const builds = readBuilds({ version: 1, bodies: { woman, man: { ...man, pieces: { robe: { whole: true }, plate: { whole: true } } } } });
  const without = (load: FigureFiles['sitting'], ...names: string[]): FigureFiles['sitting'] => async (size, body) => {
    const { shapes, ...rest } = await load!(size, body) as Any;
    return { ...rest, shapes: Object.fromEntries(Object.entries(shapes).filter(([name]) => !names.includes(name))) };
  };
  const things = [['body', 'plate_mail.1'], ['legs', 'chausses.1'], ['body', 'robe_midnight.1'], ['body', 'coat.1'], ['ranged', 'bow.1'], ['cloak', 'cape.1']] as const;
  const [upper, lower, whole] = [['shirt'], ['trousers', 'greaves'], ['robe', 'plate']];
  const seen: Record<string, number> = {};
  for (const lacking of [[], ['plate'], ['robe'], ['greaves'], ['plate', 'robe', 'greaves'], ['cloak']]) {
    const store = fakeFigures(undefined, { ...SITTING, builds, sitting: without(SITTING.sitting, ...lacking), shooting: without(SHOOTING.shooting, ...lacking) } as FigureFiles);
    const { figures } = store;
    begun.push(store);
    const plain = figures.look('man', 'Ingo');
    for (const size of ['fine', 'half'] as const) {
      figures.wear(size, plain);
      figures.seat(size, plain);
      figures.archer(size, figures.dressed(size, plain, gearOf(['ranged', 'bow.1']), true));
      for (let i = 0; i < 20; i += 1) await pause();
    }
    for (let which = 0; which < 2 ** things.length; which += 1) for (const size of ['fine', 'half'] as const) {
      const look = figures.dressed(size, plain, gearOf(...things.filter((_, at) => which & (1 << at))), true);
      for (const [kind, now] of [['stands', figures.wear(size, look)], ['sits', figures.seat(size, look)], ['shoots', figures.archer(size, look)]] as const) {
        assert.ok(now || kind === 'shoots', kind);
        if (!now) continue;
        const shapes = shown.get(now.figure)!;
        const has = (names: readonly string[]) => names.some((name) => shapes.includes(name));
        assert.ok(has(whole) || (has(upper) && has(lower)), `${kind}, ${size}, without ${lacking.join() || 'nothing'}: ${shapes.join()}`);
        assert.ok(!has(whole) || !has(['shirt', 'trousers']) || which & 8, `${kind}: ${shapes.join()}`);
        const places = shapes.map((shape) => (BODY_FILES.man.fine as Any)['shapes'][shape].place);
        assert.equal(new Set(places).size, places.length, `one thing at a place: ${shapes.join()}`);
        seen[kind] = (seen[kind] ?? 0) + 1;
      }
    }
  }
  assert.ok(seen['stands'] === 768 && seen['sits'] === 768 && seen['shoots']! > 100, JSON.stringify(seen));
});

test('whoever sits down goes there picture by picture, and stands up the same way', async () => {
  const stage = start(undefined, SITTING);
  const { show, frame, settle, own, scene, world } = stage;
  const anna = other(7, somebody('human_male', { name: 'Anna' }));
  const drawn = () => [...world.objects.values()].find(({ tile, rank }) => rank === LIVING && tile[0] === 2)!;
  const head = () => [...scene.labels()].find(({ who }) => who === 7)!.spot.height;
  show(place());
  await settle([anna]);
  const high = head();
  assert.equal(libraryOf(drawn()), 1);
  assert.ok(!stage.asked.some((name) => name.includes('sit')), 'nothing is loaded for it before');
  // The first time everything has to come first, and nobody jumps for it.
  own.seats = new Map([[7, sitting(1)]]);
  await settle([anna]);
  assert.equal(libraryOf(drawn()), 5);
  const seen: (readonly [number, number])[] = [];
  for (let ticks = 1; ticks <= 34; ticks += 1) {
    own.seats = new Map([[7, sitting(ticks)]]);
    frame([anna], { passed: 50 });
    assert.equal(drawn().animation.frames.length, 1);
    if (seen.at(-1)?.join() !== frameOf(drawn()).join()) seen.push(frameOf(drawn()));
  }
  // Five from one strip and three from another, from left to right, and then comes the first of the rest.
  const strips = [...new Set(seen.map(([id]) => id))];
  assert.deepEqual(seen.map(([id, x]) => [strips.indexOf(id), x / WIDTH]), [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4], [1, 0], [1, 1], [1, 2], [2, 0]]);
  assert.equal(high - head(), 11, 'the name comes down');
  // Standing up shows for less than half a second.
  own.seats = undefined;
  let up = 0;
  for (; up < 20; up += 1) {
    frame([anna], { passed: 50 });
    if (libraryOf(drawn()) === 1) break;
    assert.ok(head() < high);
  }
  assert.ok(up >= 5 && up <= 8, `${up} frames`);
  assert.equal(head(), high);
});

test('a step or a blow ends sitting at once', async () => {
  for (const flags of [MOVES, STRIKES]) {
    const { show, frame, settle, own, world } = start(undefined, SITTING);
    const [still, does] = [other(7, somebody('human_male', { name: 'Anna' })), other(7, somebody('human_male', { name: 'Anna', flags }), flags === MOVES ? 2.1 : 2)];
    const drawn = () => [...world.objects.values()].find(({ tile, rank }) => rank === LIVING && tile[0] === 2)!;
    show(place());
    own.seats = new Map([[7, sitting(40)]]);
    await settle([still]);
    assert.equal(libraryOf(drawn()), 5);
    own.seats = undefined;
    frame([does], { passed: 50 });
    assert.equal(libraryOf(drawn()), 1);
  }
});

test('whoever is seen to sit already does not stand first', async () => {
  const { show, frame, settle, own, people, scene } = start(undefined, SITTING);
  const [anna, bo] = [other(7, somebody('human_male', { name: 'Anna' })), other(8, somebody('human_male', { name: 'Bo' }), 4)];
  show(place());
  own.seats = new Map([[7, sitting(200)]]);
  await settle([anna]);
  own.seats = new Map([[7, sitting(200)], [8, sitting(200, 'Bo')]]);
  const seen = new Set<string>();
  for (let left = 60; left > 0; left -= 1) {
    frame([anna, bo], { passed: 16 });
    await pause();
    const who = people().find(({ tile }) => tile[0] === 4);
    if (who && who.animation.frames[0].texture.id >= 1_000_000) seen.add(`${libraryOf(who)}`);
  }
  assert.deepEqual([...seen], ['5']);
  assert.equal(scene.pending, 0);
});

test('without files for it, or while they are missing, whoever rests stands', async () => {
  for (const files of [FILES, { ...FILES, sitting: () => Promise.reject(new Error('not in this test')) }]) {
    const { show, settle, own, people } = start(undefined, files);
    show(place());
    own.seats = new Map([[7, sitting(200)]]);
    await settle([other(7, somebody('human_female', { name: 'Anna' }))]);
    assert.deepEqual(people().map(libraryOf), [2]);
  }
});

test('the own character sits as well, with what it wears, near and far, and changes its pose', async () => {
  const { show, frame, settle, own, wear, scene, world, composed } = start(undefined, SITTING);
  const state = place({ '0,0': somebody('human_female', { name: 'Anna' }) });
  const live: Live = { level: 0, x: 0, y: 0, jump: 0, label: 'Anna' };
  const drawn = () => [...world.objects.values()].find(({ tile, rank }) => rank === LIVING && tile[0] === 0)!;
  show(state);
  wear(['weapon', 'axe.1']);
  await settle(undefined, { live });
  own.seats = new Map([[OWN_SIGN, sitting(100)]]);
  await settle(undefined, { live, passed: 50 });
  assert.equal(libraryOf(drawn()), 6);
  assert.ok(scene.labels().next().value);
  const before = composed.length;
  wear(['weapon', 'spear.1']);
  await settle(undefined, { live });
  assert.ok(composed.length > before);
  assert.equal(libraryOf(drawn()), 6);
  await settle(undefined, { live, zoom: 1 });
  assert.equal(libraryOf(drawn()), 8, 'the small pictures');
  // Every moment of a minute and more has its picture, with no other in between: she changes between poses with longer and shorter ways down.
  for (let left = 30; left > 0; left -= 1) frame(undefined, { live, zoom: 1, passed: 50 });
  const shown = new Map<string, string>();
  for (let ticks = 100; ticks < 2300; ticks += 4) {
    own.seats = new Map([[OWN_SIGN, sitting(ticks)]]);
    frame(undefined, { live, zoom: 1, passed: 200 });
    if (ticks % 40 === 0) await pause();
    assert.equal(libraryOf(drawn()), 8, `tick ${ticks}`);
    const [action, at] = restAt(BUILDS.get('woman')!.sits, sitting(ticks), (name) => WOMAN_SITS[name]);
    const [id, x] = frameOf(drawn());
    const key = `${id} ${x}`;
    const wanted = `${action} ${at}`;
    assert.equal(shown.get(key) ?? wanted, wanted, `tick ${ticks}`);
    shown.set(key, wanted);
  }
  assert.equal(new Set(shown.values()).size, shown.size, 'and each has only one');
  assert.ok(['rest_2', 'turn_2_4', 'rest_4', 'rest_6'].every((action) => [...shown.values()].some((one) => one.startsWith(action))), [...shown.values()].join());
});

test('somebody who becomes another body while standing up just stands', async () => {
  const { show, frame, settle, own, people } = start(undefined, SITTING);
  const [woman, man] = ['human_female', 'human_male'].map((kind, at) => [other(7, somebody(kind, { name: 'Anna' })), other(8 + at, somebody(kind, { name: 'Bo' }), 4)] as const) as unknown as [Any, Any];
  show(place());
  // Both files are there, and she sits to the side, for which a man has no pictures.
  own.seats = new Map([[7, sitting(800)], [8, sitting(800, 'Bo')], [9, sitting(800, 'Bo')]]);
  await settle([man[0], man[1]]);
  await settle([woman[0], man[1]]);
  for (let left = 30; left > 0; left -= 1) frame([woman[0], man[1]], { passed: 50 });
  own.seats = new Map([[9, sitting(800, 'Bo')]]);
  frame([woman[0], man[1]], { passed: 50 });
  assert.equal(libraryOf(people().find(({ tile }) => tile[0] === 2)!), 6, 'on the way up');
  frame([man[0], man[1]], { passed: 50 });
  assert.ok(libraryOf(people().find(({ tile }) => tile[0] === 2)!) < 5);
});

test('a thing that has no pictures for those who sit does not keep its wearer from sitting', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const { rules, wear, show, settle, own, world } = start(undefined, SITTING);
  const live: Live = { level: 0, x: 0, y: 0, jump: 0, label: 'Anna' };
  show(place({ '0,0': somebody('human_female', { name: 'Anna' }) }));
  wear(['weapon', 'axe.1']);
  rules.fails = (name) => name.includes('axe.sit');
  await settle(undefined, { live });
  own.seats = new Map([[OWN_SIGN, sitting(100)]]);
  await settle(undefined, { live, passed: 50 });
  assert.equal(libraryOf([...world.objects.values()].find(({ tile, rank }) => rank === LIVING && tile[0] === 0)!), 6);
});

test('files of two releases can meet, of which one knows fewer poses', async () => {
  for (const [from, to] of [[1, 2], [2, 1]] as const) for (const rises of [false, true]) {
    const { rules, show, frame, settle, own, people } = start(undefined, OLD_AND_NEW);
    const anna = other(7, somebody('human_female', { name: 'Anna' }));
    const sits = () => libraryOf(people()[0]!) > 4;
    show(place());
    own.seats = new Map([[7, sitting(100)]]);
    // The pictures of the other size take longer than their file.
    rules.waits = (name) => name === `woman.${to}.sit.png`;
    await settle([anna], { zoom: from, passed: 50 });
    for (let left = 30; left > 0; left -= 1) {
      frame([anna], { zoom: from, passed: 50 });
      await pause();
    }
    assert.ok(sits());
    for (let left = 5; left > 0; left -= 1) {
      frame([anna], { zoom: to });
      await pause();
      if (rises) own.seats = undefined;
    }
    if (rises) continue;
    rules.waits = () => false;
    for (let left = 10; left > 0; left -= 1) {
      frame([anna], { zoom: to });
      await pause();
    }
    await settle([anna], { zoom: to });
    assert.ok(sits());
  }
});

test('how many have an outline goes by the pictures of the same frame, also while a crowd is dressed', async () => {
  const { show, frame, people } = start();
  show(place());
  const [zoom, crowd] = [6, Array.from({ length: 1000 }, (_, key) => other(key + 1, somebody('human_male')))];
  const samples = ({ animation, scale: [wide, high] = [1, 1] }: Any) => 26 * 7 * (animation.frames[0].frame.width * wide * zoom + 1) * (animation.frames[0].frame.height * high * zoom + 1);
  const lined = () => people().filter((each) => each['hiddenLine']);
  frame(crowd, { zoom });
  assert.ok(!people().some(isNew) && lined().length < crowd.length, 'not all fit with what stands for them until then');
  for (let left = 500; !people().every(isNew); left -= 1) {
    assert.ok(left > 0, 'somebody never gets the new picture');
    await pause();
    frame(crowd, { zoom });
    const room = MOST_LINES - lined().reduce((sum, each) => sum + samples(each), 0);
    assert.ok(room >= 0 && (lined().length === crowd.length || room < Math.max(...people().map(samples))), `${lined().length} have one, with room for ${room} samples`);
  }
  assert.equal(lined().length, crowd.length, 'and all do with their own pictures, which are smaller');
});

// What people have chosen for their looks.
/** The list, and long hair whose picture is that of the axe, since any will do. */
const CHOOSING: FigureFiles = (() => {
  const of = (file: any) => ({ ...file, shapes: { ...file.shapes, hair_long: { ...file.shapes.axe, place: 'hair' } } });
  const both = ({ fine, half }: BodyFile) => ({ fine: of(fine), half: of(half) });
  return { ...SITTING, bodies: bodiesOf({ man: both(BODY_FILES.man), woman: both(BODY_FILES.woman) }), choices: readChoices(CHOICES_FILE, ['man', 'woman']) };
})();
const CHOOSING_SPLIT: FigureFiles = { ...CHOOSING, bodies: bodiesOf({ man: splitBoth(CHOOSING.bodies.get('man')!), woman: BODY_FILES.woman }) };
const chosen = (...pairs: number[]): Gear => ({ parts: [], conditions: [], chosen: { people: 1, pairs } });
const [IVORY, RAVEN] = [0xf8dfd0, 0x1c1f2b];

test('a chosen look is one object for the same things, and that of the name where it changes nothing', () => {
  const { figures } = fakeFigures(undefined, CHOOSING);
  const look = (...pairs: number[]) => figures.look('man', 'Ingo', chosen(...pairs).chosen);
  const plain = figures.look('man', 'Ingo');
  assert.deepEqual([look(), look(90, 1), look(2, 77)].map((each) => each === plain), [true, true, true]);
  assert.equal(look(2, 1, 3, 1), look(2, 1, 3, 1, 90, 4));
  assert.deepEqual([look(2, 1).dyes, look(3, 1).parts![0]], [[IVORY], { shape: 'hair', dyes: [RAVEN] }]);
  assert.equal(fakeFigures(undefined, FILES).figures.look('man', 'Ingo', chosen(2, 1).chosen).dyes![0] === IVORY, false, 'without the list everybody looks as before');
});

test('everybody shows the look that they have chosen, near and far, on the feet and sitting, and changes it', async () => {
  const scene = start(undefined, CHOOSING);
  scene.show(place(INGO({ gear: chosen(2, 1) })));
  const who = (gear: Gear | undefined) => [other(1, somebody('human_male', { name: 'Alda', ...(gear && { gear }) }))];
  /** The library that the picture is from, and the colours in it. */
  const shown = (at: number) => {
    const { texture } = scene.people()[at]!['animation'].frames[0];
    return [Math.floor(texture.id / 1_000_000), scene.composed.findLast(({ id }) => id === texture.id)!.layers.flatMap(({ dyes }) => dyes?.map((dye) => dye?.color) ?? [])] as const;
  };
  await scene.settle(who(undefined));
  const plain = shown(1);
  assert.deepEqual([shown(0)[0], shown(0)[1].includes(IVORY), plain[0], plain[1].includes(IVORY)], [1, true, 1, false]);
  await scene.settle(who(chosen(1, 2, 2, 1, 3, 1)));
  assert.deepEqual([shown(1)[0], shown(1)[1].includes(IVORY), shown(1)[1].includes(RAVEN)], [2, true, true], 'as a woman');
  await scene.settle(who(chosen(1, 2, 2, 1, 3, 1)), { zoom: 1 });
  assert.deepEqual([shown(1)[0], shown(1)[1].includes(RAVEN)], [4, true]);
  await scene.settle(who(undefined));
  assert.deepEqual(shown(1), plain);
  // The own character changes as well.
  scene.show(place(INGO({ gear: chosen(1, 2, 2, 1) })));
  await scene.settle(who(undefined));
  assert.deepEqual([shown(0)[0], shown(0)[1].includes(IVORY)], [2, true]);
  scene.own.seats = new Map([[OWN_SIGN, sitting(100)]]);
  await scene.settle(who(undefined), { passed: 50 });
  assert.deepEqual([shown(0)[0], shown(0)[1].includes(IVORY)], [6, true], 'sitting as a woman does');
});

for (const [how, choosing] of [['', CHOOSING], [', also from a file of its own', CHOOSING_SPLIT]] as const) test(`hair whose picture cannot be loaded gives way to that of the body until it can${how}`, async () => {
  const scene = start(undefined, choosing, 5);
  scene.show(place(INGO()));
  const who = [other(1, somebody('human_male', { name: 'Alda', gear: chosen(4, 1) }))];
  const { figures, rules } = scene;
  const hair = () => figures.look('man', 'Alda', who[0]!.object.gear!.chosen).parts![0]!.shape;
  rules.fails = (name) => name.includes('axe');
  for (let i = 0; hair() !== 'hair'; i += 1) {
    assert.ok(i < 500);
    scene.frame(who);
    await pause();
  }
  rules.fails = () => false;
  for (let i = 0; hair() !== 'hair_long'; i += 1) {
    assert.ok(i < 500);
    scene.frame(who);
    await pause();
  }
  await scene.settle(who);
});

test('a stranger whose hair is still on its way shows after half a second, with that of the body and in the chosen colours', async () => {
  const scene = start(undefined, CHOOSING);
  scene.show(place(INGO()));
  await scene.settle();
  scene.rules.waits = (name) => name.includes('axe');
  const who = [other(1, somebody('human_male', { name: 'Alda', gear: chosen(2, 1, 3, 1, 4, 1) }))];
  const shows = () => scene.people().find((each) => each.tile[0] === 2 && each['alpha'] !== 0 && isNew(each));
  let at = 0;
  for (; at < 200 && !shows(); at += 1) { scene.frame(who); await pause(); }
  assert.ok(at * 16 < 900, `after ${at * 16} ms`);
  const { texture } = shows()!['animation'].frames[0];
  const colours = scene.composed.findLast(({ id }) => id === texture.id)!.layers.flatMap(({ dyes }) => dyes?.map((dye) => dye?.color) ?? []);
  assert.deepEqual([colours.includes(IVORY), colours.includes(RAVEN)], [true, true]);
  scene.rules.waits = () => false;
  await scene.settle(who);
});

// The files of a body come when somebody has it.
/** A world whose files of the women, and of dwarves, come when the test says so. */
function arriving() {
  const asked: string[] = [];
  const answers = new Map<string, { readonly done: (file: BodyFile) => void; readonly fail: (error: Error) => void }>();
  const dwarf = { fine: { ...BODY_FILES.man.fine as object, bodies: { dwarf_man: (BODY_FILES.man.fine as any).bodies.man } }, half: { ...BODY_FILES.man.half as object, bodies: { dwarf_man: (BODY_FILES.man.half as any).bodies.man } } };
  const names = ['man', 'woman', 'dwarf_man'];
  const list = structuredClone(CHOICES_FILE) as any;
  list.peoples[1] = { number: 3, name: 'dwarf', bodies: [{ body: 1, figure: 'dwarf_man', own: [{ option: 4, shape: 'hair' }] }], animations: [{ animation: 'human_male', body: 1 }] };
  list.peoples[0].animations.shift();
  const files = (dwarves: boolean): FigureFiles => ({
    ...SITTING, builds: likeMen('dwarf_man'), outfits: { ...OUTFITS, outfits: { ...OUTFITS.outfits, dwarf_man: OUTFITS.outfits['man']! } }, choices: readChoices(dwarves ? list : CHOICES_FILE, names),
    bodies: new Bodies(names, (body) => { asked.push(body); return new Promise((done, fail) => answers.set(body, { done, fail })); }, dwarves ? [] : [['man', BODY_FILES.man]]),
  });
  return { files, asked, answers, dwarf };
}
/** The libraries of the pictures that show, by the place of who shows them. */
const libraries = (people: readonly Any[]) => Object.fromEntries(people.map(({ tile, animation }) => [tile[0], animation.frames[0].texture.id < 900 ? 'old' : animation.frames[0].texture.id < 1_000_000 ? 'nothing' : Math.floor(animation.frames[0].texture.id / 1_000_000)]));

test('the files of a body are asked for when somebody has it, who shows nothing at first, and the old picture after half a second', async () => {
  const { files, asked, answers } = arriving();
  const scene = start(undefined, files(false));
  scene.show(place(INGO()));
  await scene.settle();
  assert.deepEqual([asked, Object.keys(scene.figures.state().fine), scene.asked.some((name) => name.startsWith('woman'))], [[], ['man'], false]);
  const ingrid = [other(1, somebody('human_female', { name: 'Ingrid', gear: gearOf(PLATE) }))];
  const go = async (frames: number) => { for (let i = 0; i < frames; i += 1) { scene.frame(ingrid); if (i % 10 === 0) await pause(); } };
  await go(25);
  assert.deepEqual([asked, libraries(scene.people()), scene.scene.pending], [['woman'], { 0: 1, 2: 'nothing' }, 1]);
  await go(20);
  assert.deepEqual(libraries(scene.people()), { 0: 1, 2: 'old' });
  answers.get('woman')!.done(BODY_FILES.woman);
  await pause();
  await scene.settle(ingrid);
  assert.deepEqual([libraries(scene.people()), seen(scene, 2).worn, asked], [{ 0: 1, 2: 2 }, 'steel', ['woman']], 'with what she wears');
  await scene.settle(ingrid, { zoom: 1 });
  assert.deepEqual([libraries(scene.people()), seen(scene, 2).worn], [{ 0: 4, 2: 5 }, 'steel'], 'and far away');
});

test('whoever has a body without files shows the old picture at once', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const { files, asked, answers } = arriving();
  const scene = start(undefined, files(false));
  const both = place({ '0,0': somebody('human_female', { name: 'Ingrid' }), '1,1': somebody('human_male', { name: 'Ingo', target: { id: 1, friend: true } }) });
  scene.show(both);
  scene.frame();
  assert.equal(scene.figures.opened, false);
  answers.get('woman')!.fail(new Error('not found'));
  await pause();
  await scene.settle();
  assert.deepEqual([libraries(scene.people()), scene.figures.opened, asked], [{ 0: 'old', 1: 1 }, true, ['woman']]);
});

/** A dwarf man whose ears, here a shield, are in a file of their own, with those for under a hat. `clothes` are those of the man, or a piece of a list of his own. */
function withEars(clothes = 'man'): FigureFiles {
  const list = structuredClone(DWARVES.choices) as any;
  list.peoples.find(({ name }: { name: string }) => name === 'dwarf').bodies[0].own = [{ option: 4, shape: 'hair' }, { option: 10, shape: 'shield' }];
  const of = (size: 'fine' | 'half') => {
    const file = BODY_FILES.man[size] as any;
    return { ...file, bodies: { dwarf_man: file.bodies.man }, places: [...file.places, { name: 'shield_low' }], shapes: { ...file.shapes, shield: { ...file.shapes.shield, instead: 'shield_low' }, shield_low: { ...file.shapes.shield, place: 'shield_low' } } };
  };
  return { ...SPLIT, builds: likeMen('dwarf_man'), outfits: { ...OUTFITS, bodies: { dwarf_man: { outfits: clothes === 'man' ? 'man' : [{ [clothes]: ['dye3'] }] } } }, bodies: bodiesOf({ dwarf_man: splitBoth({ fine: of('fine'), half: of('half') }) }), choices: readChoices(list, ['dwarf_man']) };
}
const DWARF = () => ({ '0,0': somebody('dwarf_male', { name: 'Borin' }) });

for (const clothes of ['man', 'greaves']) test(`the game waits for what a body has by itself, also if that is in a file of its own, and begins, in the clothes ${clothes}`, async () => {
  const scene = start(undefined, withEars(clothes));
  scene.show(place(DWARF()));
  scene.frame();
  assert.equal(scene.figures.opened, false);
  await scene.settle();
  assert.deepEqual([scene.figures.opened, isNew(scene.people()[0]!), scene.asked.some((name) => name.includes('shield'))], [true, true, true]);
});

test('the game does not begin with the old picture because ears cannot be loaded, but without them', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const { figures, rules } = fakeFigures(undefined, withEars());
  [rules.fails, rules.waits] = [(name) => name.includes('shield'), (name) => !name.includes('shield')];
  const { figure } = figures.wear('fine', figures.look('dwarf_man', 'Borin'))!;
  const go = async () => { for (let i = 0; i < 30; i += 1) { figures.work('fine'); figure.strip('idle', 4); await new Promise((done) => setTimeout(done, 2)); } };
  await go();
  assert.deepEqual([figures.opened, figure.strip('idle', 4)], [false, undefined]);
  rules.waits = () => false;
  await go();
  assert.deepEqual([figures.opened, figure.strip('idle', 4)?.missing], [true, ['shield']]);
  figures.destroy();
});

test('a new body shows on nobody as long as no animation belongs to it', async () => {
  const files = withEars();
  const list = structuredClone(DWARVES.choices) as any;
  for (const people of list.peoples) if (people.name === 'dwarf') people.animations = [];
  const scene = start(undefined, { ...files, choices: readChoices(list, ['dwarf_man']) });
  scene.show(place(DWARF()));
  await scene.settle();
  assert.deepEqual([scene.people().map(isNew), scene.asked], [[false], []]);
});

test('files of a body that say something else than they should are not opened again and again', async (context) => {
  const warned = context.mock.method(console, 'warn', () => {});
  const { files, answers } = arriving();
  const scene = start(undefined, files(false));
  scene.show(place({ '0,0': somebody('human_female', { name: 'Ingrid' }) }));
  scene.frame();
  answers.get('woman')!.done({ fine: { shapes: {}, sheets: [] }, half: '<!doctype html>' });
  await pause();
  await scene.settle();
  const { length } = warned.mock.calls;
  for (let i = 0; i < 50; i += 1) scene.frame();
  assert.deepEqual([libraries(scene.people()), warned.mock.callCount()], [{ 0: 'old' }, length]);
});

test('whoever takes another body goes on in the old one until the files are there, with all that is worn', async () => {
  const { files, answers } = arriving();
  const scene = start(undefined, files(false));
  const gear = (...pairs: number[]): Gear => ({ ...gearOf(PLATE), chosen: { people: 1, pairs } });
  const who = (what: Gear) => [other(1, somebody('human_male', { name: 'Alda', gear: what }))];
  scene.show(place(INGO({ gear: gear() })));
  await scene.settle(who(gear()));
  scene.show(place(INGO({ gear: gear(1, 2) })));
  for (let i = 0; i < 300; i += 1) {
    scene.frame(who(gear(1, 2)));
    if (i % 10 === 0) await pause();
    assert.deepEqual(libraries(scene.people()), { 0: 1, 2: 1 });
  }
  answers.get('woman')!.done(BODY_FILES.woman);
  for (let i = 0; i < 200; i += 1) {
    await pause();
    scene.frame(who(gear(1, 2)));
    for (const at of [0, 2]) assert.equal(seen(scene, at).worn, 'steel', 'never without it');
  }
  assert.deepEqual(libraries(scene.people()), { 0: 2, 2: 2 });
});

test('the own character shows new pictures first, however long the files take while the game waits', async () => {
  const { files, answers, asked } = arriving();
  const scene = start(undefined, files(false));
  scene.show(place({ '0,0': somebody('human_female', { name: 'Ingrid' }) }));
  scene.wear(PLATE);
  for (let i = 0; i < 300; i += 1) scene.frame();
  assert.deepEqual([libraries(scene.people()), scene.figures.opened, asked], [{ 0: 'nothing' }, false, ['woman']]);
  answers.get('woman')!.done(BODY_FILES.woman);
  await pause();
  await scene.settle();
  assert.deepEqual([libraries(scene.people()), seen(scene).worn], [{ 0: 2 }, 'steel']);
});

test('a body that only the lists know shows like the others, also sitting, and in a running game one is opened in a frame', async () => {
  const { files, answers, asked, dwarf } = arriving();
  const scene = start(undefined, files(true));
  scene.show(place());
  await scene.settle([]);
  assert.equal(scene.scene.pending, 0, 'nobody is there to wait for');
  scene.figures.opened = true;
  const all = [other(1, somebody('human_male', { name: 'Borin' })), other(2, somebody('human_female', { name: 'Ingrid' }), 3, 3)];
  scene.frame(all);
  assert.deepEqual(asked.sort(), ['dwarf_man', 'woman']);
  answers.get('woman')!.done(BODY_FILES.woman);
  answers.get('dwarf_man')!.done(dwarf);
  await pause();
  const opened = () => Object.keys(scene.figures.state().fine).length;
  scene.frame(all);
  assert.equal(opened(), 1);
  scene.frame(all);
  assert.equal(opened(), 2);
  await scene.settle(all);
  assert.deepEqual(libraries(scene.people()), { 2: 3, 3: 2 });
});

/** What one person shows in each frame, without repeats. `each` is told of every frame. */
async function film(scene: ReturnType<typeof start>, column: number, frames: number, others: readonly Figure[], each: (frame: number) => void, zoom = (_: number) => 2): Promise<string[]> {
  const shown: string[] = [];
  for (let i = 0; i < frames; i += 1) {
    each(i);
    scene.frame(others, { zoom: zoom(i) });
    const shows = libraries(scene.people())[column];
    const now = typeof shows === 'number' ? `${shows} ${seen(scene, column).worn}` : `${shows}`;
    if (shown.at(-1) !== now) shown.push(now);
    await pause();
  }
  return shown;
}

test('the bodies of others are asked for before the game begins, although they come into the world with its first frame', async () => {
  const { files, asked, answers } = arriving();
  const scene = start(undefined, files(false));
  scene.show(place(INGO()));
  const others = [other(1, somebody('human_female', { name: 'Ingrid' }))];
  const look = async (times: number) => { for (let i = 0; i < times; i += 1) { scene.scene.expect(others, 2); scene.scene.dress(i * 16, 2); await pause(); } };
  await look(100);
  assert.deepEqual([asked, scene.figures.opened, scene.scene.pending > 0], [['woman'], false, true]);
  answers.get('woman')!.done(BODY_FILES.woman);
  await look(20);
  assert.deepEqual([scene.figures.opened, scene.scene.pending], [true, 0]);
  assert.ok(['2', 'nothing,2'].includes((await film(scene, 2, 3, others, () => {})).join().replaceAll(' ', '')), 'as soon as a picture is put together');
});

test('as long as nobody is known the pictures are not taken for ready', () => {
  const scene = start(undefined, arriving().files(false));
  scene.scene.dress(0, 2);
  assert.deepEqual([scene.figures.opened, scene.scene.pending], [false, 0]);
});

test('time that went by without the files of a body does not count as patience for what is worn', async () => {
  // After half a second the plain clothes would come, but not over the old picture.
  for (const [at, later, first] of [[3, 20, ['nothing']], [40, 20, ['nothing', 'old']], [40, 60, ['nothing', 'old']]] as const) for (const isOwn of [false, true]) {
    const { files, answers } = arriving();
    const scene = start(undefined, files(false));
    scene.show(place());
    scene.frame([]);
    scene.figures.opened = true;
    if (isOwn) scene.show(place({ '0,0': somebody('human_female', { name: 'Ingrid', gear: STEEL }) }), true);
    scene.rules.waits = (name) => name.includes('plate');
    const others = isOwn ? [] : [other(1, somebody('human_female', { name: 'Ingrid', gear: STEEL }))];
    const shown = await film(scene, isOwn ? 0 : 2, 120, others, (frame) => {
      if (frame === at) answers.get('woman')!.done(BODY_FILES.woman);
      if (frame === at + later) scene.rules.waits = () => false;
    });
    assert.deepEqual(shown, [...first, '2 steel'], `${isOwn ? 'own' : 'other'}, files after ${at} frames`);
  }
});

test('whoever sits shows in what they wear only once all files of the body are there, and does not stand up first', async () => {
  const { files, answers } = arriving();
  const scene = start(undefined, files(false));
  scene.show(place(INGO()));
  await scene.settle([]);
  scene.own.seats = new Map([[1, sitting(200, 'Ingrid')]]);
  scene.rules.waits = (name) => name.includes('sit');
  const shown = await film(scene, 2, 160, [other(1, somebody('human_female', { name: 'Ingrid', gear: STEEL }))], (frame) => {
    if (frame === 70) answers.get('woman')!.done(BODY_FILES.woman);
    if (frame === 80) scene.rules.waits = () => false;
  });
  assert.deepEqual(shown, ['nothing', 'old', '8 steel']);
});

test('one bad file of a body undresses nobody', async (context) => {
  context.mock.method(console, 'warn', () => {});
  for (const [half, shows] of [['<!doctype html>', ['nothing', 'old']], [{ shapes: {}, sheets: [] }, ['nothing', '2 steel']]] as const) {
    const { files, answers } = arriving();
    const scene = start(undefined, files(false));
    scene.show(place(INGO()));
    await scene.settle([]);
    const shown = await film(scene, 2, 200, [other(1, somebody('human_female', { name: 'Ingrid', gear: STEEL }))], (frame) => {
      if (frame === 5) answers.get('woman')!.done({ fine: BODY_FILES.woman.fine, half });
    }, (frame) => (frame >= 80 && frame < 140 ? 1 : 2));
    assert.deepEqual(shown, shows);
  }
});

test('a portrait of a body whose files are bad counts as drawn, so that nobody waits for it', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const { files, answers } = arriving();
  const its = files(false);
  const { figures } = start(undefined, its);
  const poses = new Poses();
  poses.add({} as HTMLCanvasElement, { body: 'woman', name: 'Ingrid', gear: { parts: [], conditions: [] }, shoots: false }, 4);
  const draw = () => { figures.work('fine', true); poses.draw({ width: 200, height: 200 } as TilewrightRenderer, figures); };
  draw();
  assert.equal(poses.isDone(figures), false, 'it may still come');
  answers.get('woman')!.done({ fine: { shapes: {}, sheets: [] }, half: { shapes: {}, sheets: [] } });
  await pause();
  for (let i = 0; i < 5; i += 1) draw();
  assert.deepEqual([poses.isDone(figures), its.bodies.isMissing('woman')], [true, true]);
});

test('the own character does not vanish again when the place changes while its files are on their way', async () => {
  const { files, answers } = arriving();
  const scene = start(undefined, files(false));
  const ingrid = () => place({ '0,0': somebody('human_female', { name: 'Ingrid', gear: STEEL }) });
  scene.show(place());
  scene.frame([]);
  scene.figures.opened = true;
  scene.show(ingrid(), true);
  scene.rules.waits = (name) => name.includes('plate');
  const shown = await film(scene, 0, 220, [], (frame) => {
    if (frame === 50 || frame === 120) scene.show({ ...ingrid(), generation: frame } as MapState, true);
    if (frame === 80) answers.get('woman')!.done(BODY_FILES.woman);
    if (frame === 160) scene.rules.waits = () => false;
  });
  assert.deepEqual(shown.filter((each, at) => each !== 'nothing' || at === 0), ['nothing', 'old', '2 steel']);
});

test('whoever takes another body while sitting goes on in the old one, never without what they wear', async () => {
  const { files, answers } = arriving();
  const scene = start(undefined, files(false));
  const alda = (...pairs: number[]) => [other(1, somebody('human_male', { name: 'Alda', gear: { ...STEEL, chosen: { people: 1, pairs } } }))];
  scene.show(place(INGO()));
  scene.own.seats = new Map([[1, sitting(200, 'Alda')]]);
  await scene.settle(alda());
  const shown = await film(scene, 2, 260, alda(1, 2), (frame) => { if (frame === 150) answers.get('woman')!.done(BODY_FILES.woman); });
  assert.ok(shown.every((each) => each.endsWith(' steel')), shown.join());
  assert.ok(shown.at(-1)!.startsWith('8 '), shown.join());
});

test('trouble of one renderer with a body says nothing to the next', (context) => {
  context.mock.method(console, 'warn', () => {});
  const files = arriving().files(false);
  const lost = new Figures({ get maximumTextureSide(): number { throw new TilewrightError('internal', 'lost'); } } as unknown as TilewrightRenderer, () => ({ id: 1 }) as never, files);
  assert.equal(lost.wear('fine', lost.look('man', 'Ingo')).wardrobe.failed, true);
  assert.equal(files.bodies.isMissing('man'), false);
});

test('whoever has a body that the lists do not know keeps the old picture, whatever was chosen', () => {
  const { woman } = OUTFITS.outfits;
  const scene = start(undefined, { ...FILES, outfits: { ...OUTFITS, outfits: { woman: woman! } }, bodies: bodiesOf({ woman: BODY_FILES.woman }) });
  for (const gear of [undefined, chosen()]) {
    scene.show(place(INGO({ ...(gear && { gear }) })), true);
    scene.frame();
    assert.deepEqual(scene.people().map(isOld), [true]);
  }
});

test('all bodies together have no more time in a frame than two', async (context) => {
  const names = ['man', 'b1', 'b2', 'b3', 'b4', 'b5'];
  const of = (name: string, size: 'fine' | 'half') => ({ ...BODY_FILES.man[size] as object, bodies: { [name]: (BODY_FILES.man[size] as Any)['bodies'].man } });
  const { figures } = start(undefined, {
    ...FILES, builds: likeMen(...names), outfits: { ...OUTFITS, outfits: Object.fromEntries(names.map((name) => [name, OUTFITS.outfits['man']!])) },
    bodies: bodiesOf(Object.fromEntries(names.map((name) => [name, { fine: of(name, 'fine'), half: of(name, 'half') }]))),
  });
  const given: [string, number][] = [];
  let now = 0;
  context.mock.method(performance, 'now', () => now);
  for (const name of names) {
    const { library } = figures.wear('fine', figures.look(name, 'x')).wardrobe;
    // Each takes all that it is given.
    context.mock.method(library!, 'work', (millis: number) => { given.push([name, millis]); now += millis; });
  }
  const first = new Set<string>();
  for (let i = 0; i < names.length; i += 1) {
    given.length = 0;
    figures.work('fine');
    assert.deepEqual([given.length, given.reduce((sum, [, millis]) => sum + millis, 0)], [6, 8]);
    first.add(given[0]![0]);
  }
  assert.equal(first.size, 6, 'each has its turn');
});

test('the own character does not stay in the old picture for something that never comes', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const { files, answers } = arriving();
  const scene = start(undefined, files(false));
  scene.show(place());
  scene.frame([]);
  scene.figures.opened = true;
  scene.show(place({ '0,0': somebody('human_female', { name: 'Ingrid', gear: STEEL }) }), true);
  scene.rules.fails = (name) => name.includes('run');
  const shown = await film(scene, 0, 1100, [], (frame) => { if (frame === 40) answers.get('woman')!.done(BODY_FILES.woman); });
  assert.deepEqual([shown.slice(0, 2), shown.at(-1)!.startsWith('2 ')], [['nothing', 'old'], true], shown.join());
});

test('a chosen style lacks something as long as any of its pictures does, also those to fight, and also when it shares them with plain hair', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const of = (size: 'fine' | 'half') => {
    const file = BODY_FILES.man[size] as Any;
    const hair = { ...file['shapes'].cloak, place: 'hair' };
    return { ...file, shapes: { ...file['shapes'], hair, hair_parted: hair } };
  };
  const list = structuredClone(CHOICES_FILE) as any;
  list.options[3].values[0].shape = 'hair_parted';
  const man: BodyFile = { fine: of('fine'), half: of('half') };
  for (const body of [man, splitBoth(man)]) for (const sheet of [undefined, 'move', 'fight', 'hair_parted.json']) {
    const { figures, rules, asked } = fakeFigures(undefined, { ...FILES, bodies: bodiesOf({ man: body, woman: BODY_FILES.woman }), choices: readChoices(list, ['man', 'woman']) });
    rules.fails = (name) => sheet !== undefined && (name === `man.2.cloak.${sheet}.png` || name.endsWith(sheet));
    figures.opened = true;
    const styled = () => figures.look('man', 'Ingo', { people: 1, pairs: [4, 1] });
    const look = styled();
    figures.wear('fine', look);
    // Opens the files.
    figures.work('fine');
    let lacking: ReadonlySet<string> | undefined;
    void figures.lacking('fine', look).then((found) => (lacking = found));
    for (let i = 0; i < 60; i += 1) {
      figures.work('fine');
      await pause();
    }
    const isBad = sheet !== undefined && asked.some(rules.fails);
    // What is only worn is asked for again and again, and gives way meanwhile. What everybody needs is the library's to ask for.
    const isLost = styled().parts!.every(({ shape }) => shape !== 'hair_parted');
    assert.deepEqual([isBad ? isLost || lacking?.has('hair_parted') : isLost || lacking?.size], [isBad ? true : 0], `${sheet}, ${body === man ? 'whole' : 'split'}`);
    figures.destroy();
  }
});

test('a thing with two files that fail is lost until both are there', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const { figures, rules, asked } = fakeFigures(undefined, CHOOSING);
  figures.opened = true;
  let left = ['move', 'fight'];
  rules.fails = (name) => left.some((sheet) => name === `man.2.axe.${sheet}.png`);
  const styled = () => figures.look('man', 'Alda', chosen(4, 1).chosen);
  const { figure } = figures.wear('fine', styled());
  figures.work('fine');
  void figures.lacking('fine', styled());
  const pass = async (until: () => boolean) => { for (let i = 0; !until(); i += 1) { assert.ok(i < 500); figure.strip('idle', 4); figures.work('fine'); await pause(); } };
  const hair = () => styled().parts![0]!.shape;
  const times = (sheet: string) => asked.filter((name) => name === `man.2.axe.${sheet}.png`).length;
  await pass(() => times('move') > 1 && times('fight') > 1);
  assert.equal(hair(), 'hair');
  left = ['move'];
  const before = [times('fight'), times('move')] as const;
  await pass(() => {
    assert.equal(hair(), 'hair', 'one is still missing');
    return times('fight') > before[0] && times('move') > before[1] + 1;
  });
  left = [];
  await pass(() => hair() === 'hair_long');
});

test('what a body wears by itself is there before the game begins, like the body', async () => {
  const wearing = (file: unknown) => ({ ...file as Any, bodies: { man: { ...(file as Any)['bodies'].man, wears: ['cloak'] } } });
  const { figures, asked } = fakeFigures(undefined, { ...FILES, bodies: bodiesOf({ man: { fine: wearing(BODY_FILES.man.fine), half: wearing(BODY_FILES.man.half) }, woman: BODY_FILES.woman }) });
  const { figure } = figures.wear('fine', figures.look('man', 'Ingo'));
  for (let i = 0; !figures.opened; i += 1) { assert.ok(i < 500); figure.strip('idle', 4); figures.work('fine'); await pause(); }
  assert.ok(asked.includes('man.2.cloak.move.png'));
});

test('the files with worn things are asked for once somebody has one on', async () => {
  const { wear, go, asked } = await dress(start(undefined, SPLIT, 5));
  const parts = () => asked.filter((name) => name.endsWith('.json')).map((name) => name.split('.')[2]);
  assert.deepEqual(parts(), []);
  wear(['weapon', 'axe.1']);
  assert.deepEqual(await go(30), ['', 'wood']);
  assert.deepEqual(parts(), ['axe']);
});

test('a thing whose file cannot be loaded counts as not worn until it can', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const { rules, wear, go, seen } = await dress(start(undefined, SPLIT, 5));
  const { plain } = seen();
  rules.fails = (name) => name.endsWith('.robe.json');
  wear(['cloak', 'robe_midnight.1'], ['weapon', 'axe.1']);
  assert.deepEqual(await go(40), ['', 'wood']);
  assert.equal(seen().plain, plain, 'nobody loses the shirt over it');
  rules.fails = () => false;
  for (let i = 0; i < 300 && seen().worn === 'wood'; i += 1) await go(1);
  assert.equal(seen().worn, 'silver,wood');
});

test('a file that the site no longer has is asked for once a minute, and the page knows', async (context) => {
  context.mock.method(console, 'warn', () => {});
  gone.value = false;
  let [asked, status] = [0, 500];
  context.mock.method(globalThis, 'fetch', async () => { asked += 1; return new Response('', { status }); });
  const { figures, wear } = (() => {
    const figures = new Figures({ maximumTextureSide: 8192, uploadTexture: ({ id }: { id: number }) => ({ id }), removeTexture: () => {} } as unknown as TilewrightRenderer, (id) => ({ id }) as never, SPLIT, { again: 5 });
    figures.opened = true;
    const look = figures.look('man', 'Ingo');
    return { figures, wear: () => { figures.wear('fine', { ...look, parts: [{ shape: 'axe' }] }).figure.strip('idle', 4); figures.work('fine'); } };
  })();
  const pass = async () => { for (let i = 0; i < 40; i += 1) { wear(); await pause(); } };
  await pass();
  assert.deepEqual([asked > 1, gone.value], [true, false], 'a site in trouble may still have it');
  status = 404;
  await pass();
  assert.equal(gone.value, true);
  const before = asked;
  await pass();
  assert.equal(asked, before);
  figures.destroy();
  gone.value = false;
});

test('a part that is something else counts as one that cannot be loaded', async (context) => {
  context.mock.method(console, 'warn', () => {});
  let asked = 0;
  context.mock.method(globalThis, 'fetch', async () => { asked += 1; return new Response(asked % 2 ? 'busy' : '{}'); });
  const figures = new Figures({ maximumTextureSide: 8192, uploadTexture: ({ id }: { id: number }) => ({ id }), removeTexture: () => {} } as unknown as TilewrightRenderer, (id) => ({ id }) as never, CHOOSING_SPLIT, { again: 5 });
  figures.opened = true;
  const styled = () => figures.look('man', 'Alda', chosen(4, 1).chosen);
  for (let i = 0; i < 40; i += 1) { figures.wear('fine', styled()).figure.strip('idle', 4); figures.work('fine'); await pause(); }
  assert.deepEqual([asked > 1, styled().parts![0]!.shape], [true, 'hair']);
  figures.destroy();
});

/** The colours of what is shown, with those of the skin and the hair. */
const coloursOf = ({ people, composed }: ReturnType<typeof start>, column: number): readonly number[] => {
  const { texture } = people().find(({ tile }) => tile[0] === column)!['animation'].frames[0];
  return composed.find(({ id }) => id === texture.id)!.layers.flatMap(({ dyes }) => (dyes ?? []).flatMap((dye) => (dye ? [dye.color] : [])));
};
const KIDS = () => [other(1, somebody('childm2', { name: 'Roy' })), other(2, somebody('childf1', { name: 'Maria' }), 3, 3), other(3, somebody('teen_helena', { name: 'Helena' }), 4, 4)];

test('children and teens always look the same, whatever they are called, wear or have chosen, near and far', async () => {
  const scene = start(undefined, YOUNG);
  scene.show(place());
  await scene.settle(KIDS());
  const looks = () => [2, 3, 4].map((column) => coloursOf(scene, column));
  const known = [[2, 257, 258, 259, 21], [6, 260, 261, 262, 61], [6, 263, 264, 265, 62]];
  assert.deepEqual([looks(), scene.people().map(isNew), scene.figures.opened], [known, [true, true, true], true]);
  const others = [other(1, somebody('childm2', { name: 'Somebody else', gear: { ...gearOf(PLATE), chosen: { people: 1, pairs: [2, 1] } } })), ...KIDS().slice(1)];
  await scene.settle(others);
  assert.deepEqual(looks(), known);
  await scene.settle(others, { zoom: 1 });
  assert.deepEqual(looks(), known);
});

test('children wait for their hair before the game begins, and show without it if it cannot be loaded', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const scene = start(undefined, YOUNG);
  scene.rules.waits = (name) => name.includes('hair');
  scene.show(place({ '0,0': somebody('childm2') }));
  const go = async () => { for (let i = 0; i < 30; i += 1) { scene.frame(); await pause(); } };
  await go();
  assert.equal(scene.figures.opened, false);
  [scene.rules.waits, scene.rules.fails] = [() => false, (name) => name.includes('hair')];
  await go();
  assert.deepEqual([scene.figures.opened, scene.people().map(isNew), coloursOf(scene, 0)], [true, [true], [2, 257, 258, 259]]);
});

test('without their files children and teens show the old picture', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const scene = start(undefined, { ...YOUNG, bodies: new Bodies(['child', 'teen'], () => Promise.reject(new Error('not in this test'))) });
  scene.show(place());
  for (let i = 0; i < 40; i += 1) { scene.frame(KIDS()); await pause(); }
  assert.deepEqual(scene.people().map(isOld), [true, true, true]);
});

test('a child that is said to strike just stands there, since it has no pictures of that', async () => {
  const scene = start(undefined, YOUNG);
  scene.show(place());
  await scene.settle(KIDS());
  const striking = [other(1, somebody('childm2', { name: 'Roy', flags: STRIKES }))];
  for (let i = 0; i < 10; i += 1) { scene.frame(striking); await pause(); }
  assert.deepEqual(scene.people().filter(({ tile }) => tile[0] === 2).map(isNew), [true]);
});

test('children take shorter steps, and run at a lower pace', async () => {
  const { go } = await walks(YOUNG, 'childm2');
  const slow = await go(0.5, 160);
  assert.ok(slow.length >= 16 && slow.length <= 17, `two rounds of eight pictures on 0.8 tiles, not ${slow.length}`);
  assert.deepEqual(kinds(await go(1.4, 150)), ['walk']);
  assert.deepEqual(kinds(await go(2, 100)), ['walk', 'run']);
  const quick = await go(2.5, 136);
  assert.ok(quick.length >= 24 && quick.length <= 25, `two rounds of twelve pictures on 3.4 tiles, not ${quick.length}`);
  assert.deepEqual(kinds(await go(0.6, 100)), ['run', 'walk']);
});

test('a child sits down in its only way, and stays so for as long as it sits', async () => {
  const scene = start(undefined, YOUNG);
  const roy = [KIDS()[0]!];
  scene.show(place());
  await scene.settle(roy);
  for (const ticks of [40, 900, 5000, 60_000]) {
    scene.own.seats = new Map([[1, sitting(ticks, 'Roy')]]);
    await scene.settle(roy);
    const [shown] = scene.people();
    assert.ok(libraryOf(shown!) > 4 * 2, `library ${libraryOf(shown!)}`);
    assert.deepEqual(coloursOf(scene, 2), [2, 257, 258, 259, 21]);
  }
  scene.own.seats = undefined;
  for (let i = 0; i < 20; i += 1) { scene.frame(roy, { passed: 50 }); await pause(); }
  assert.ok(libraryOf(scene.people()[0]!) <= 4 * 2);
});

test('an adult who becomes a child in the middle of a blow does not end the game', async () => {
  for (const flags of [STRIKES, 0]) {
    const scene = start(undefined, YOUNG);
    const as = (animation: string, flags: number) => [other(1, somebody(animation, { name: 'Roy', flags })), other(2, somebody('childf1', { name: 'Maria' }), 3, 3)];
    scene.show(place());
    await scene.settle(as('human_female', 0));
    for (let i = 0; i < 6; i += 1) { scene.frame(as('human_female', STRIKES)); await pause(); }
    for (let i = 0; i < 60; i += 1) { scene.frame(as('childm2', flags)); await pause(); }
    assert.deepEqual(coloursOf(scene, 2), [2, 257, 258, 259, 21]);
  }
});

for (const wrong of ['childm2', 'childf1'] as const) test(`a child with a body that the files do not have shows the old picture, on the feet and sitting, and the others are not harmed: ${wrong}`, async (context) => {
  context.mock.method(console, 'warn', () => {});
  const fixed = new Map(YOUNG.fixed);
  const { look } = fixed.get(wrong)!;
  fixed.set(wrong, { look: { ...look, variant: 'child_gown' } });
  const scene = start(undefined, { ...YOUNG, fixed });
  scene.show(place());
  const [bad, good] = wrong === 'childm2' ? [2, 3] : [3, 2];
  const shows = (column: number, is: (object: Any) => boolean) => is(scene.people().find(({ tile }) => tile[0] === column)!);
  for (const seats of [undefined, new Map([[1, sitting(40)], [2, sitting(40)]])]) {
    scene.own.seats = seats;
    for (let i = 0; i < 60; i += 1) { scene.frame(KIDS(), { passed: 100 }); await pause(); }
    assert.deepEqual([shows(bad, isOld), shows(good, isNew)], [true, true]);
  }
});

/** A rat that stands, and what the world shows of it: how many pictures, the first one's time, and which shows now. */
async function rats() {
  const scene = start(undefined, RATS);
  scene.show(place());
  const rat = (more: Partial<MapObject> & { flags?: number } = {}) => somebody('rat_b', more as Partial<MapObject>);
  // Each picture has to be made once.
  for (const deed of [{ flags: STRIKES }, { hurts: true }, { flags: MOVES }, {}]) await scene.settle([other(1, rat(deed))], { passed: 100 });
  const seen = () => {
    const { frames, phaseMillis = 0 } = scene.people()[0]!['animation'];
    let left = (scene.now() + phaseMillis) % frames.reduce((sum: number, { millis }: Any) => sum + millis, 0);
    return [frames.map(({ millis }: Any) => millis).join(), frames.findIndex(({ millis }: Any) => (left -= millis) < 0)];
  };
  return { ...scene, rat, seen };
}
const times = (action: keyof typeof RAT_ACTIONS) => RAT_ACTIONS[action].join();

test('a creature in the list shows as its figure in its own colours, and at its own pace', async () => {
  const { rat, seen, frame, people, composed } = await rats();
  assert.ok(isNew(people()[0]!));
  assert.deepEqual(composed.at(-1)!.layers[0]!.dyes!.map((dye) => dye?.color), [0xa96b18, 0x242424]);
  assert.equal(seen()[0], times('idle'));
  const calm = rat();
  frame([other(1, rat({ flags: STRIKES }))]);
  assert.deepEqual(seen(), [times('strike'), 0]);
  frame([other(1, calm)], { passed: 200 });
  assert.deepEqual(seen(), [times('strike'), 1]);
  frame([other(1, calm)], { passed: 180 });
  assert.equal(seen()[0], times('idle'));
});

test('one round of its steps leads as far as the list says', async () => {
  const { rat, frame, people } = await rats();
  const walker = rat({ flags: MOVES });
  const step = () => people()[0]!['animation'].phaseMillis === undefined ? people()[0]!['animation'].frames[0].frame.x : undefined;
  let [changes, last] = [0, undefined as number | undefined];
  // A round of 0.4 tiles has four pictures, so 1.2 tiles have twelve; with the steps of an adult these would be six.
  for (let at = 0; at <= 120; at += 1) {
    frame([other(1, walker, at / 100)], { passed: 30 });
    await pause();
    const now = step();
    if (now !== last && last !== undefined) changes += 1;
    last = now;
  }
  assert.ok(changes >= 11 && changes <= 13, `${changes} changes`);
});

test('a creature that is hit shows it once while it stands, but finishes its own blow first', async () => {
  const { rat, seen, frame } = await rats();
  const [calm, hit] = [rat(), rat({ hurts: true })];
  frame([other(1, hit)]);
  assert.deepEqual(seen(), [times('hurt'), 0]);
  frame([other(1, calm)], { passed: 250 });
  assert.deepEqual(seen(), [times('hurt'), 1]);
  frame([other(1, calm)], { passed: 60 });
  assert.equal(seen()[0], times('idle'));
  frame([other(1, rat({ flags: STRIKES }))]);
  frame([other(1, hit)], { passed: 100 });
  assert.equal(seen()[0], times('strike'));
  // On the way it walks on.
  frame([other(1, calm)], { passed: 1000 });
  frame([other(1, hit)]);
  assert.equal(seen()[0], times('hurt'));
  for (let step = 1; step <= 5; step += 1) {
    frame([other(1, hit, 2 + step / 10)]);
    await pause();
  }
  assert.equal(seen()[0], '1', 'one picture of its steps');
});

test('a creature that dies falls, stays down, and then goes', async () => {
  const { rat, seen, frame, people, world } = await rats();
  const { id } = people()[0]!;
  const dead = rat({ falls: true });
  // The first frame asks for the pictures, and the fall begins with them.
  for (let left = 50; left > 0 && seen()[0] !== times('fall'); left -= 1) {
    frame([other(1, dead)], { passed: 1 });
    await pause();
  }
  assert.deepEqual([seen(), people()[0]!.id], [[times('fall'), 0], id]);
  frame([other(1, dead)], { passed: 500 });
  assert.deepEqual(seen(), [times('fall'), 2]);
  for (const passed of [100, 400, 400]) {
    frame([other(1, dead)], { passed });
    assert.equal(people()[0]!['animation'].frames.length, 1, 'the last picture');
  }
  frame([]);
  for (let i = 0; i < 4; i += 1) frame([], { passed: 100 });
  assert.equal(world.get(id), undefined);
});

test('one that dies on its way falls where it was, and once it is out of the picture it does not come back', async () => {
  const { rat, seen, frame, people, show, world } = await rats();
  const [walker, dead] = [rat({ flags: MOVES }), rat({ falls: true })];
  for (let step = 1; step <= 5; step += 1) {
    frame([other(1, walker, 2 + step / 10)]);
    await pause();
  }
  const { id } = people()[0]!;
  for (let left = 50; left > 0 && seen()[0] !== times('fall'); left -= 1) {
    frame([other(1, dead, 2.5)], { passed: 1 });
    await pause();
  }
  assert.deepEqual([seen()[0], people()[0]!.id], [times('fall'), id], 'also right after a step');
  // Its level is out of the picture, and comes back while the source still tells of it.
  show(place({}, [1]));
  for (let i = 0; i < 4; i += 1) frame([other(1, dead, 2.5)], { passed: 100 });
  assert.equal(world.get(id), undefined);
  show(place());
  frame([other(1, dead, 2.5)]);
  assert.equal(people().length, 0);
});

test('what is left of a creature lies there as it fell: at once for whoever comes later, and as its old picture without files', async () => {
  const { rat, seen, frame, settle, people, world, show, scene } = await rats();
  const left = { falls: true, remains: 77 };
  await settle([other(1, rat()), other(2, rat(left), 4, 4)]);
  const lying = () => people().at(-1)!['animation'].frames;
  assert.equal(lying().length, 1, 'it does not fall again');
  frame([other(2, rat(left), 4, 4), { ...other(1, rat()), canBeAttacked: true }]);
  assert.deepEqual([...scene.living()].map(({ object }) => object.falls ?? false), [false, true], 'behind a wall it can be clicked, too, after those who fight');
  assert.ok(isNew(people().at(-1)!));
  // Whoever dies in sight falls first, and is then that.
  const dead = rat(left);
  for (let more = 50; more > 0 && seen()[0] !== times('fall'); more -= 1) {
    frame([other(1, dead)], { passed: 1 });
    await pause();
  }
  assert.equal(seen()[0], times('fall'));
  for (let i = 0; i < 30; i += 1) frame([other(1, dead)], { passed: 100 });
  assert.equal(people()[0]!['animation'].frames.length, 1);
  await settle([other(1, dead)], { zoom: 1 });
  assert.equal(people()[0]!['animation'].frames.length, 1, 'nor at another zoom');
  show(place());
  assert.ok(world.objects.size > 0);

  const without = start(undefined, { ...RATS, bodies: new Bodies(['man', 'woman', 'rat'], () => Promise.reject(new Error('none'))) });
  without.show(place());
  for (let i = 0; i < 8; i += 1) {
    without.frame([other(1, dead)], { passed: 200 });
    await pause();
  }
  assert.equal(without.people()[0]!['animation'].frames[0].texture.id, 77);
});

test('many creatures in a small store do not stop the game, and one that dies there lies as its old picture', async () => {
  const { show, frame, world } = start(5000, RATS);
  show(place());
  const many = (more: Partial<MapObject> = {}) => Array.from({ length: 9 }, (_, at) => other(at + 1, somebody('rat_b', { direction: 1 + at % 8, ...more }), at % 3, at >> 1));
  const run = async (others: readonly Figure[], frames: number) => {
    for (let i = 0; i < frames; i += 1) {
      frame(others, { passed: 50 });
      await pause();
    }
  };
  await run(many(), 30);
  await run(many({ falls: true, remains: 77 }), 140);
  const shown = [...world.objects.values()].filter((each) => each['rank'] === LIVING).map(({ animation }) => animation.frames);
  assert.equal(shown.length, 9);
  for (const frames of shown) assert.ok(frames[0].texture.id === 77 || frames.length === 1 || frames.length === RAT_ACTIONS.fall.length, `${frames.length} pictures of ${frames[0].texture.id}`);
  assert.ok(shown.some((frames) => frames[0].texture.id === 77), 'not all find room');
});

test('a blow that is over does not begin again while the next picture is on its way', async () => {
  const { show, settle, frame, people } = start(undefined, RATS);
  show(place());
  await settle([other(1, somebody('rat_b', { flags: STRIKES }))]);
  // Nobody has seen it being hit from here.
  for (let i = 0; i < 12; i += 1) frame([other(1, somebody('rat_b'))], { passed: 100 });
  await settle([other(1, somebody('rat_b', { flags: STRIKES }))], { passed: 1 });
  const lengths: number[] = [];
  for (let i = 0; i < 8; i += 1) {
    frame([other(1, somebody('rat_b', { hurts: true }))], { passed: 400 });
    lengths.push(people()[0]!['animation'].frames.length);
  }
  assert.ok(lengths.every((length) => length !== RAT_ACTIONS.strike.length), lengths.join());
});

test('without pictures of that whoever dies is gone at once, and nobody appears dead', async () => {
  const { show, settle, frame, people, rat } = await rats();
  show(place());
  frame([other(2, rat({ falls: true }))]);
  assert.ok(!people().some((each) => each['animation'].frames.length === RAT_ACTIONS.fall.length));
  await settle([other(3, somebody('guard'))]);
  frame([other(3, somebody('guard', { falls: true }))]);
  for (let i = 0; i < 4; i += 1) frame([other(3, somebody('guard', { falls: true }))], { passed: 100 });
  assert.equal(people().length, 0);
});

test('creatures never sit, and people have files of their own for that', async () => {
  const { rat, settle, own, seen, figures } = await rats();
  own.seats = new Map([[1, { name: 'rat', began: 0, seated: 10, tick: 100 }]]);
  await settle([other(1, rat())]);
  assert.equal(seen()[0], times('idle'));
  assert.equal(figures.seats('fine', figures.fixed('rat_b')!), false);
  assert.deepEqual([figures.isCreature('rat'), figures.isCreature('man')], [true, false]);
});

test('a grown person of the world is dressed as the list says, whatever they are called and whatever a server says they wear', async () => {
  const scene = start(undefined, ADULTS);
  const said: readonly Partial<MapObject>[] = [{}, { name: 'Borin' }, { name: 'Ingrid', gear: gearOf(['body', 'dress.1'], ['weapon', 'axe.1']) }];
  scene.show(place());
  await scene.settle(said.map((more, at) => other(at + 1, somebody('guard', more), 2 + at)));
  const guard = coloursOf(scene, 2);
  // The skin, the hair and the clothes of the list, over a plain shirt that is the same for all.
  assert.deepEqual([...guard].sort((a, b) => a - b), [0xf8dfd0, 0xc4203a, COLOURS.steel, COLOURS.blue, COLOURS.bronze, lookOf(ADULTS.outfits, 'man', '').parts!.find(({ shape }) => shape === 'shirt')!.dyes![0]!].sort((a, b) => a - b));
  assert.deepEqual([coloursOf(scene, 3), coloursOf(scene, 4)], [guard, guard]);
  scene.frame([other(1, somebody('guard', { shoots: true }))]);
  await scene.settle([other(1, somebody('guard', { shoots: true }))]);
  assert.ok(coloursOf(scene, 2).includes(COLOURS.gold) && !coloursOf(scene, 2).includes(COLOURS.bronze), 'the bow instead of the spear');
});

test('such a person strikes, is hit, falls and stays down, and lies there for whoever comes later', async () => {
  const { show, settle, frame, people } = start(undefined, ADULTS);
  show(place());
  const guard = (more: Partial<MapObject> & { flags?: number } = {}) => [other(1, somebody('guard', more))];
  const count = () => people()[0]!['animation'].frames.length;
  const until = async (pictures: number, others: readonly Figure[]) => {
    for (let left = 50; left > 0 && count() !== pictures; left -= 1) { frame(others, { passed: 1 }); await pause(); }
    assert.equal(count(), pictures);
  };
  await settle(guard());
  await until(8, guard({ flags: STRIKES }));
  await settle(guard(), { passed: 200 });
  await until(HURTS, guard({ hurts: true }));
  await settle(guard(), { passed: 200 });
  await until(FALLS, guard({ falls: true }));
  for (let i = 0; i < 10; i += 1) frame(guard({ falls: true, remains: 77 }), { passed: 100 });
  assert.equal(count(), 1, 'the last picture');
  await settle([other(2, somebody('guard', { falls: true, remains: 77 }))]);
  assert.ok(isNew(people().at(-1)!) && people().at(-1)!['animation'].frames.length === 1);
});

test('the page dresses the grown people of the list, and a mistake in one list harms no other', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const answers: Record<string, unknown> = { outfits: OUTFITS, bodies: BODIES_FILE, looks: LOOKS_FILE, choices: CHOICES_FILE, people: ADULTS_FILE };
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    const found = answers[/figures\/(.*)\.json$/.exec(url)![1]!];
    return found ? Response.json(found) : new Response('', { status: 404 });
  });
  const adults = async () => (await figureFiles('https://play.test/'))!.adults;
  assert.deepEqual((await adults())!.get('guard')!.shows!.body, 'man');
  answers['people'] = { ...ADULTS_FILE, people: PEOPLE_FILE.people, adults: 3 };
  answers['outfits'] = NAMED_OUTFITS;
  answers['bodies'] = YOUNG_BODIES_FILE;
  const files = (await figureFiles('https://play.test/'))!;
  assert.deepEqual([files.adults!.size, files.fixed!.size], [0, 3], 'a mistake among them does not harm the children');
  delete answers['choices'];
  answers['people'] = ADULTS_FILE;
  assert.deepEqual((await adults())!.get('guard'), { image: 'man.1' });
});

test('such a person who is killed while sitting does not get up to fall', async () => {
  const { show, settle, frame, people, own } = start(undefined, ADULTS);
  show(place());
  // The files of what they do on their feet are there first.
  for (const more of [{}, { falls: true }]) await settle([other(5, somebody('guard', more), 5, 5)]);
  own.seats = new Map([[1, sitting(200)]]);
  await settle([other(1, somebody('guard'))]);
  const one = () => people().find(({ tile }) => tile[0] === 2)!;
  const sat = libraryOf(one());
  assert.ok(sat > 4, `library ${sat}`);
  own.seats = undefined;
  const dead = [other(1, somebody('guard', { falls: true }))];
  for (let i = 0; i < 40; i += 1) { frame(dead, { passed: 5 }); await pause(); if (i > 2) assert.notEqual(libraryOf(one()), sat, `frame ${i}`); }
  assert.equal(one()['animation'].frames.length, FALLS);
});

test('a window shows a grown person of the world as the world does, whatever they are called', async () => {
  const { figures, composed } = start(undefined, ADULTS);
  const poses = new Poses();
  const scene = { sprite: () => scene };
  const renderer = { width: 200, height: 200, scene: () => scene, submit: () => undefined, readFrame: () => new Promise(() => {}) } as unknown as TilewrightRenderer;
  poses.add({} as HTMLCanvasElement, { animation: 'guard', name: 'Ingrid', gear: gearOf(['body', 'dress.1']) }, 4);
  for (let i = 0; i < 30; i += 1) { figures.work('fine', true); void poses.draw(renderer, figures); await pause(); }
  const seen = new Set(composed.flatMap(({ layers }) => layers.flatMap(({ dyes }) => (dyes ?? []).flatMap((dye) => (dye ? [dye.color] : [])))));
  assert.deepEqual([COLOURS.steel, COLOURS.bronze, 0xc4203a].map((colour) => seen.has(colour)), [true, true, true]);
  assert.equal(seen.has(COLOURS.gold) || seen.has(COLOURS.silver), false);
});

/** What somebody shows in so many frames of 10 ms: how many pictures it has, each time that changes. */
async function caster(files: typeof FILES, wears?: Gear) {
  const scene = start(undefined, files);
  scene.show(place(INGO()));
  const go = async (count: number, more: Partial<MapObject> = {}, flags = 0) => {
    const all: number[] = [];
    for (let i = 0; i < count; i += 1) {
      scene.frame([other(1, somebody('human_male', { name: 'Ingo', animated: { speed: 1, direction: 3, flags, state: 0 }, ...(wears && { gear: wears }), ...more }))], { passed: 10 });
      const { animation } = scene.people().find(({ tile, alpha }: Any) => tile[0] !== 0 && alpha !== 0)!;
      if (all.at(-1) !== animation.frames.length) all.push(animation.frames.length);
      await pause();
    }
    return all;
  };
  await go(60);
  return { ...scene, go };
}

test('each spell shows once, from its first picture on, and is no blow', async () => {
  const { go } = await caster(CASTING);
  await go(30, { casts: 1 }, STRIKES);
  await go(80);
  assert.deepEqual(await go(90, { casts: 2 }, STRIKES), [CASTS, 4], 'also if it is said for longer');
  assert.deepEqual([(await go(30, { casts: 3 }, STRIKES))[0], await go(50)], [CASTS, [CASTS, 4]], 'it is finished');
  assert.deepEqual(await go(65, { casts: 4 }, STRIKES), [CASTS, 4]);
  assert.equal((await go(20, { casts: 5 }, STRIKES))[0], CASTS, 'and the next one follows');
  await go(80);
  assert.equal((await go(20, {}, STRIKES)).at(-1), 8, 'a blow');
});

test('somebody who gets a body without pictures to cast in the middle of a spell just stands', async () => {
  const { go } = await caster(CASTING);
  await go(30, { casts: 1 }, STRIKES);
  await go(80);
  assert.deepEqual(await go(10, { casts: 2 }, STRIKES), [CASTS]);
  assert.equal((await go(80, { face: NAMES.indexOf('human_female') })).at(-1), 4);
});

test('whoever has no pictures to cast strikes instead', async () => {
  const { go } = await caster(FILES);
  await go(80, { casts: 1 }, STRIKES);
  await go(80);
  assert.equal((await go(30, { casts: 2 }, STRIKES))[0], 8);
});

test('the own character has the pictures for its first spell there as soon as it knows one', async () => {
  const cast = async (casts?: number) => {
    const { show, settle, frame, people } = start(undefined, CASTING);
    const own = (more: Partial<MapObject> = {}) => show(place(INGO(more)));
    own(casts === undefined ? {} : { casts });
    await settle();
    own({ casts: 7, animated: { speed: 1, direction: 3, flags: STRIKES, state: 0 } });
    frame(undefined, { passed: 10 });
    frame(undefined, { passed: 10 });
    return people().map(({ animation }: Any) => animation.frames.length);
  };
  assert.deepEqual([await cast(0), await cast()], [[CASTS], [4]]);
});

test('whoever casts has nothing to fight with in the hand, but keeps the shield', async () => {
  const seen = async (...worn: Parameters<typeof gearOf>) => {
    const { go, people, composed } = await caster(CASTING, gearOf(...worn));
    const layers = () => composed.find(({ id }: Any) => id === people().find(({ tile, alpha }: Any) => tile[0] !== 0 && alpha !== 0)!['animation'].frames[0].texture.id)!.layers.length;
    const before = layers();
    await go(40, { casts: 1 }, STRIKES);
    await go(80);
    const shows = await go(20, { casts: 2 }, STRIKES);
    const during = layers();
    await go(80);
    return [shows[0], before - during, before - layers()];
  };
  assert.deepEqual(await seen(['weapon', 'axe.1']), [CASTS, 1, 0]);
  assert.deepEqual(await seen(['shield', 'buckler.1']), [CASTS, 0, 0]);
});
