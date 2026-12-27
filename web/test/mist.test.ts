import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SkyTime } from '../src/world/sky.ts';

const at = (hour: number) => ({ hour, height: 1, moon: 12, lit: 0, clouds: 1 }) satisfies SkyTime;

test('the fog closes in slowly, from where nobody is told of any more, and goes away again', async () => {
  Object.assign(globalThis, { document: { createElement: () => ({ style: {} }) } });
  const { Mist } = await import('../src/world/mist.ts');
  const mist = new Mist();
  const element = mist.element as unknown as { hidden: boolean; style: { background: string } };
  /** The size of the clear part, and of all of it, in tiles, and how thick it is behind. */
  const draw = (now: number, tiles?: number, jumped = false) => {
    mist.frame(now, tiles === undefined ? undefined : { tiles, thick: 1 }, at(12), jumped, [640, 400], (many) => [many * 10, many * 5]);
    if (element.hidden) return undefined;
    const [, right, down, from] = /gradient\(([\d.]+)px ([\d.]+)px at 640\.0px 400\.0px, \S+ \S+ \S+ \/ 0\.000\) ([\d.]+)%/.exec(element.style.background)!.map(Number);
    assert.equal(right, down! * 2);
    return [Math.round((right! / 10) * from! / 10) / 10, right! / 10, Number(/\/ ([\d.]+)\) 100\.0%/.exec(element.style.background)![1])];
  };
  assert.equal(draw(0), undefined);
  assert.deepEqual(draw(500, 17), [14.5, 18.5, 0.4], 'it gets thicker within a second');
  assert.deepEqual(draw(1500, 17), [14.5, 18.5, 0.8]);
  assert.deepEqual(draw(2500, 9), [12.5, 16.5, 0.8], 'and comes closer by two tiles a second');
  assert.deepEqual(draw(9000, 9), [6.5, 10.5, 0.8]);
  assert.deepEqual(draw(9100, 14, true), [11.5, 15.5, 0.8], 'elsewhere there is other fog at once');
  assert.equal(draw(9600)![2], 0.4);
  assert.equal(draw(10_200), undefined);
});

test('fog is as bright as the light in it', async () => {
  const { mistColor } = await import('../src/world/mist.ts');
  const [noon, night] = [mistColor(at(12)), mistColor(at(0))].map((color) => color.reduce((sum, one) => sum + one, 0));
  assert.ok(noon! > 480 && night! < 200, `${noon} ${night}`);
});
