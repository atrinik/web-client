import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitItem, itemPictures, NO_ITEMS, type ItemPicture } from '../../src/assets/items.ts';
import { Pack } from '../../src/atrinik/pack.ts';

const picture = (file: string, side: number, inBag?: string): ItemPicture => ({
  full: { file: `${file}.png`, width: side, height: side, foot: [side / 2, side / 2] },
  half: { file: `${file}-half.png`, width: side / 2, height: side / 2, foot: [side / 4, side / 4] }, ...(inBag !== undefined && { inBag }),
});
const LIST = {
  schema: 'atrinik-web-items-v2', pictures: { axe: picture('axe', 64), crown: picture('crown', 36, 'crown_bag'), crown_bag: picture('crown_bag', 64), keg: picture('keg', 64) },
  kinds: { 'axe.101': 'axe', 'crown.101': 'crown' }, bags: { 'barrel2.101': 'keg' },
};
const listed = async (list: unknown) => {
  const before = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(list), { headers: { 'content-type': 'application/json' } });
  try { return await itemPictures(); } finally { globalThis.fetch = before; }
};

test('an old item shows its new picture, and another one in a bag', async () => {
  const faces = { 'axe.101': [1, 0, 0, 0, 8, 8], 'crown.101': [2, 0, 0, 0, 8, 8], 'barrel2.101': [3, 0, 0, 0, 8, 8], 'wand.101': [4, 0, 0, 0, 8, 8] } as const;
  const { library, face, inBag } = ((pack: Pack) => ({ library: pack.library, face: (name: string) => pack.face(name, false), inBag: (name: string) => pack.inBag(pack.face(name, false)) }))(
    new Pack({ schema: '', atlases: [], faces }, { schema: '', release: '', animations: { axe: [1, 'axe.101'] } }, undefined, undefined, undefined, await listed(LIST)));
  const file = (number: number) => library.faces[number]!.item?.full.file;
  assert.equal(file(face('axe.101')), 'axe.png');
  assert.equal(file(library.animations[1]!.faces[0]!), 'axe.png', 'also in an animation');
  assert.equal(file(inBag('axe.101')), 'axe.png');
  assert.equal(file(face('crown.101')), 'crown.png');
  assert.equal(file(inBag('crown.101')), 'crown_bag.png');
  assert.equal(file(face('barrel2.101')), undefined, 'a barrel on the map stays');
  assert.equal(file(inBag('barrel2.101')), 'keg.png');
  assert.equal(file(library.number('barrel2.101')!), undefined);
  assert.equal(inBag('wand.101'), face('wand.101'), 'what has no new picture stays');
});

test('a list of another form counts as none', async () => assert.equal(await listed({ ...LIST, schema: 'atrinik-web-items-v1' }), NO_ITEMS));

test('new pictures fit into the squares of the windows', () => {
  const axe = picture('axe', 64);
  assert.deepEqual(fitItem(axe, 40, 1), { small: true, scale: 1, smooth: false });
  assert.deepEqual(fitItem(axe, 40, 2), { small: false, scale: 0.5, smooth: false }, 'a fine screen shows all pixels');
  assert.deepEqual(fitItem(axe, 24, 1), { small: false, scale: 24 / 64, smooth: true });
  assert.deepEqual(fitItem(axe, 64, 1), { small: false, scale: 1, smooth: false });
  assert.deepEqual(fitItem(axe, 160, 1), { small: false, scale: 2, smooth: false });
  assert.deepEqual(fitItem(picture('pot', 48), 40, 1), { small: false, scale: 40 / 48, smooth: true }, 'half of it would be too small');
});
