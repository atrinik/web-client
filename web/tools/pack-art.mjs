// Packs a content release's faces into atlases for the client.
//
//   npm run pack-art -- path/to/server/lib/atrinik.0
//
// Beside the faces, a release has the animations and says which one it is. Only
// the new server's part of the client needs those: they become animations.json.
//
// The output, web/public/art, is not in Git: Atrinik's art has its own licences.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PNG } from 'pngjs';
import { assetCrc } from '../src/assets/crc.ts';

const SIDE = 1024;
const [source, out = new URL('../public/art/', import.meta.url).pathname] = process.argv.slice(2);
if (source === undefined) throw new Error('usage: npm run pack-art -- path/to/atrinik.0 [output directory]');

/** Each face is a line `IMAGE number size name`, then its PNG. */
function* faces(data) {
  for (let at = 0; at < data.length; ) {
    const end = data.indexOf(10, at);
    const [tag, , size, name] = data.toString('latin1', at, end).split(' ');
    if (tag !== 'IMAGE' || !name) throw new Error(`no face at byte ${at}`);
    const png = data.subarray(end + 1, end + 1 + Number(size));
    const { width, height, data: rgba } = PNG.sync.read(png);
    yield { name, crc: assetCrc(png), width, height, rgba };
    at = end + 1 + Number(size);
  }
}

/** Places images in rows, tallest first; undefined if they do not all fit. */
function place(images) {
  const spots = new Map();
  let [x, y, row] = [0, 0, 0];
  for (const image of images.toSorted((a, b) => b.height - a.height || b.width - a.width)) {
    if (x + image.width > SIDE) [x, y, row] = [0, y + row, 0];
    if (image.width > SIDE || y + image.height > SIDE) return undefined;
    spots.set(image, [x, y]);
    x += image.width;
    row = Math.max(row, image.height);
  }
  return spots;
}

// Faces of one family, such as all frames of a creature, share an atlas, so a
// scene needs few of them.
const families = Map.groupBy(faces(readFileSync(source)), (face) => face.name.split('.')[0]);
const pages = [];
let page = [];
for (const [name, family] of [...families].sort(([a], [b]) => (a < b ? -1 : 1))) {
  if (!place(family)) throw new Error(`the faces of ${name} do not fit one atlas`);
  if (place([...page, ...family])) page.push(...family);
  else {
    pages.push(page);
    page = [...family];
  }
}
pages.push(page);

mkdirSync(out, { recursive: true });
// Only atlases of an earlier run; the directory may hold other files.
for (const file of readdirSync(out)) if (/^[0-9a-f]{16}\.png$/.test(file)) rmSync(`${out}/${file}`);
const index = { schema: 'atrinik-web-art-v1', atlases: [], faces: {} };
let bytes = 0;
for (const [number, images] of pages.entries()) {
  const spots = place(images);
  const atlas = new PNG({ width: SIDE, height: Math.max(...[...spots].map(([image, [, y]]) => y + image.height)) });
  for (const [image, [x, y]] of spots) {
    for (let line = 0; line < image.height; line += 1) {
      atlas.data.set(image.rgba.subarray(line * image.width * 4, (line + 1) * image.width * 4), ((y + line) * SIDE + x) * 4);
    }
    index.faces[image.name] = [image.crc, number, x, y, image.width, image.height];
  }
  const png = PNG.sync.write(atlas, { deflateLevel: 9, deflateStrategy: 0, filterType: 0 });
  const file = `${createHash('sha256').update(png).digest('hex').slice(0, 16)}.png`;
  writeFileSync(`${out}/${file}`, png);
  index.atlases.push({ file, width: atlas.width, height: atlas.height });
  bytes += png.length;
}
writeFileSync(`${out}/index.json`, JSON.stringify(index));

/** Each animation is a line `anim name`, maybe `facings number`, the names of its frames, and `mina`. */
function animations(text) {
  const all = {};
  for (const [, name, body] of text.matchAll(/^anim (\S+)\n([^]*?)^mina$/gm)) {
    const [, facings = '1', frames] = /^(?:facings (\d+)\n)?([^]*)$/.exec(body);
    all[name] = [Number(facings), ...frames.split('\n').filter((line) => line !== '')];
  }
  return all;
}
const [list, manifest] = [join(dirname(source), 'animations'), join(dirname(source), '../manifest.json')];
rmSync(`${out}/animations.json`, { force: true });
if (existsSync(list) && existsSync(manifest)) {
  const release = `v${JSON.parse(readFileSync(manifest, 'utf8')).release_version}`;
  writeFileSync(`${out}/animations.json`, JSON.stringify({ schema: 'atrinik-web-animations-v1', release, animations: animations(readFileSync(list, 'utf8')) }));
}
console.log(`${Object.keys(index.faces).length} faces in ${pages.length} atlases, ${(bytes / 1e6).toFixed(1)} MB`);
