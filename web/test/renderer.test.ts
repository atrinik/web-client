import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TilewrightRenderer } from '@seraphinastudios/tilewright-render';
import { renderers } from '../src/renderer.ts';

/** What Tilewright was found to count at zoom 6 where the maps are densest. */
const DENSEST = 544_000_000;

test('every way to draw takes the densest places at the largest zoom', async (t) => {
  const limits: unknown[] = [];
  t.mock.method(TilewrightRenderer, 'create', async (_: unknown, options: { backend?: string; maximumRasterSamples?: number }) => {
    limits.push([options.backend, options.maximumRasterSamples! >= DENSEST]);
    return { backend: options.backend ?? 'webgl2', destroy() {} };
  });
  renderers.prepare(() => ({}) as never, 'webgpu');
  await renderers.create(() => ({}) as never);
  renderers.broke('webgl2');
  await renderers.create(() => ({}) as never);
  assert.deepEqual(limits, [['webgpu', true], [undefined, true], ['webgpu', true]]);
});
