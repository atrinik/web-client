// Says what a content release can put on a map that stays there and stands, and which of it `src/world/covers.ts` does not sort.
//
//   node tools/standing.mjs path/to/release/lib [names.json]
//
// It fails if there is any such thing. With a second path it writes the names there, for `test/standing.json`.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { covers } from '../src/world/covers.ts';
import { LayerKind, SUB_LAYERS } from '../src/world/map.ts';

const [lib, out] = process.argv.slice(2);
if (lib === undefined) throw new Error('usage: node tools/standing.mjs path/to/release/lib [names.json]');
const animations = new Map([...readFileSync(join(lib, 'animations'), 'latin1').matchAll(/^anim (\S+)\n(?:facings \d+\n)?([^]*?)^mina$/gm)].map(([, name, frames]) => [name, frames.split('\n')]));
/** What lies about can be told by its layer. */
const KINDS = [LayerKind.ITEM2, LayerKind.WALL, LayerKind.EFFECT];
const names = new Set();
const taken = new Set();
for (const [, text] of readFileSync(join(lib, 'archetypes'), 'latin1').matchAll(/^Object \S+\n([^]*?)^end$/gm)) {
  const fields = new Map(text.split('\n').map((line) => [line.split(' ', 1)[0], line.slice(line.indexOf(' ') + 1)]));
  // The server counts layers from 1, and 0 is nothing to see.
  const layer = Number(fields.get('layer') ?? 0);
  if (layer === 0 || fields.get('sys_object') === '1') continue;
  // The number at the end is the side or the step of an animation.
  const its = [fields.get('face'), ...animations.get(fields.get('animation')) ?? []].filter(Boolean).map((face) => face.replace(/\.\d{3}.*$/, ''));
  if (fields.get('no_pick') !== '1') for (const name of its) taken.add(name);
  else if (KINDS.includes((layer - 1) % SUB_LAYERS)) for (const name of its) names.add(name);
}
const standing = [...names].filter((name) => !taken.has(name) && name !== 'blank' && name !== 'trans').sort();
if (standing.length === 0) throw new Error(`there is nothing that stands in ${lib}`);
if (out !== undefined) writeFileSync(out, `${JSON.stringify(standing).replaceAll('","', '",\n"')}\n`);
const unsorted = standing.filter((name) => covers(name) === undefined);
if (unsorted.length > 0) throw new Error(`sort these into src/world/covers.ts, by whether they hide people: ${unsorted.join(' ')}`);
console.log(`${standing.length} standing things, all sorted`);
