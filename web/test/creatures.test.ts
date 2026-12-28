import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readCreatures } from '../src/assets/creatures.ts';
import { CREATURES_FILE } from './fake-figures.ts';

test('the list says how a creature is built, and what each looks like', () => {
  const { builds, looks } = readCreatures(CREATURES_FILE);
  assert.deepEqual([...builds], [['rat', { head: 19, step: 0.5 }]]);
  assert.deepEqual([...looks], [['rat_b', { look: { body: 'rat', dyes: [0xa96b18, 0x242424], parts: [] } }]]);
});

test('a list that is not as known is refused', () => {
  const rat = CREATURES_FILE.creatures.rat_b;
  const wrong: readonly (readonly [object, RegExp])[] = [
    [{ version: 2 }, /version 2/],
    [{ figures: { rat: { head: 19, walk: 0 } } }, /walk of rat/],
    [{ figures: { rat: { head: -1, walk: 1 } } }, /head of rat/],
    [{ creatures: { rat_b: { ...rat, figure: 'bat' } } }, /figure of rat_b/],
    [{ creatures: { rat_b: { ...rat, colours: 'brown' } } }, /colours of rat_b/],
    [{ creatures: { rat_b: { ...rat, colours: [[1, 2]] } } }, /a colour of rat_b/],
    [{ creatures: { rat_b: { ...rat, colours: [[1, 2, 256]] } } }, /a colour of rat_b/],
  ];
  for (const [part, message] of wrong) assert.throws(() => readCreatures({ ...CREATURES_FILE, ...part }), message);
});

test('a creature on which nothing can have another colour has none', () => {
  const { looks } = readCreatures({ ...CREATURES_FILE, creatures: { rat_b: { figure: 'rat', colours: [] } } });
  assert.deepEqual(looks.get('rat_b'), { look: { body: 'rat', dyes: [], parts: [] } });
});
