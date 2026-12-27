// Gets the pictures of people of a pinned content release, for a build that is
// deployed and for development, and adds their credits to those of the art.
//
//   npm run fetch-figures [-- path/to/the/release.tar.gz]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readBuilds } from '../src/assets/builds.ts';
import { readChoices } from '../src/assets/choices.ts';
import { readLooks } from '../src/assets/looks.ts';
import { credit } from './credits.mjs';
import { archiveOf } from './release.mjs';

const VERSION = '1.82.0';
const SHA256 = 'c04d3bb93f12596fd846a3b22bf05944fd666a7d59b0be1fca410a6053684151';
const art = join(import.meta.dirname, '../public/art');
const out = join(import.meta.dirname, '../public/figures');

const directory = mkdtempSync(join(tmpdir(), 'atrinik-figures-'));
try {
  const archive = await archiveOf(`https://github.com/atrinik/content/releases/download/v${VERSION}/atrinik-content-${VERSION}-figures.tar.gz`, SHA256, directory, process.argv[2]);
  execFileSync('tar', ['-xzf', archive], { cwd: directory });
  const from = join(directory, 'figures');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const bodies = readdirSync(from, { withFileTypes: true }).filter((each) => each.isDirectory()).map(({ name }) => name);
  for (const body of bodies) for (const size of ['', '.half', '.sit', '.sit.half']) {
    const figure = JSON.parse(readFileSync(join(from, body, `${body}${size}.figure.json`), 'utf8'));
    // A picture is named by its content, so that browsers may keep it for good.
    const named = (file) => {
      const name = `${createHash('sha256').update(readFileSync(join(from, body, file))).digest('hex').slice(0, 16)}.png`;
      cpSync(join(from, body, file), join(out, name));
      return name;
    };
    for (const sheet of figure.sheets) for (const part of ['color', 'guide', 'relief']) if (sheet[part] !== undefined) sheet[part] = named(sheet[part]);
    writeFileSync(join(out, `${body}${size}.json`), JSON.stringify(figure));
  }
  for (const list of ['outfits.json', 'bodies.json', 'looks.json', 'choices.json']) cpSync(join(from, list), join(out, list));
  // The page would show nobody at all, nobody's gear, or nobody's chosen look, with a list that it cannot read.
  const builds = readBuilds(JSON.parse(readFileSync(join(out, 'bodies.json'), 'utf8')));
  for (const body of bodies) if (!builds.has(body)) throw new Error(`nothing about ${body} in bodies.json`);
  readLooks(JSON.parse(readFileSync(join(out, 'looks.json'), 'utf8')));
  readChoices(JSON.parse(readFileSync(join(out, 'choices.json'), 'utf8')), bodies);

  const texts = ['COPYING', 'credits.md'].map((file) => `==== figures/${file} ====\n\n${readFileSync(join(from, file), 'utf8').trim()}\n`).join('\n');
  credit(join(art, 'credits.txt'), 'The pictures of people', `Credits and licences, from content release ${VERSION}\nhttps://github.com/atrinik/content\n\n${texts}`);
} finally {
  rmSync(directory, { recursive: true });
}
