import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Library } from '../src/assets/library.ts';
import { differs, filesOf, Version } from '../src/net/version.ts';

const page = (script: string, style = 'index-S1.css') =>
  `<script type="module" crossorigin src="/assets/${script}"></script><link rel="stylesheet" crossorigin href="/assets/${style}">`;

test('another script or style is another version, and a page of something else is none', () => {
  const own = filesOf(page('index-A_1.js'));
  assert.deepEqual(own, ['/assets/index-A_1.js', '/assets/index-S1.css']);
  assert.equal(differs(own, page('index-A_1.js')), false);
  assert.equal(differs(own, page('index-B2.js')), true);
  assert.equal(differs(own, page('index-A_1.js', 'index-S2.css')), true);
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
  assert.equal(version.outdated.value, false);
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
