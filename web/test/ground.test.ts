import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { frontOf, STRETCH } from '../src/world/ground.ts';

const rows = (...heights: (number | undefined)[][]) => (x: number, y: number) => heights[y]?.[x];

test('the ground bends as on the bridge of Asteria: to the highest, over steps of 8 at most, and without cracks', () => {
  assert.deepEqual(STRETCH, { rule: 'max', cliffThreshold: 8, linkedCorners: true });
});

test('things stand as high as the ground is drawn at the front corner of their tile', () => {
  const road = [0, 8, 48, 48, 40, 0].map((height) => [height, height]);
  assert.deepEqual(road.map((_, y) => frontOf(rows(...road), 0, y)), [8, 8, 48, 48, 40, 0]);
  assert.equal(frontOf(rows([undefined, 8], [8, 8]), 0, 0), 0, 'nothing is known of the ground there');
  assert.equal(frontOf(rows([5]), 0, 0), 5, 'nor around it');
});

test('neighbours on a hillside meet, however steep it is across their corner', () => {
  // It rises by 6 along each side, so by 12 across.
  const hill = (x: number, y: number) => 6 * (x + y);
  assert.equal(frontOf(hill, 0, 0), 12);
  // A step past the limit stays one, but for a way around it.
  assert.equal(frontOf(rows([0, 24], [0, 24]), 0, 0), 0);
  assert.equal(frontOf(rows([0, 14], [7, 14]), 0, 0), 14);
  assert.equal(frontOf(rows([0, undefined], [undefined, 6]), 0, 0), 0, 'and nothing joins over a corner alone');
});

test('the game has Tilewright bend the ground as the heights of things here expect it', () => {
  // A game needs a browser, so this reads what it asks for.
  assert.match(readFileSync(new URL('../src/game.ts', import.meta.url), 'utf8'), /\bstretch: STRETCH\b/);
});

test('the game has ground make room for others, stops its art when it is left or the device is lost, and catches up in portions where somebody sees it', () => {
  const game = readFileSync(new URL('../src/game.ts', import.meta.url), 'utf8');
  assert.match(game, /\bstore\.relief = \(bytes\) => soils\?\.relieve\(bytes\) \?\? 0;/);
  assert.match(game.slice(game.indexOf('new Art('), game.indexOf('this.#art = art')), /\bsignal: ends\.signal\b/);
  // Nothing that belongs to a lost device reaches the next one.
  assert.match(game, /\bset: \(number, picture\) => world\.setGroundPicture\(number, picture\)/);
  // Windows that open while it is dark get their pictures later.
  assert.match(game, /\breturn this\.#wears \? \(\.\.\.asked\) => this\.#poses\.add\(\.\.\.asked\) : undefined;/);
  const clear = game.slice(game.indexOf('  #clear(): void {'), game.indexOf('get #opacity()'));
  assert.match(clear, /\bthis\.#ends\?\.abort\(\);/);
  for (const each of ['renderer', 'world', 'scene', 'store', 'art', 'materials', 'soils', 'figures', 'finds', 'skies']) assert.match(clear, new RegExp(`this\\.#${each} = `), each);
  assert.match(game, /\bscene\.refresh\(performance\.now\(\), this\.#drawn && this\.#veil\.dark < 1\)/);
});

test('the game lets what stands end at the floor above it', () => {
  assert.match(readFileSync(new URL('../src/game.ts', import.meta.url), 'utf8'), /\bcutAtFloors: true\b/);
});
