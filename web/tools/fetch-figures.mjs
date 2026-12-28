// Gets the pictures of people of a pinned content release, for a build that is
// deployed and for development, and adds their credits to those of the art.
//
//   npm run fetch-figures [-- path/to/the/release.tar.gz]
//
// With a path the files of the release before are left out.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readBuilds } from '../src/assets/builds.ts';
import { readChoices } from '../src/assets/choices.ts';
import { readFixed } from '../src/assets/fixed.ts';
import { readLooks } from '../src/assets/looks.ts';
import { credit } from './credits.mjs';
import { bodiesIn, copyFigures } from './figure-files.mjs';
import { archiveOf } from './release.mjs';

/** The release to show. When you raise it, move the one that was here down to `BEFORE`. */
const RELEASE = { version: '1.85.0', sha256: 'c047fc95fac25649915677751e1ef9fa05e809eee935ad63f41c4117d64bc995' };
/** The one that the site showed before. Pages that are still open ask for its files, and a deployment takes away what it does not have. */
const BEFORE = { version: '1.82.0', sha256: 'c04d3bb93f12596fd846a3b22bf05944fd666a7d59b0be1fca410a6053684151' };
const art = join(import.meta.dirname, '../public/art');
const out = join(import.meta.dirname, '../public/figures');

/** The folder with the files of a release. */
async function unpacked({ version, sha256 }, folder, given) {
  mkdirSync(folder);
  const archive = await archiveOf(`https://github.com/atrinik/content/releases/download/v${version}/atrinik-content-${version}-figures.tar.gz`, sha256, folder, given);
  execFileSync('tar', ['-xzf', archive], { cwd: folder });
  return join(folder, 'figures');
}

const directory = mkdtempSync(join(tmpdir(), 'atrinik-figures-'));
try {
  const given = process.argv[2];
  const [from, before] = await Promise.all([unpacked(RELEASE, join(directory, 'now'), given), given ? undefined : unpacked(BEFORE, join(directory, 'before'))]);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  copyFigures(from, out);
  if (before) copyFigures(before, out, { older: true });
  const bodies = bodiesIn(from);
  for (const list of ['outfits.json', 'bodies.json', 'looks.json', 'choices.json']) cpSync(join(from, list), join(out, list));
  // Releases without children have no such list, and the page always asks for it.
  if (existsSync(join(from, 'people.json'))) cpSync(join(from, 'people.json'), join(out, 'people.json'));
  else writeFileSync(join(out, 'people.json'), '{"version":1,"people":{}}\n');
  // The page would show nobody at all, nobody's gear, or nobody's chosen look, with a list that it cannot read.
  const builds = readBuilds(JSON.parse(readFileSync(join(out, 'bodies.json'), 'utf8')));
  for (const body of bodies) if (!builds.has(body)) throw new Error(`nothing about ${body} in bodies.json`);
  readLooks(JSON.parse(readFileSync(join(out, 'looks.json'), 'utf8')));
  readChoices(JSON.parse(readFileSync(join(out, 'choices.json'), 'utf8')), bodies);
  const fixed = readFixed(JSON.parse(readFileSync(join(out, 'people.json'), 'utf8')), JSON.parse(readFileSync(join(out, 'outfits.json'), 'utf8')), builds);
  for (const [animation, { look }] of fixed) for (const size of ['', '.half', '.sit', '.sit.half']) {
    const file = JSON.parse(readFileSync(join(out, `${look.body}${size}.json`), 'utf8'));
    const has = { ...file.shapes, ...file.parts };
    if (!Object.hasOwn(file.bodies, look.variant) || look.parts.some(({ shape }) => !Object.hasOwn(has, shape))) throw new Error(`${look.body}${size} lacks something of ${animation}`);
  }

  const textsOf = (folder) => ['COPYING', 'credits.md'].map((file) => `==== figures/${file} ====\n\n${readFileSync(join(folder, file), 'utf8').trim()}\n`).join('\n');
  const told = (title, { version }, folder) => credit(join(art, 'credits.txt'), title, `Credits and licences, from content release ${version}\nhttps://github.com/atrinik/content\n\n${textsOf(folder)}`);
  told('The pictures of people', RELEASE, from);
  if (before && textsOf(before) !== textsOf(from)) told('Older pictures of people', BEFORE, before);
} finally {
  rmSync(directory, { recursive: true });
}
