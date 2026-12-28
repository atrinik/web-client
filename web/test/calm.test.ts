import assert from 'node:assert/strict';
import { test } from 'node:test';

test('whoever had turned effects off sees nothing move, the weather neither, whatever was chosen for it', async () => {
  Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {} }) });
  const { settings, parseSettings } = await import('../src/settings.ts');
  const { calm, effects, weather } = await import('../src/calm.ts');
  for (const chosen of ['auto', 'all', 'calm', 'off']) {
    settings.value = parseSettings(JSON.stringify({ effects: 'off', weather: chosen }));
    assert.deepEqual([effects.value, weather.value], ['still', { share: 'off', thinned: 1 }], chosen);
  }
  settings.value = parseSettings('{"effects":"few"}');
  assert.deepEqual([effects.value, weather.value.share], ['few', 'calm']);
  settings.value = parseSettings('{"effects":"all"}');
  assert.deepEqual([effects.value, weather.value], ['all', { share: 'all', thinned: 1 }]);
  calm.value = true;
  settings.value = parseSettings('{"effects":"all","weather":"all"}');
  assert.deepEqual([effects.value, weather.value.share], ['still', 'off'], 'the system asks for less motion');
});
