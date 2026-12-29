// Gets the pictures of stone, wood, roofs, ground and what grows on it, and the
// tables that say what the old pictures of walls, roofs and floors show, from a
// pinned content release. It also puts their credits beside those of the other art.
//
//   npm run fetch-materials [-- path/to/the/release.tar.gz]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, readdirSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Kinds } from '../src/world/kinds.ts';
import { LAND, Land } from '../src/world/land.ts';
import { credit } from './credits.mjs';
import { archiveOf } from './release.mjs';

const VERSION = '1.117.0';
const SHA256 = '2ad6637cd91428cad3228c1e33f70c7f89a22331db8f161b891d759c1aa5eed9';
const name = `atrinik-content-${VERSION}-materials`;
const out = join(import.meta.dirname, '../public/materials');
/** What the page draws of it, besides the ground. Rock is not yet. */
const DRAWN = ['wall', 'smooth', 'wood', 'cap', 'roof'];
/** The width and height of the full pictures: of what lies on a wall or a roof, and of walls. */
const sizeOf = (kind) => (['cap', 'roof'].includes(kind) ? [192, 224] : [384, 200]);
const rgbOf = (color) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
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
  // A material that another one has mixed in is not drawn yet, and one that is `planned` has its files before it is to be seen.
  const worn = new Set(Object.values(table.materials).map((material) => material.worn));
  const materials = {};
  let bytes = 0;
  for (const file of readdirSync(from).filter((each) => each.endsWith('.json')).sort()) {
    const { name: material, kind, files } = JSON.parse(readFileSync(join(from, file), 'utf8'));
    if (!DRAWN.includes(kind) || worn.has(material) || !table.materials[material] || table.materials[material].planned) continue;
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
  // The ground, with all of its tables in one list.
  const json = (file) => JSON.parse(readFileSync(join(from, file), 'utf8'));
  const keep = (file, sha256, size) => {
    const png = readFileSync(join(from, file));
    if (sha256 && hashOf(png) !== sha256) throw new Error(`${file} is another picture`);
    if (size.some((side, at) => png.readUInt32BE(16 + 4 * at) !== side)) throw new Error(`${file} has another size`);
    const as = `${hashOf(png).slice(0, 16)}.png`;
    writeFileSync(join(out, as), png);
    bytes += png.length;
    return as;
  };
  const [{ floors }, { sets, floors: grown }, { kinds: things, sheets }] = ['ground-kinds.json', 'thing-kinds.json', 'things/ground-things.json'].map(json);
  // Some of the grass has its kind in one table and what grows there in the other.
  for (const [floor, fields] of Object.entries(grown)) floors[floor] = { ...floors[floor], ...fields };
  const soils = Object.fromEntries([...new Set(Object.values(floors).map(({ kind }) => kind))].sort().map((soil) => {
    const { files, map_color: color } = json(`ground/${soil}.json`);
    return [soil, {
      files: [1, 0.5].map((scale) => {
        const [file, { sha256 }] = Object.entries(files).find(([, { use, scale: own }]) => use === 'color' && own === scale);
        return keep(`ground/${file}`, sha256, [768 * scale, 384 * scale]);
      }),
      color: rgbOf(color),
    }];
  }));
  // Water in three depths, its small waves and the rings of rain.
  const { version: watered, kinds: waters, waves, rings } = json('water/water.json');
  if (watered !== 1) throw new Error(`the list of water has version ${watered}`);
  const wet = ({ file, sha256 }, size) => keep(`water/${file}`, sha256, size);
  const water = {
    kinds: Object.fromEntries(Object.entries(waters).map(([kind, depths]) => [kind, depths.map(({ map_color: color, full, half }) => ({ files: [wet(full, [768, 384]), wet(half, [384, 192])], color: rgbOf(color) }))])),
    waves: wet(waves, [1536, 1536]), rings: wet(rings, [384, 1536]),
  };
  const ground = {
    schema: LAND, release: VERSION, soils, floors, crops: sets, sheet: ['full', 'half'].map((size) => keep(`things/${sheets[size].color}`, undefined, sheets[size].size)),
    water,
    things: Object.fromEntries(Object.entries(things).map(([thing, { lies, variants }]) => [thing, { lies, variants: variants.map(({ full, half }) => [full, half]) }])),
  };
  new Land(ground);
  writeFileSync(join(out, 'ground.json'), JSON.stringify(ground));
  const read = (file) => readFileSync(join(from, file), 'utf8').trim();
  credit(join(import.meta.dirname, '../public/art/credits.txt'), 'Materials of walls and roofs',
    `Credits and licences, from content release ${VERSION}\nhttps://github.com/atrinik/content\n\n==== COPYING ====\n\n${read('COPYING')}\n\n==== credits.md ====\n\n${read('credits.md')}\n\n==== ground/credits.md ====\n\n${read('ground/credits.md')}\n\n==== water/credits.md ====\n\n${read('water/credits.md')}\n\n==== things/credits.md ====\n\n${read('things/credits.md')}`);
  console.log(`${Object.keys(materials).length} materials, ${Object.keys(soils).length} kinds of ground, ${(bytes / 1024 / 1024).toFixed(2)} MB`);
} finally {
  rmSync(directory, { recursive: true });
}
