// Gets the art of a pinned content release for a build that is deployed, and
// packs it. It also puts the art's credits and licences beside it.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { credit } from './credits.mjs';

const VERSION = '1.42.0';
const SHA256 = 'f29704f6a81386fda1de01e2f55716db1982a4a4a2fd9faae6ef74660f06688b';
const name = `atrinik-content-${VERSION}-classic-runtime`;
const out = new URL('../public/art/', import.meta.url).pathname;

const response = await fetch(`https://github.com/atrinik/content/releases/download/v${VERSION}/${name}.tar.gz`);
if (!response.ok) throw new Error(`the content release answered ${response.status}`);
const archive = Buffer.from(await response.arrayBuffer());
if (createHash('sha256').update(archive).digest('hex') !== SHA256) throw new Error('the content release is not the pinned one');

const directory = mkdtempSync(join(tmpdir(), 'atrinik-art-'));
try {
  writeFileSync(join(directory, 'content.tar.gz'), archive);
  execFileSync('tar', ['-xzf', 'content.tar.gz', `${name}/lib/atrinik.0`, `${name}/attribution`], { cwd: directory });
  execFileSync(process.execPath, [new URL('pack-art.mjs', import.meta.url).pathname, join(directory, name, 'lib/atrinik.0'), out], { stdio: 'inherit' });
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
