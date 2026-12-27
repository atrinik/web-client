// Gets the art of a pinned content release for a build that is deployed, and
// packs it. It also puts the art's credits and licences beside it.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { credit } from './credits.mjs';
import { archiveOf } from './release.mjs';

const VERSION = '1.42.0';
const SHA256 = 'f29704f6a81386fda1de01e2f55716db1982a4a4a2fd9faae6ef74660f06688b';
const name = `atrinik-content-${VERSION}-classic-runtime`;
const out = join(import.meta.dirname, '../public/art');

const directory = mkdtempSync(join(tmpdir(), 'atrinik-art-'));
try {
  const archive = await archiveOf(`https://github.com/atrinik/content/releases/download/v${VERSION}/${name}.tar.gz`, SHA256, directory);
  execFileSync('tar', ['-xzf', archive, ...['atrinik.0', 'archetypes', 'animations'].map((file) => `${name}/lib/${file}`), `${name}/attribution`], { cwd: directory });
  // Before anything is packed: a new thing may hide people or not, and somebody has to say which.
  execFileSync(process.execPath, [join(import.meta.dirname, 'standing.mjs'), join(directory, name, 'lib')], { stdio: 'inherit' });
  execFileSync(process.execPath, [join(import.meta.dirname, 'pack-art.mjs'), join(directory, name, 'lib/atrinik.0'), out], { stdio: 'inherit' });
  const attribution = join(directory, name, 'attribution');
  const files = readdirSync(attribution, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(attribution.length + 1))
    .sort();
  const credits = files.map((file) => `==== ${file} ====\n\n${readFileSync(join(attribution, file), 'utf8').trim()}\n`).join('\n');
  credit(join(out, 'credits.txt'), "Atrinik's art", `Credits and licences, from content release ${VERSION}\nhttps://github.com/atrinik/content\n\n${credits}`);
} finally {
  rmSync(directory, { recursive: true });
}
