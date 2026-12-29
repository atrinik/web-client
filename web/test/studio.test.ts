import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { TilewrightRenderer } from '@seraphinastudios/tilewright-render';
import type { Model } from '../src/play/dyeing.ts';
import { readChoices } from '../src/assets/choices.ts';
import type { Figures } from '../src/assets/figures.ts';
import { partsOf, type Gear } from '../src/assets/looks.ts';
import { Poses, Studio } from '../src/posing.ts';
import { until } from './until.ts';
import { bodiesOf, BODY_FILES, CHOICES_FILE, fakeFigures, FILES, SHEET, YOUNG } from './fake-figures.ts';

const PLATES: Gear = { parts: partsOf(FILES.looks!, 'body', 'plate_mail.1'), conditions: [] };
const INGO: Model = { body: 'man', name: 'Ingo', gear: { parts: [], conditions: [] }, shoots: false };

/** A studio in a page that draws a frame every millisecond. */
function studio(t: TestContext) {
  const told: string[] = [];
  const renderer = { width: 80, height: 104, alive: true, frames: 0, reads: 0, fails: false, waits: undefined as Promise<void> | undefined };
  /** How many layers each picture has, and which one the canvas gets. */
  const [layers, shows] = [new Map<number, number>(), { layers: 0 }];
  const scene = { sprite: ({ texture }: { texture: { id: number } }) => { shows.layers = layers.get(texture.id)!; return scene; } };
  const made = {
    ...renderer, maximumTextureSide: 8192, resize: () => undefined, uploadTexture: ({ id }: { id: number }) => ({ id }), composeTexture: ({ id, layers: { length } }: { id: number; layers: readonly unknown[] }) => { layers.set(id, length); return { id }; }, removeTexture: () => true,
    destroy: () => { assert.ok(renderer.alive, 'once only'); renderer.alive = false; }, scene: () => scene, submit: () => undefined,
    readFrame: async () => {
      renderer.reads += 1;
      await renderer.waits;
      if (renderer.fails) throw new Error('the context is lost');
      return { width: 80, height: 104, rgba: new Uint8Array(80 * 104 * 4) };
    },
  };
  const before = { ...globalThis };
  const put = (name: string, value: unknown) => {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => { if (old) Object.defineProperty(globalThis, name, old); else delete (before as Record<string, unknown>)[name]; });
  };
  put('requestAnimationFrame', (draw: () => void) => { renderer.frames += 1; return setTimeout(draw, 1); });
  put('cancelAnimationFrame', (frame: ReturnType<typeof setTimeout>) => clearTimeout(frame));
  put('fetch', async () => new Response(SHEET));
  put('ImageData', class { });
  let arrives = Promise.resolve();
  const one = new Studio({ ready: () => told.push('ready'), failed: () => told.push('failed') }, async () => { await arrives; if (renderer.fails) throw new Error('no WebGL'); return made as unknown as TilewrightRenderer; });
  t.after(() => one.close());
  const painted = { times: 0, layers: 0 };
  const canvas = { getContext: () => ({ putImageData: () => { painted.times += 1; painted.layers = shows.layers; } }) } as unknown as HTMLCanvasElement;
  const until = async (what: string, holds: () => boolean, tries = 2000) => { for (let i = 0; !holds(); i += 1) { assert.ok(i < tries, what); await new Promise((done) => setTimeout(done, 1)); } };
  return { one, told, renderer, painted, canvas, until, late: (promise: Promise<void>) => { arrives = promise; } };
}

test('a studio draws whoever is asked for once, and rests until there is somebody else', async (t) => {
  const { one, told, renderer, painted, canvas, until } = studio(t);
  await one.open(FILES);
  assert.deepEqual(told, ['ready']);
  one.pose(canvas, INGO, 4);
  await until('a picture', () => painted.times === 1);
  await new Promise((done) => setTimeout(done, 20));
  const { frames } = renderer;
  await new Promise((done) => setTimeout(done, 100));
  assert.ok(renderer.frames - frames <= 1, 'it rests');
  one.pose(canvas, INGO, 6);
  await until('the other side', () => painted.times === 2);
  one.close();
  assert.equal(renderer.alive, false);
});

test('a studio that breaks says so once and gives its renderer back', async (t) => {
  const { one, told, renderer, painted, canvas, until } = studio(t);
  await one.open(FILES);
  renderer.fails = true;
  one.pose(canvas, INGO, 4);
  await until('the end', () => told.length === 2);
  assert.deepEqual([told, renderer.alive, painted.times], [['ready', 'failed'], false, 0]);
  one.close();
});

test('a studio that cannot open says so', async (t) => {
  const { one, told, renderer } = studio(t);
  renderer.fails = true;
  await one.open(FILES);
  assert.deepEqual(told, ['failed']);
});

test('nobody hears of a studio that was closed while it opened or drew', async (t) => {
  for (const fails of [false, true]) {
    const { one, told, renderer, late } = studio(t);
    let arrive = () => {};
    late(new Promise((done) => { arrive = done; }));
    const opening = one.open(FILES);
    one.close();
    renderer.fails = fails;
    arrive();
    await opening;
    assert.deepEqual([told, renderer.alive], [[], fails], 'and none is left over');
  }
  const { one, told, renderer, painted, canvas, until } = studio(t);
  let read = () => {};
  renderer.waits = new Promise((done) => { read = done; });
  await one.open(FILES);
  const end = one.pose(canvas, INGO, 4);
  await until('a frame', () => renderer.reads === 1);
  end();
  one.close();
  renderer.fails = true;
  read();
  await new Promise((done) => setTimeout(done, 5));
  assert.deepEqual([told, painted.times], [['ready'], 0]);
});

/** Bodies whose plain hair has the pictures of the cloak, and those are of a style as well. */
const PARTED = (() => {
  const parted = (body: 'man' | 'woman') => {
    const of = (size: 'fine' | 'half') => { const file = BODY_FILES[body][size] as { shapes: Record<string, object> }; const hair = { ...file.shapes['cloak'], place: 'hair' }; return { ...file, shapes: { ...file.shapes, hair, hair_parted: hair } }; };
    return { fine: of('fine'), half: of('half') };
  };
  return bodiesOf({ man: parted('man'), woman: parted('woman') });
})();

test('a studio tells what somebody really looks like, so without hair that cannot be loaded', async (t) => {
  t.mock.method(console, 'warn', () => {});
  // The cloak stands for hair of its own.
  const gone = () => Promise.reject(new Error('gone'));
  const junk = async () => new Response('something else', { headers: { 'content-type': 'image/png' } });
  for (const [shape, answer] of [['cloak', gone], ['cloak', junk], ['hair_parted', gone]] as const) {
    const { one, canvas, until } = studio(t);
    let fails = true;
    globalThis.fetch = async (address) => (fails && String(address).includes('.cloak.') ? answer() : new Response(SHEET));
    const list = structuredClone(CHOICES_FILE) as any;
    list.options[3].values[0].shape = shape;
    await one.open({ ...FILES, ...(shape === 'hair_parted' && { bodies: PARTED }), choices: readChoices(list, FILES.bodies.names) });
    const seen: boolean[] = [];
    one.pose(canvas, { ...INGO, gear: { ...INGO.gear, chosen: { people: 1, pairs: [4, 1] } } }, 4, ({ parts }) => seen.push(parts!.some((part) => part.shape === shape)));
    await until(`a picture without ${shape}`, () => seen.length > 0);
    assert.ok(!seen.includes(true), `${shape} is not there`);
    fails = false;
    // It is asked for again after five seconds. The next test is about plain hair.
    if (answer !== junk) { one.close(); continue; }
    await until('the right one', () => seen.at(-1) === true, 9000);
    one.close();
  }
});

test('hair that could not be loaded is said to be there only once it is in the picture', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let [ahead, fails] = [0, true];
  const now = performance.now.bind(performance);
  t.mock.method(performance, 'now', () => now() + ahead);
  const list = structuredClone(CHOICES_FILE) as any;
  list.options[3].values[0].shape = 'hair_parted';
  // The window is open all the time, opens again right after, or opens when it is time to ask for the hair again.
  for (const opens of ['before', 'soon', 'later'] as const) {
    const { one, painted, canvas, until } = studio(t);
    fails = true;
    globalThis.fetch = async (address) => (fails && String(address).includes('.cloak.') ? new Response('', { status: 503 }) : new Response(SHEET));
    await one.open({ ...FILES, bodies: PARTED, choices: readChoices(list, FILES.bodies.names) });
    /** Whether the hair was said to be there each time, and how many layers the canvas had then. */
    const heard = (...pairs: number[]) => {
      const told: (readonly [boolean, number])[] = [];
      return { told, end: one.pose(canvas, { ...INGO, gear: { ...INGO.gear, chosen: { people: 1, pairs } } }, 4, ({ parts }) => told.push([parts!.some(({ shape }) => shape === 'hair_parted'), painted.layers])) };
    };
    const first = opens === 'later' ? heard() : heard(4, 1);
    await until('a picture', () => first.told.length > 0);
    const [[isThere, bald]] = first.told as [readonly [boolean, number]];
    assert.equal(isThere, false);
    fails = false;
    const { length } = first.told;
    if (opens !== 'before') first.end();
    if (opens === 'later') ahead += 5200;
    const { told } = opens === 'before' ? first : heard(4, 1);
    if (opens === 'soon') await until('the first word', () => told.length > 0);
    if (opens !== 'later') ahead += 5200;
    await until('the hair', () => told.at(-1)?.[0] === true);
    assert.deepEqual(told.filter(([is]) => is), [[true, bald + 1]], opens);
    if (opens !== 'before') assert.equal(first.told.length, length, 'a window that is closed hears nothing');
    one.close();
  }
});

/** Figures that do as they are told, and a renderer that counts what it draws. */
function sitting() {
  const texture = { id: 1 };
  const rules = { fails: false, missing: [] as string[], lacking: [] as string[], version: 1, drawn: 0, texture };
  const figures = {
    get version() { return rules.version; }, look: (body: string) => ({ body, parts: [{ shape: 'hair_long' }] }), dressed: (_: string, look: object) => look, lacking: async () => new Set(rules.lacking),
    wear: (_: string, look: object) => {
      if (rules.fails) throw new Error('too many layers');
      return { look, wardrobe: { library: {} }, figure: { strip: (_: string, facing: number) => ({ facing, missing: rules.missing, texture: rules.texture, animation: { frames: [{ texture: rules.texture, frame: { width: 1, height: 1 }, pivot: [0, 0] }] } }) } };
    },
  } as unknown as Figures;
  const scene = { sprite: () => scene };
  const renderer = { width: 80, height: 104, scene: () => scene, submit: () => undefined, render: () => { rules.drawn += 1; return true; } } as unknown as TilewrightRenderer;
  const poses = new Poses();
  const canvas = () => ({ getContext: () => ({ drawImage: () => undefined }) }) as unknown as HTMLCanvasElement;
  const draw = async (times = 1) => { for (let i = 0; i < times; i += 1) { poses.draw(renderer, figures, canvas()); await Promise.resolve(); } };
  return { rules, figures, poses, canvas, draw };
}

test('one is drawn at a time, and nobody again without another picture', async () => {
  const { rules, poses, canvas, draw } = sitting();
  for (let i = 0; i < 3; i += 1) poses.add(canvas(), INGO, 4);
  const drawn: number[] = [];
  for (let i = 0; i < 5; i += 1) { await draw(); drawn.push(rules.drawn); }
  assert.deepEqual(drawn, [1, 2, 3, 3, 3]);
  rules.texture = { id: 2 };
  await draw(5);
  assert.equal(rules.drawn, 6);
});

test('what is loaded but not in the picture yet is not said to be there, however long that takes', async () => {
  const { rules, figures, poses, canvas, draw } = sitting();
  const told: boolean[] = [];
  poses.add(canvas(), INGO, 4, ({ parts }) => told.push(parts!.length > 0));
  await draw();
  assert.deepEqual([told, poses.isDone(figures)], [[], true], 'what is loaded is not known yet');
  rules.missing = ['hair_long'];
  await draw(300);
  assert.deepEqual([told, poses.isDone(figures)], [[false], true]);
  [rules.missing, rules.texture] = [[], { id: 2 }];
  await draw(5);
  assert.deepEqual([told, rules.drawn], [[false, true], 2]);
});

test('what the picture has but another movement lacks is not said to be there, until it can be loaded', async (t) => {
  const { rules, poses, canvas, draw } = sitting();
  const now = performance.now.bind(performance);
  let ahead = 0;
  t.mock.method(performance, 'now', () => now() + ahead);
  const told: boolean[] = [];
  rules.lacking = ['hair_long'];
  poses.add(canvas(), INGO, 4, ({ parts }) => told.push(parts!.length > 0));
  await draw(10);
  assert.deepEqual(told, [false]);
  rules.lacking = [];
  await draw(10);
  assert.deepEqual(told, [false], 'asked again too soon');
  ahead = 6000;
  await draw(10);
  assert.deepEqual([told, rules.drawn], [[false, true], 1]);
});

test('somebody who cannot be drawn is tried again once something has changed', async (t) => {
  const { mock } = t.mock.method(console, 'warn', () => {});
  const { rules, poses, canvas, draw } = sitting();
  rules.fails = true;
  poses.add(canvas(), INGO, 4);
  await draw(20);
  assert.equal(mock.callCount(), 1);
  [rules.fails, rules.version] = [false, 2];
  await draw();
  assert.equal(rules.drawn, 1);
});

test('somebody of the world looks as there: by name, choices, gear or their own fixed look; without a figure they wait for nothing', async (t) => {
  const { figures } = fakeFigures(undefined, { ...YOUNG, choices: readChoices(CHOICES_FILE, FILES.bodies.names) });
  t.after(() => figures.destroy());
  const wear = t.mock.method(figures, 'wear');
  const renderer = { width: 80, height: 104 } as TilewrightRenderer;
  const looks = (who: Parameters<Poses['add']>[1]) => {
    const poses = new Poses();
    poses.add({} as HTMLCanvasElement, who, 4);
    const before = wear.mock.callCount();
    poses.draw(renderer, figures, {} as HTMLCanvasElement);
    assert.ok(wear.mock.callCount() > before || poses.isDone(figures), 'nobody waits for a figure that there is not');
    return wear.mock.callCount() > before ? wear.mock.calls.at(-1)!.arguments[1] : undefined;
  };
  const ingo = { name: 'Ingo', animation: 'human_male' };
  // Its places are known once the file of the body is there.
  looks(ingo);
  await until(() => figures.dressed('fine', figures.look('man', 'Ingo'), PLATES, false) !== figures.look('man', 'Ingo'), 'the places of the body');
  assert.equal(looks(ingo), figures.look('man', 'Ingo'));
  assert.notDeepEqual(looks(ingo), looks({ ...ingo, name: 'Ada' }));
  const chosen = { people: 1, pairs: [1, 2, 2, 2] };
  assert.equal(looks({ ...ingo, gear: { parts: [], conditions: [], chosen } }), figures.look('woman', 'Ingo', chosen));
  assert.notEqual(figures.look('woman', 'Ingo', chosen), figures.look('woman', 'Ingo'));
  assert.equal(looks({ ...ingo, gear: PLATES }), figures.dressed('fine', figures.look('man', 'Ingo'), PLATES, false));
  const dressed = t.mock.method(figures, 'dressed');
  assert.equal(looks({ name: 'Roy', animation: 'childm2', gear: PLATES }), figures.fixed('childm2'));
  assert.equal(dressed.mock.callCount(), 0, 'gear never shows on a fixed look');
  assert.equal(looks({ name: 'Ingo', animation: 'guard' }), undefined);
});

test('after the renderer was lost everybody is drawn again with the next one, also where nothing seems to have changed', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { rules, poses, canvas, draw } = sitting();
  for (let i = 0; i < 2; i += 1) poses.add(canvas(), INGO, 4);
  await draw(5);
  assert.equal(rules.drawn, 2);
  poses.renew();
  await draw(5);
  assert.equal(rules.drawn, 4);
  // One that failed with the renderer that was lost.
  [rules.fails, rules.version] = [true, 2];
  await draw(2);
  rules.fails = false;
  poses.renew();
  await draw(5);
  assert.equal(rules.drawn, 6);
});
