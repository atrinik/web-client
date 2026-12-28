import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDirectory } from '../src/net/directory.ts';
import { DEFAULTS, parseSettings } from '../src/settings.ts';

const id = (digit: string) => digit.repeat(64);
const list = (servers: unknown, more = {}) => ({ schema: 'atrinik-classic-directory-v6', expiresAt: 2000, servers, ...more });
const server = (digit: string, more = {}) => ({ serverId: id(digit), name: `Server ${digit}`, playersCount: 1, version: '5', textComment: 'Hello', accessRequired: false, ...more });

test('servers that can be played here come first, then by players', () => {
  const servers = parseDirectory(list([server('a'), server('b', { playersCount: 9 }), server('c')]), 0, { [id('c')]: { name: 'C', gateway: '/v1/connect' } });
  assert.deepEqual(servers.map(({ name }) => name), ['Server c', 'Server b', 'Server a']);
  assert.equal(servers[0]!.address, '/v1/connect');
  assert.equal(servers[1]!.address, undefined);
});

test('entries that make no sense are left out or repaired', () => {
  const servers = parseDirectory(list([null, 7, {}, server('a', { serverId: 'constructor' }), server('b', { name: ' ' }), server('c', { playersCount: -1, textComment: 5 })]), 0);
  assert.equal(servers.length, 1);
  assert.deepEqual([servers[0]!.players, servers[0]!.comment], [0, '']);
});

test('another format or an expired list is refused', () => {
  assert.throws(() => parseDirectory(list([], { schema: 'v7' }), 0), /format/);
  assert.throws(() => parseDirectory(null, 0), /format/);
  assert.throws(() => parseDirectory(list({}), 0), /format/);
  assert.throws(() => parseDirectory(list([]), 2_000_001), /out of date/);
});

test('damaged settings fall back one by one', () => {
  assert.deepEqual(parseSettings(null), DEFAULTS);
  assert.deepEqual(parseSettings('{'), DEFAULTS);
  assert.deepEqual(parseSettings('null'), DEFAULTS);
  assert.deepEqual([DEFAULTS.music, DEFAULTS.volume], [false, 50], 'silent until the player wants music');
  assert.deepEqual(parseSettings('{"music":true,"volume":0}'), { ...DEFAULTS, music: true, volume: 0 });
  assert.deepEqual(parseSettings('{"music":"yes","volume":101}'), DEFAULTS);
  assert.deepEqual([parseSettings('{"sorted":true}').sorted, parseSettings('{"sorted":1}').sorted], [true, false]);
  assert.deepEqual(parseSettings('{"zoom":3,"textSize":"huge","reconnect":false}'), { ...DEFAULTS, zoom: 3, reconnect: false });
  assert.deepEqual([DEFAULTS.smooth, parseSettings('{"smooth":false}').smooth, parseSettings('{"smooth":0}').smooth], [true, false, true]);
});

test('the weather follows the effects until somebody chooses', () => {
  const { weather, sounds, loudness } = parseSettings('{"weather":"loud","sounds":"yes","loudness":900}');
  assert.deepEqual([weather, sounds, loudness], [DEFAULTS.weather, DEFAULTS.sounds, DEFAULTS.loudness]);
  assert.equal(DEFAULTS.weather, 'auto');
  const chosen = parseSettings('{"weather":"calm","sounds":false,"loudness":20}');
  assert.deepEqual([chosen.weather, chosen.sounds, chosen.loudness], ['calm', false, 20]);
});

test('effects show unless the player says otherwise', () => {
  const read = (effects: string) => parseSettings(JSON.stringify({ effects })).effects;
  assert.deepEqual([DEFAULTS.effects, read('few'), read('loud')], ['all', 'few', 'all']);
  assert.equal(read('off'), 'still', 'whoever once turned them off sees no motion');
});
