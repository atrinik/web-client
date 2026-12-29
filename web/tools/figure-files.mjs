// The files of people as the site serves them.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The bodies that a release has. */
export const bodiesIn = (from) => readdirSync(from, { withFileTypes: true }).filter((each) => each.isDirectory()).map(({ name }) => name);

/** Those of creatures, which have no files of somebody who sits. */
export function creaturesIn(from) {
  const list = join(from, 'creatures.json');
  return existsSync(list) ? Object.keys(JSON.parse(readFileSync(list, 'utf8')).figures) : [];
}

/**
 * Copies the figure files of a release with their parts and pictures. Those two are named by their content, so that browsers may keep them for good,
 * and so that the ones of several releases can be together. Of an `older` release only they are copied, for pages that are still open with its lists.
 */
export function copyFigures(from, out, { older = false } = {}) {
  mkdirSync(out, { recursive: true });
  const put = (content, ending) => {
    const name = `${createHash('sha256').update(content).digest('hex').slice(0, 16)}${ending}`;
    writeFileSync(join(out, name), content);
    return name;
  };
  /** A file with the new names of its pictures, which are beside it. */
  const read = (path) => {
    const file = JSON.parse(readFileSync(path, 'utf8'));
    for (const sheet of file.sheets) for (const kind of ['color', 'guide', 'relief']) if (sheet[kind] !== undefined) sheet[kind] = put(readFileSync(join(dirname(path), sheet[kind])), '.png');
    return file;
  };
  const creatures = creaturesIn(from);
  for (const body of bodiesIn(from)) for (const size of creatures.includes(body) ? ['', '.half'] : ['', '.half', '.sit', '.sit.half', '.shoot', '.shoot.half']) {
    const path = join(from, body, `${body}${size}.figure.json`);
    // Not everybody can draw a bow.
    if (size.startsWith('.shoot') && !existsSync(path)) continue;
    const figure = read(path);
    for (const part of Object.values(figure.parts ?? {})) part.file = put(JSON.stringify(read(join(dirname(path), part.file))), '.part.json');
    if (!older) writeFileSync(join(out, `${body}${size}.json`), JSON.stringify(figure));
  }
}
