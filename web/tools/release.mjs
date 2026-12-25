// The files of releases that a deployed build needs, each pinned by its hash.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** The path of a checked archive: the one given, or else it is loaded into the folder. */
export async function archiveOf(url, sha256, folder, given, pause = 5000) {
  const archive = given ? resolve(given) : join(folder, 'release.tar.gz');
  for (let left = given ? 0 : 3; left > 0;) { // These are large, and a deployment should not fail for a hiccup.
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url} answered ${response.status}`);
      await pipeline(Readable.fromWeb(response.body), createWriteStream(archive));
      break;
    } catch (error) {
      if (--left === 0) throw error;
      console.warn(`${error}; trying again`);
      await new Promise((done) => setTimeout(done, pause));
    }
  }
  const hash = createHash('sha256');
  await pipeline(createReadStream(archive), hash);
  if (hash.digest('hex') !== sha256) throw new Error(`${archive} is not the pinned release`);
  return archive;
}
