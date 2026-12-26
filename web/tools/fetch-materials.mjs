// Gets the pictures of stone, wood and roofs, and the table that says what the
// pictures of walls and roofs show, from a pinned content release. It also puts
// their credits beside those of the other art.
//
//   npm run fetch-materials [-- path/to/the/release.tar.gz]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, readdirSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Kinds } from '../src/world/kinds.ts';
import { credit } from './credits.mjs';
import { archiveOf } from './release.mjs';

const VERSION = '1.65.0';
const SHA256 = 'a41deb27ed751440fa62066380226815ef0baa1b34218fe41511140cb9de3986';
const name = `atrinik-content-${VERSION}-materials`;
const out = join(import.meta.dirname, '../public/materials');
/** What the page draws of it. Ground and rock are not yet. */
const DRAWN = ['wall', 'smooth', 'wood', 'cap', 'roof'];
/** The width and height of the full pictures: of what lies on a wall or a roof, and of walls. */
const sizeOf = (kind) => (['cap', 'roof'].includes(kind) ? [192, 224] : [384, 200]);
const hashOf = (bytes) => createHash('sha256').update(bytes).digest('hex');

const directory = mkdtempSync(join(tmpdir(), 'atrinik-materials-'));
try {
  const archive = await archiveOf(`https://github.com/atrinik/content/releases/download/v${VERSION}/${name}.tar.gz`, SHA256, directory, process.argv[2]);
  execFileSync('tar', ['-xzf', archive, 'materials'], { cwd: directory });
  let made = [];
  // The page would go on without a table that it refuses.
  new Kinds(JSON.parse(readFileSync(join(directory, 'materials/kinds.json'), 'utf8')), (names) => {
    made = names;
    return {};
  });
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const from = join(directory, 'materials');
  cpSync(join(from, 'kinds.json'), join(out, 'kinds.json'));
  const table = JSON.parse(readFileSync(join(from, 'kinds.json'), 'utf8'));
  // A material that another one has mixed in is not drawn yet either.
  const worn = new Set(Object.values(table.materials).map((material) => material.worn));
  const materials = {};
  let bytes = 0;
  for (const file of readdirSync(from).filter((each) => each.endsWith('.json')).sort()) {
    const { name: material, kind, files } = JSON.parse(readFileSync(join(from, file), 'utf8'));
    if (!DRAWN.includes(kind) || worn.has(material) || !table.materials[material]) continue;
    // The full picture and the half one, under names that change with them.
    materials[material] = [1, 0.5].map((scale) => {
      const [picture, about] = Object.entries(files).find(([, { use, scale: own }]) => use === 'color' && own === scale) ?? [];
      const png = picture && readFileSync(join(from, picture));
      if (!png || hashOf(png) !== about.sha256) throw new Error(`${material} has no such picture`);
      if (sizeOf(kind).some((side, at) => png.readUInt32BE(16 + 4 * at) !== side * scale)) throw new Error(`the picture of ${material} has another size`);
      const as = `${about.sha256.slice(0, 16)}.png`;
      writeFileSync(join(out, as), png);
      bytes += png.length;
      return as;
    });
  }
  const missing = made.filter((each) => !Object.hasOwn(materials, each));
  if (missing.length > 0) throw new Error(`no pictures of ${missing.join(', ')}`);
  writeFileSync(join(out, 'index.json'), JSON.stringify({ schema: 'atrinik-web-materials-v1', release: VERSION, materials }));
  const read = (file) => readFileSync(join(from, file), 'utf8').trim();
  credit(join(import.meta.dirname, '../public/art/credits.txt'), 'Materials of walls and roofs',
    `Credits and licences, from content release ${VERSION}\nhttps://github.com/atrinik/content\n\n==== COPYING ====\n\n${read('COPYING')}\n\n==== credits.md ====\n\n${read('credits.md')}`);
  console.log(`${Object.keys(materials).length} materials, ${(bytes / 1024 / 1024).toFixed(2)} MB`);
} finally {
  rmSync(directory, { recursive: true });
}
