import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
// @ts-expect-error: a tool without types.
import { copyFigures } from '../tools/figure-files.mjs';

/** A release with one body and one part, where the pictures are what is said. */
function release(folder: string, body: string, braid: string): string {
  mkdirSync(join(folder, 'man/braid'), { recursive: true });
  for (const size of ['', '.half', '.sit', '.sit.half']) writeFileSync(join(folder, `man/man${size}.figure.json`), JSON.stringify({ sheets: [{ color: 'man.png', guide: 'man.png' }], parts: { braid: { file: 'braid/part.json', shapes: { hair_braid: 'hair' } } } }));
  writeFileSync(join(folder, 'man/man.png'), body);
  writeFileSync(join(folder, 'man/braid/part.json'), JSON.stringify({ sheets: [{ color: 'braid.png' }] }));
  writeFileSync(join(folder, 'man/braid/braid.png'), braid);
  return folder;
}

test('parts and pictures are named by their content, and those of the release before stay beside them', () => {
  const folder = mkdtempSync(join(tmpdir(), 'figure-files-'));
  try {
    const out = join(folder, 'out');
    const read = (name: string) => JSON.parse(readFileSync(join(out, name), 'utf8'));
    copyFigures(release(join(folder, 'before'), 'body', 'old braid'), out);
    const old = read('man.json').parts.braid.file;
    rmSync(out, { recursive: true });
    copyFigures(release(join(folder, 'now'), 'body', 'new braid'), out);
    const lists = () => readdirSync(out).filter((name) => /^man/.test(name)).map((name) => [name, readFileSync(join(out, name), 'utf8')]);
    const [before, { sheets, parts }] = [lists(), read('man.json')];
    assert.match(parts.braid.file, /^[0-9a-f]{16}\.part\.json$/);
    assert.equal(readFileSync(join(out, sheets[0].color), 'utf8'), 'body');
    assert.equal(readFileSync(join(out, read(parts.braid.file).sheets[0].color), 'utf8'), 'new braid');
    assert.deepEqual([parts.braid.file === old, existsSync(join(out, old))], [false, false], 'another picture gives the part another name');
    copyFigures(join(folder, 'before'), out, { older: true });
    assert.equal(readFileSync(join(out, read(old).sheets[0].color), 'utf8'), 'old braid');
    assert.deepEqual(lists(), before, 'the lists are the new ones');
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('creatures have no files of somebody who sits', () => {
  const folder = mkdtempSync(join(tmpdir(), 'figure-files-'));
  try {
    const from = release(join(folder, 'from'), 'body', 'braid');
    mkdirSync(join(from, 'rat'));
    writeFileSync(join(from, 'creatures.json'), JSON.stringify({ figures: { rat: {} } }));
    for (const size of ['', '.half']) writeFileSync(join(from, `rat/rat${size}.figure.json`), JSON.stringify({ sheets: [{ color: 'rat.png' }] }));
    writeFileSync(join(from, 'rat/rat.png'), 'rat');
    copyFigures(from, join(folder, 'out'));
    assert.deepEqual(readdirSync(join(folder, 'out')).filter((name) => /^(man|rat)/.test(name)).sort(), ['man.half.json', 'man.json', 'man.sit.half.json', 'man.sit.json', 'rat.half.json', 'rat.json']);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('a body can have files to draw a bow, or none', () => {
  const folder = mkdtempSync(join(tmpdir(), 'figure-files-'));
  try {
    const from = release(join(folder, 'from'), 'body', 'braid');
    for (const size of ['', '.half']) writeFileSync(join(from, `man/man.shoot${size}.figure.json`), JSON.stringify({ sheets: [{ color: 'bow.png' }] }));
    writeFileSync(join(from, 'man/bow.png'), 'bow');
    copyFigures(from, join(folder, 'out'));
    const { sheets } = JSON.parse(readFileSync(join(folder, 'out/man.shoot.half.json'), 'utf8'));
    assert.equal(readFileSync(join(folder, 'out', sheets[0].color), 'utf8'), 'bow');
  } finally {
    rmSync(folder, { recursive: true });
  }
});
