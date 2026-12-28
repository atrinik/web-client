import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Library } from '../src/assets/library.ts';
import { Renderers, type Backend } from '../src/renderer.ts';
import { differs, filesOf, Version } from '../src/net/version.ts';
import { until } from './until.ts';

const page = (script: string, style = 'index-S1.css') =>
  `<script type="module" crossorigin src="/assets/${script}"></script><link rel="stylesheet" crossorigin href="/assets/${style}">`;

test('another script or style is another version, and a page of something else is none', () => {
  const own = filesOf(page('index-A_1.js'));
  assert.deepEqual(own, ['/assets/index-A_1.js', '/assets/index-S1.css']);
  assert.equal(differs(own, page('index-A_1.js')), false);
  assert.equal(differs(own, page('index-B2.js')), true);
  assert.equal(differs(own, page('index-A_1.js', 'index-S2.css')), true);
  assert.deepEqual(filesOf(`${page('index-A_1.js')}<script src="chrome-extension://abc/assets/inject-1.js"></script>`), own, 'an extension adds its own');
  assert.equal(differs(own, '<h1>Welcome to the hotel</h1>'), false);
});

test('a version asks no more than it should, forgives failures and stays out of date', async () => {
  let [now, asked, html] = [0, 0, page('index-A.js')];
  const version = new Version(page('index-A.js'), async () => {
    asked += 1;
    if (html === '') throw new Error('offline');
    return html;
  }, () => now);
  await version.check();
  assert.deepEqual([asked, version.outdated.value], [1, false]);
  await version.check();
  assert.equal(asked, 1, 'a moment later');
  now += 30_000;
  await version.check(60_000);
  assert.equal(asked, 1, 'sooner than wanted');
  html = '';
  await version.check();
  assert.deepEqual([asked, version.outdated.value], [2, false]);
  [now, html] = [now + 30_000, page('index-B.js')];
  await version.check();
  assert.deepEqual([asked, version.outdated.value], [3, true]);
  now += 1e6;
  await version.check();
  assert.equal(asked, 3, 'the answer is known');
});

test('a page in development asks nothing', async () => {
  const version = new Version('<script type="module" src="/src/main.tsx"></script>', () => assert.fail('asked'), () => 0);
  await version.check();
  version.expire();
  assert.equal(version.outdated.value, false);
});

test('a file that is gone from the site makes the page out of date, whatever scripts the site names', () => {
  const version = new Version(page('index-A.js'), async () => page('index-A.js'), () => 0);
  version.expire();
  assert.equal(version.outdated.value, true);
});

test('the faces of an atlas that is gone come from the server', async () => {
  const asked: number[] = [];
  const client = { face: (face: number) => { asked.push(face); return Promise.reject(new Error('not in this test')); } };
  const faces = ['a.101', 'b.101', 'c.101'].map((name, crc) => ({ name, size: 1, crc }));
  const index = {
    schema: 'atrinik-web-art-v1', atlases: ['there.png', 'gone.png'].map((file) => ({ file, width: 9, height: 9 })),
    faces: { 'a.101': [0, 0, 0, 0, 9, 9], 'b.101': [1, 1, 0, 0, 9, 9], 'c.101': [2, 1, 0, 0, 9, 9] },
  } as const;
  const loaded: string[] = [];
  const library = new Library(client as never, faces, [], index, async (url) => {
    loaded.push(url);
    if (url.includes('gone')) throw new Error('404');
    return `blob:${url}`;
  });
  for (const face of [0, 1, 2]) assert.equal(library.picture(face), undefined);
  await new Promise(setImmediate);
  assert.deepEqual(loaded, ['art/there.png', 'art/gone.png']);
  assert.equal(library.picture(0)?.url, 'blob:art/there.png');
  assert.deepEqual([library.picture(1), library.picture(2), asked], [undefined, undefined, [1, 2]]);
});

test('the copies of the art are given back, also one that comes late', async (t) => {
  const revoked: string[] = [];
  t.mock.method(URL, 'revokeObjectURL', (url: string) => { revoked.push(url); });
  const faces = ['a.101', 'b.101'].map((name, crc) => ({ name, size: 1, crc }));
  const atlases = ['1.png', '2.png'].map((file) => ({ file, width: 9, height: 9 }));
  let late = (_: string) => {};
  const library = new Library({} as never, faces, [], { schema: '', atlases, faces: { 'a.101': [0, 0, 0, 0, 9, 9], 'b.101': [1, 1, 0, 0, 9, 9] } },
    (url) => (url.includes('1') ? Promise.resolve('blob:1') : new Promise((done) => (late = done))));
  library.picture(0);
  library.picture(1);
  await new Promise(setImmediate);
  library.release();
  assert.deepEqual(revoked, ['blob:1']);
  late('blob:2');
  await new Promise(setImmediate);
  assert.deepEqual(revoked, ['blob:1', 'blob:2']);
});

/** A site with a renderer for each way to draw, of which those once loaded stay. */
function site(automatic: Backend) {
  const state = { automatic, gone: false, destroyed: 0 };
  const loaded = new Set<Backend>();
  const renderers = new Renderers(async (_, options) => {
    const backend = options.backend ?? state.automatic;
    await new Promise(setImmediate);
    if (state.gone && !loaded.has(backend)) throw new Error(`no ${backend}`);
    loaded.add(backend);
    return { backend, destroy: () => { state.destroyed += 1; } };
  });
  const canvas = {} as HTMLCanvasElement;
  return { state, prepare: (backend?: Backend) => renderers.prepare(() => canvas, backend), create: async (backend?: Backend) => (await renderers.create(() => canvas, backend)).backend };
}

test('after a deployment the renderer that is loaded has to do', async () => {
  const { state, prepare, create } = site('webgl2');
  prepare();
  await until(() => state.destroyed === 1, 'the renderer that was only loaded is given back');
  state.gone = true;
  assert.equal(await create(), 'webgl2');
  state.automatic = 'webgpu';
  assert.equal(await create(), 'webgl2', 'the browser changes its mind');
  prepare('webgpu');
  assert.equal(await create('webgpu'), 'webgl2', 'the player chooses another way to draw');
});

test('a renderer still on its way is waited for, and without any the first reason counts', async () => {
  const slow = new Renderers(async (_, { backend = 'webgl2' }) => {
    if (backend === 'webgpu') throw new Error('gone');
    await new Promise((done) => setTimeout(done, 20));
    return { backend, destroy() {} };
  });
  slow.prepare(() => ({}) as HTMLCanvasElement, 'webgl2');
  assert.equal((await slow.create(() => ({}) as HTMLCanvasElement, 'webgpu')).backend, 'webgl2');
  const none = site('webgl2');
  none.state.gone = true;
  none.prepare();
  await assert.rejects(none.create('webgpu'), /no webgpu/);
});

/** A browser that has only some ways to draw. A canvas that one has begun with is of no use to the other. */
function browser(works: Backend[], automatic: Backend = 'webgpu') {
  const begun = new WeakMap<object, Backend>();
  const renderers = new Renderers(async (canvas, { backend = automatic }) => {
    if ((begun.get(canvas) ?? backend) !== backend) throw new Error('canvas already in use');
    begun.set(canvas, backend);
    await new Promise(setImmediate);
    if (!works.includes(backend)) throw new Error(`no ${backend}`);
    return { backend, destroy() {} };
  });
  const fresh = () => ({}) as HTMLCanvasElement;
  return { works, renderers, prepare: (backend?: Backend) => renderers.prepare(fresh, backend), create: async (backend?: Backend) => (await renderers.create(fresh, backend)).backend };
}

test('a way to draw that does not work gives way to one that does', async () => {
  for (const wanted of [undefined, 'webgpu', 'webgl2'] as const) for (const only of ['webgpu', 'webgl2'] as const) {
    const { prepare, create } = browser([only]);
    assert.equal(await create(wanted), only, 'without anything loaded');
    prepare(wanted);
    assert.equal(await create(wanted), only, 'saved, after a reload');
  }
  const switched = browser(['webgl2'], 'webgl2');
  switched.prepare();
  assert.equal(await switched.create(), 'webgl2');
  switched.prepare('webgpu');
  assert.equal(await switched.create('webgpu'), 'webgl2');
  await assert.rejects(browser([]).create('webgpu'), /no webgpu/);
});

test('what stopped drawing is the last choice from then on', async () => {
  const { works, renderers, create } = browser(['webgpu', 'webgl2']);
  assert.equal(await create('webgpu'), 'webgpu');
  renderers.broke('webgpu');
  assert.deepEqual([await create('webgpu'), await create()], ['webgl2', 'webgl2']);
  works.splice(1);
  assert.equal(await create(), 'webgpu', 'better than nothing');
  works.length = 0;
  await assert.rejects(create(), /no webgpu/);
  const other = browser([]);
  other.renderers.broke('webgl2');
  await assert.rejects(other.create(), /no webgl2/, 'the one that broke says why');
});
