// Gets the pictures of people and creatures of a pinned content release, for a build that is
// deployed and for development, and adds their credits to those of the art.
//
//   npm run fetch-figures [-- path/to/the/release.tar.gz]
//
// With a path the files of the release before are left out.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readAdults } from '../src/assets/adults.ts';
import { readBuilds } from '../src/assets/builds.ts';
import { readChoices, valueOf } from '../src/assets/choices.ts';
import { readCreatures } from '../src/assets/creatures.ts';
import { readFixed } from '../src/assets/fixed.ts';
import { readLooks } from '../src/assets/looks.ts';
import { credit } from './credits.mjs';
import { bodiesIn, copyFigures, creaturesIn } from './figure-files.mjs';
import { archiveOf } from './release.mjs';

/** The release to show. When you raise it, move the one that was here down to `BEFORE`. */
const RELEASE = { version: '1.118.0', sha256: '757a06f4f6255b9dcf467d68811ac74a2a42f5e297ff2170702855192d734068' };
/** The one that the site showed before. Pages that are still open ask for its files, and a deployment takes away what it does not have. */
const BEFORE = { version: '1.107.0', sha256: '91b1ce24bb4ca49d9a36763c9e2399bc4f0734adc0ccfadbe57093a85538f450' };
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
  const creatures = creaturesIn(from);
  const bodies = bodiesIn(from).filter((body) => !creatures.includes(body));
  for (const list of ['outfits.json', 'bodies.json', 'looks.json', 'choices.json']) cpSync(join(from, list), join(out, list));
  // Older releases have no such lists, and the page always asks for them.
  for (const [list, none] of [['people.json', '{"version":1,"people":{}}\n'], ['creatures.json', '{"version":1,"figures":{},"creatures":{}}\n']]) {
    if (existsSync(join(from, list))) cpSync(join(from, list), join(out, list));
    else writeFileSync(join(out, list), none);
  }
  // The page would show nobody at all, nobody's gear, or nobody's chosen look, with a list that it cannot read.
  const builds = readBuilds(JSON.parse(readFileSync(join(out, 'bodies.json'), 'utf8')));
  for (const body of bodies) if (!builds.has(body)) throw new Error(`nothing about ${body} in bodies.json`);
  const looks = readLooks(JSON.parse(readFileSync(join(out, 'looks.json'), 'utf8')));
  const choices = readChoices(JSON.parse(readFileSync(join(out, 'choices.json'), 'utf8')), bodies);
  const outfits = JSON.parse(readFileSync(join(out, 'outfits.json'), 'utf8'));
  const fixed = readFixed(JSON.parse(readFileSync(join(out, 'people.json'), 'utf8')), outfits, builds);
  for (const [animation, { look }] of fixed) for (const size of ['', '.half', '.sit', '.sit.half']) {
    const file = JSON.parse(readFileSync(join(out, `${look.body}${size}.json`), 'utf8'));
    const has = { ...file.shapes, ...file.parts };
    if (!Object.hasOwn(file.bodies, look.variant) || look.parts.some(({ shape }) => !Object.hasOwn(has, shape))) throw new Error(`${look.body}${size} lacks something of ${animation}`);
  }
  for (const [animation, { shows: { body, gear } }] of readAdults(JSON.parse(readFileSync(join(out, 'people.json'), 'utf8')), Object.keys({ ...outfits.outfits, ...outfits.bodies }), builds, looks, choices)) for (const size of ['', '.half', '.sit', '.sit.half']) {
    const file = JSON.parse(readFileSync(join(out, `${body}${size}.json`), 'utf8'));
    const has = new Set([...Object.keys(file.shapes), ...Object.values(file.parts ?? {}).flatMap(({ shapes }) => Object.keys(shapes))]);
    const worn = gear.parts.flatMap(({ name }) => looks.roles.get(body)?.get(name)?.map(({ shape }) => shape) ?? [name]);
    const chosen = [...choices.options.values()].flatMap(({ number, values }) => values.get(valueOf(gear.chosen, number))?.shape ?? []);
    const lacks = [...worn, ...chosen].filter((shape) => !has.has(shape));
    const deeds = size.startsWith('.sit') ? [] : ['strike', 'hurt', 'fall'];
    if (lacks.length > 0 || deeds.some((deed) => !file.actions[deed])) throw new Error(`${body}${size} lacks something of ${animation}: ${lacks.join(', ')}`);
  }
  for (const [animation, { look }] of readCreatures(JSON.parse(readFileSync(join(out, 'creatures.json'), 'utf8'))).looks) for (const size of ['', '.half']) {
    const { bodies: all, actions } = JSON.parse(readFileSync(join(out, `${look.body}${size}.json`), 'utf8'));
    if (all[look.body]?.areas.length !== look.dyes.length || !actions.idle || !actions.walk) throw new Error(`${look.body}${size} does not fit ${animation}`);
  }

  const textsOf = (folder) => ['COPYING', 'credits.md'].map((file) => `==== figures/${file} ====\n\n${readFileSync(join(folder, file), 'utf8').trim()}\n`).join('\n');
  const told = (title, { version }, folder) => credit(join(art, 'credits.txt'), title, `Credits and licences, from content release ${version}\nhttps://github.com/atrinik/content\n\n${textsOf(folder)}`);
  told('The pictures of people', RELEASE, from);
  if (before && textsOf(before) !== textsOf(from)) told('Older pictures of people', BEFORE, before);
} finally {
  rmSync(directory, { recursive: true });
}
