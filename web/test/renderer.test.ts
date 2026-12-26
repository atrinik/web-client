import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TilewrightRenderer } from '@seraphinastudios/tilewright-render';
import { Renderers, renderers } from '../src/renderer.ts';

/** What Tilewright was found to count at zoom 6 where the maps are densest, with large things counted in parts. */
const DENSEST = 544_000_000;
/** The highest limit that Tilewright takes; above it no renderer would start. */
const HIGHEST = 2 ** 32;

test('every way to draw takes the densest places at the largest zoom', async (t) => {
  const limits: unknown[] = [];
  t.mock.method(TilewrightRenderer, 'create', async (_: unknown, options: { backend?: string; maximumRasterSamples?: number }) => {
    const samples = options.maximumRasterSamples!;
    limits.push([options.backend, Number.isInteger(samples) && samples >= DENSEST && samples <= HIGHEST]);
    return { backend: options.backend ?? 'webgl2', destroy() {} };
  });
  renderers.prepare(() => ({}) as never, 'webgpu');
  await renderers.create(() => ({}) as never);
  renderers.broke('webgl2');
  await renderers.create(() => ({}) as never);
  assert.deepEqual(limits, [['webgpu', true], [undefined, true], ['webgpu', true]]);
});

test('smooth edges are asked for in every way to draw that is tried, and only if they are wanted', async () => {
  const asked: unknown[] = [];
  const several = new Renderers(async (_, { backend, smoothEdges }) => {
    asked.push([backend, smoothEdges]);
    if (backend !== 'webgpu') throw new Error('does not work');
    return { backend, destroy() {} };
  });
  await several.create(() => ({}) as never, undefined, true);
  await several.create(() => ({}) as never, 'webgpu');
  assert.deepEqual(asked, [[undefined, true], ['webgl2', true], ['webgpu', true], ['webgpu', false]]);
});
