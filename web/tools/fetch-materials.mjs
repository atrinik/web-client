// Gets the table that says what the pictures of walls and roofs show, from a
// pinned content release.
//
//   npm run fetch-materials [-- path/to/the/release.tar.gz]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const VERSION = '1.63.0';
const SHA256 = '7bb4bfeae214b79028bd18615c282287676eaed518b3439e6b9776da5fbd4196';
const name = `atrinik-content-${VERSION}-materials`;
const out = new URL('../public/materials/', import.meta.url).pathname;

const load = async () => {
  const response = await fetch(`https://github.com/atrinik/content/releases/download/v${VERSION}/${name}.tar.gz`);
  if (!response.ok) throw new Error(`the content release answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
};
const archive = process.argv[2] ? readFileSync(process.argv[2]) : await load();
if (createHash('sha256').update(archive).digest('hex') !== SHA256) throw new Error('the content release is not the pinned one');

const directory = mkdtempSync(join(tmpdir(), 'atrinik-materials-'));
try {
  writeFileSync(join(directory, 'materials.tar.gz'), archive);
  execFileSync('tar', ['-xzf', 'materials.tar.gz', 'materials/kinds.json'], { cwd: directory });
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(join(directory, 'materials/kinds.json'), join(out, 'kinds.json'));
} finally {
  rmSync(directory, { recursive: true });
}
