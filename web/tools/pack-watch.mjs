// Packs what `vite.watch.config.ts` built, with the licences of what is in it, for a
// release (docs/WATCH.md). The same files always give the same archive.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const root = new URL('..', import.meta.url);
const built = new URL('dist-watch/', root);
const modules = new URL('node_modules/', root);

cpSync(new URL('../LICENSE', root), new URL('LICENSE', built));
const notices = [
  ['@preact/signals', 'LICENSE'], ['@preact/signals-core', 'LICENSE'], ['preact', 'LICENSE'],
  ['@seraphinastudios/tilewright-render', 'LICENSE'], ['@seraphinastudios/tilewright-render', 'THIRD_PARTY_NOTICES.md'],
  ['@seraphinastudios/tilewright-render', 'OFL-RobotoMono.txt'],
];
writeFileSync(new URL('THIRD_PARTY_NOTICES.txt', built), notices.map(([name, file]) => {
  const { version } = JSON.parse(readFileSync(new URL(`${name}/package.json`, modules), 'utf8'));
  return `==== ${name} ${version}: ${file} ====\n\n${readFileSync(new URL(`${name}/${file}`, modules), 'utf8').trim()}\n`;
}).join('\n'));

const names = readdirSync(built).filter((name) => !name.endsWith('.tar.gz')).sort();
const tar = execFileSync('tar', [
  '--format=ustar', '--owner=0', '--group=0', '--numeric-owner', '--mode=u=rw,go=r', '--mtime=@0', '-c', ...names,
], { cwd: built, maxBuffer: 1 << 26 });
const archive = gzipSync(tar, { level: 9 });
writeFileSync(new URL('atrinik-watch.tar.gz', built), archive);
console.log(`atrinik-watch.tar.gz: ${names.length} files, ${(archive.length / 1e6).toFixed(1)} MB, sha256 ${createHash('sha256').update(archive).digest('hex')}`);
