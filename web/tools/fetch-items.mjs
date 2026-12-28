// Gets the new pictures of items, such as swords, books and pots of dye, and the
// table that says which old pictures they stand for, from a pinned content release. It also puts their credits beside those of the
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

const VERSION = '1.94.0';
const SHA256 = '31fdeffdcd6fa3c075acbbf438a56c836b07b220cb7a841211451980493057be';
/** Names that maps use for scenery as well. Later releases list them themselves. */
const SCENERY = ['pillar_blue10.101', 'tree_branch1.101'];
const out = join(import.meta.dirname, '../public/items');

const directory = mkdtempSync(join(tmpdir(), 'atrinik-items-'));
try {
  const archive = await archiveOf(`https://github.com/atrinik/content/releases/download/v${VERSION}/atrinik-content-${VERSION}-materials.tar.gz`, SHA256, directory, process.argv[2]);
  execFileSync('tar', ['-xzf', archive, 'materials/items', 'materials/item-kinds.json', 'materials/object-kinds.json'], { cwd: directory });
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
  const table = (file) => {
    const read = JSON.parse(readFileSync(join(directory, 'materials', file), 'utf8'));
    if (read.version !== 1) throw new Error(`${file} has another version`);
    return read;
  };
  // What stands on a map as something else, such as a barrel, has a new picture only for bags.
  const [kinds, bags, larger, { pictures: icons, only_in_bags: only = SCENERY }] = [{}, {}, table('object-kinds.json').pictures, table('item-kinds.json')];
  for (const [old, name] of Object.entries(icons)) {
    if (!Object.hasOwn(pictures, name)) throw new Error(`${old} has no picture ${name}`);
    if (Object.hasOwn(larger, old) || only.includes(old)) bags[old] = pictures[name].inBag ?? name;
    else kinds[old] = name;
  }
  writeFileSync(join(out, 'index.json'), JSON.stringify({ schema: 'atrinik-web-items-v2', release: VERSION, pictures, kinds, bags }));
  const read = (file) => readFileSync(join(from, file), 'utf8').trim();
  credit(join(import.meta.dirname, '../public/art/credits.txt'), 'New pictures of items',
    `Credits and licences, from content release ${VERSION}\nhttps://github.com/atrinik/content\n\n==== COPYING ====\n\n${read('COPYING')}\n\n==== credits.md ====\n\n${read('credits.md')}`);
  console.log(`${Object.keys(pictures).length} pictures of items, for ${Object.keys(kinds).length + Object.keys(bags).length} old ones too, ${(bytes / 1024).toFixed(0)} KB`);
} finally {
  rmSync(directory, { recursive: true });
}
