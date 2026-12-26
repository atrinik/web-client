// Gets the table that says what the pictures of walls and roofs show, from a
// pinned content release.
//
//   npm run fetch-materials [-- path/to/the/release.tar.gz]
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Kinds } from '../src/world/kinds.ts';
import { archiveOf } from './release.mjs';

const VERSION = '1.63.0';
const SHA256 = '7bb4bfeae214b79028bd18615c282287676eaed518b3439e6b9776da5fbd4196';
const name = `atrinik-content-${VERSION}-materials`;
const out = join(import.meta.dirname, '../public/materials');

const directory = mkdtempSync(join(tmpdir(), 'atrinik-materials-'));
try {
  const archive = await archiveOf(`https://github.com/atrinik/content/releases/download/v${VERSION}/${name}.tar.gz`, SHA256, directory, process.argv[2]);
  execFileSync('tar', ['-xzf', archive, 'materials/kinds.json'], { cwd: directory });
  new Kinds(JSON.parse(readFileSync(join(directory, 'materials/kinds.json'), 'utf8'))); // The page would go on without a table that it refuses.
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(join(directory, 'materials/kinds.json'), join(out, 'kinds.json'));
} finally {
  rmSync(directory, { recursive: true });
}
