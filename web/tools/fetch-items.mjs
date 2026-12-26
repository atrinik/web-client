// Gets the new pictures of items, such as pots of dye and the plants for them,
// from a pinned content release. It also puts their credits beside those of the
// other art.
//
//   npm run fetch-items [-- path/to/the/release.tar.gz]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { credit } from './credits.mjs';
import { archiveOf } from './release.mjs';

const VERSION = '1.69.0';
const SHA256 = '0c5084f9364a32e6ac34e4612f17660efb07ea9f33ff09d755bc14896c6f6793';
const out = join(import.meta.dirname, '../public/items');

const directory = mkdtempSync(join(tmpdir(), 'atrinik-items-'));
try {
  const archive = await archiveOf(`https://github.com/atrinik/content/releases/download/v${VERSION}/atrinik-content-${VERSION}-materials.tar.gz`, SHA256, directory, process.argv[2]);
  execFileSync('tar', ['-xzf', archive, 'materials/items'], { cwd: directory });
  const from = join(directory, 'materials/items');
  const list = JSON.parse(readFileSync(join(from, 'items.json'), 'utf8'));
  if (list.format !== 1 || list.detail !== 2) throw new Error('items.json has another format');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  let bytes = 0;
  /** Puts a file there under a name that changes with it. */
  const put = (name, [width, height, ...foot]) => {
    const png = readFileSync(join(from, `${name}.png`));
    if (png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height) throw new Error(`${name} has another size`);
    const file = `${createHash('sha256').update(png).digest('hex').slice(0, 16)}.png`;
    writeFileSync(join(out, file), png);
    bytes += png.length;
    return { file, width, height, foot };
  };
  const pictures = Object.fromEntries(Object.entries(list.pictures).map(([name, { full, half, in_bag: inBag }]) => {
    if (inBag !== undefined && !Object.hasOwn(list.pictures, inBag)) throw new Error(`${name} has no picture ${inBag} for the bag`);
    return [name, { full: put(name, full), half: put(`${name}-half`, half), ...(inBag !== undefined && { inBag }) }];
  }));
  writeFileSync(join(out, 'index.json'), JSON.stringify({ schema: 'atrinik-web-items-v1', release: VERSION, pictures }));
  const read = (file) => readFileSync(join(from, file), 'utf8').trim();
  credit(join(import.meta.dirname, '../public/art/credits.txt'), 'New pictures of items',
    `Credits and licences, from content release ${VERSION}\nhttps://github.com/atrinik/content\n\n==== COPYING ====\n\n${read('COPYING')}\n\n==== credits.md ====\n\n${read('credits.md')}`);
  console.log(`${Object.keys(pictures).length} pictures of items, ${(bytes / 1024).toFixed(0)} KB`);
} finally {
  rmSync(directory, { recursive: true });
}
