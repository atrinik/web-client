// Gets the music of a pinned release of atrinik/sound for a build that is
// deployed: only the tracks whose licence was reviewed and allows it, with
// their credits and licences beside them.
//
//   npm run fetch-music [-- path/to/the/release.tar.gz]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const VERSION = '1.11.0';
const SHA256 = '58e469c8a76f6a67e179f019bf55b6032b317a9f08a3c22b79e9a6947f9f5e55';
const RELEASE = `https://github.com/atrinik/sound/releases/tag/v${VERSION}`;
const name = `atrinik-sound-classic-runtime-${VERSION}`;
const out = new URL('../public/music/', import.meta.url).pathname;
/** What Cloudflare takes at most. */
const MAXIMUM = 25 * 1024 * 1024;

const directory = mkdtempSync(join(tmpdir(), 'atrinik-music-'));
try {
  let archive = process.argv[2] && resolve(process.argv[2]);
  if (!archive) {
    archive = join(directory, 'sound.tar.gz');
    for (let left = 3; ;) { // It is large, and a deployment should not fail for a hiccup.
      try {
        const response = await fetch(`https://github.com/atrinik/sound/releases/download/v${VERSION}/${name}.tar.gz`);
        if (!response.ok) throw new Error(`the sound release answered ${response.status}`);
        await pipeline(Readable.fromWeb(response.body), createWriteStream(archive));
        break;
      } catch (error) {
        if (--left === 0) throw error;
        console.warn(`${error}; trying again`);
        await new Promise((done) => setTimeout(done, 5000));
      }
    }
  }
  const hash = createHash('sha256');
  await pipeline(createReadStream(archive), hash);
  if (hash.digest('hex') !== SHA256) throw new Error('the sound release is not the pinned one');

  const unpack = (paths) => execFileSync('tar', ['-xzf', archive, '--strip-components=1', ...paths.map((path) => `${name}/${path}`)], { cwd: directory });
  unpack(['manifests/source-assets.json', 'classic-runtime-manifest.json', 'licenses', 'background/LICENSE']);
  const read = (path) => readFileSync(join(directory, path), 'utf8');
  const notices = read('background/LICENSE').split('\n');
  /** What the release says about one track, with its author, title, copyright and changes: `name (key: value; ...)`. */
  const noticeOf = (path, { notice_reference: reference }) => {
    const line = notices[Number(/^background\/LICENSE:(\d+)$/.exec(reference)?.[1]) - 1]?.trim();
    if (!line?.startsWith(`${path.slice('background/'.length)} (`) || !line.endsWith(')')) throw new Error(`no notice for ${path} at ${reference}`);
    return line;
  };
  /** One of its values; a semicolon within parentheses belongs to the value. */
  const valueOf = (notice, key) => {
    const parts = notice.slice(notice.indexOf('(') + 1, -1).match(/(?:\([^()]*\)|[^;(])+/g) ?? [];
    return parts.map((part) => part.trim()).find((part) => part.startsWith(`${key}: `))?.slice(key.length + 2);
  };
  const letters = (text) => text.normalize('NFD').replace(/[^\p{L}]/gu, '');
  const made = new Map(JSON.parse(read('classic-runtime-manifest.json')).assets.map((asset) => [asset.logical_path, asset]));
  const tracks = JSON.parse(read('manifests/source-assets.json')).assets
    .filter(({ logical_path: path, license }) => path.startsWith('background/') && license.status === 'allowed')
    .map(({ logical_path: path, license }) => ({ path, license, made: made.get(path), notice: noticeOf(path, license) }));
  if (tracks.length === 0) throw new Error('the sound release has no track with a cleared licence');
  unpack(tracks.map(({ path }) => path));

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const index = {};
  for (const { path, license, notice, made: { output } } of tracks) {
    const data = readFileSync(join(directory, path));
    const digest = createHash('sha256').update(data).digest('hex');
    if (digest !== output.sha256) throw new Error(`${path} is not what its manifest says`);
    if (data.length > MAXIMUM) throw new Error(`${path} is too large`);
    // The name says what is in it, so that browsers can keep it for good.
    const file = `${digest.slice(0, 16)}.ogg`;
    writeFileSync(join(out, file), data);
    const by = ['author', 'replacement author', 'musician', 'attribution'].map((key) => valueOf(notice, key)).filter((one) => one && !letters(license.notice).includes(letters(one)));
    index[path.slice('background/'.length)] = { file, title: valueOf(notice, 'supplied title'), by: [...by, license.notice].join('. ') };
  }
  writeFileSync(join(out, 'index.json'), JSON.stringify(index));
  const texts = [...new Set(tracks.map(({ license }) => license.license_text_path))].sort();
  writeFileSync(join(out, 'credits.txt'), [
    `Credits and licences of Atrinik's music, from sound release ${VERSION}`,
    `The sources of all tracks: ${RELEASE}`, '',
    ...tracks.map(({ license, notice, made: { mapping, source_path: source } }) =>
      `${notice}\n  ${license.notice}\n  ${license.spdx_expression}${mapping === 'copy' ? `; here as the Vorbis file ${source}` : `; converted to Opus from ${source}`}\n`),
    ...texts.map((path) => `\n==== ${path.split('/').at(-1)} ====\n\n${read(path).trim()}`), '',
  ].join('\n'));
  console.log(`${tracks.length} tracks`);
} finally {
  rmSync(directory, { recursive: true });
}
