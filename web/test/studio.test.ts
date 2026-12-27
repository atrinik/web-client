import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { TilewrightRenderer } from '@seraphinastudios/tilewright-render';
import type { Model } from '../src/play/dyeing.ts';
import { readChoices } from '../src/assets/choices.ts';
import { Studio } from '../src/posing.ts';
import { bodiesOf, BODY_FILES, CHOICES_FILE, FILES, SHEET } from './fake-figures.ts';

const INGO: Model = { body: 'man', name: 'Ingo', gear: { parts: [], conditions: [] }, shoots: false };

/** A studio in a page that draws a frame every millisecond. */
function studio(t: TestContext) {
  const told: string[] = [];
  const renderer = { width: 80, height: 104, alive: true, frames: 0, reads: 0, fails: false, waits: undefined as Promise<void> | undefined };
  const scene = { sprite: () => scene };
  const made = {
    ...renderer, maximumTextureSide: 8192, resize: () => undefined, uploadTexture: ({ id }: { id: number }) => ({ id }), composeTexture: ({ id }: { id: number }) => ({ id }), removeTexture: () => true,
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
  const painted = { times: 0 };
  const canvas = { getContext: () => ({ putImageData: () => { painted.times += 1; } }) } as unknown as HTMLCanvasElement;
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

test('a studio tells what somebody really looks like, so without hair that cannot be loaded', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const gone = () => Promise.reject(new Error('gone'));
  const junk = async () => new Response('something else', { headers: { 'content-type': 'image/png' } });
  // The cloak stands for hair of its own. With `parted` the plain hair has its pictures, and those are of a style as well.
  const parted = (body: 'man' | 'woman') => {
    const of = (size: 'fine' | 'half') => { const file = BODY_FILES[body][size] as { shapes: Record<string, object> }; const hair = { ...file.shapes['cloak'], place: 'hair' }; return { ...file, shapes: { ...file.shapes, hair, hair_parted: hair } }; };
    return { fine: of('fine'), half: of('half') };
  };
  const bodies = bodiesOf({ man: parted('man'), woman: parted('woman') });
  for (const [shape, answer] of [['cloak', gone], ['cloak', junk], ['hair_parted', gone]] as const) {
    const { one, canvas, until } = studio(t);
    let fails = true;
    globalThis.fetch = async (address) => (fails && String(address).includes('.cloak.') ? answer() : new Response(SHEET));
    const list = structuredClone(CHOICES_FILE) as any;
    list.options[3].values[0].shape = shape;
    await one.open({ ...FILES, ...(shape === 'hair_parted' && { bodies }), choices: readChoices(list, FILES.bodies.names) });
    const seen: boolean[] = [];
    one.pose(canvas, { ...INGO, gear: { ...INGO.gear, chosen: { people: 1, pairs: [4, 1] } } }, 4, ({ parts }) => seen.push(parts!.some((part) => part.shape === shape)));
    await until(`a picture without ${shape}`, () => seen.length > 0);
    assert.ok(!seen.includes(true), `${shape} is not there`);
    fails = false;
    // It is asked for again after five seconds. For plain hair the library does that, but only for a figure that is still to be drawn, so when the style is picked again.
    if (answer !== junk) { one.close(); continue; }
    await until('the right one', () => seen.at(-1) === true, 9000);
    one.close();
  }
});
