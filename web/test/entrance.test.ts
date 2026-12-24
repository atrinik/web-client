import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gatewayUrl, parseDirectory } from '../src/net/directory.ts';
import { DEFAULTS, parseSettings } from '../src/settings.ts';

const id = (digit: string) => digit.repeat(64);
const list = (servers: unknown, more = {}) => ({ schema: 'atrinik-classic-directory-v6', expiresAt: 2000, servers, ...more });
const server = (digit: string, more = {}) => ({ serverId: id(digit), name: `Server ${digit}`, playersCount: 1, version: '5', textComment: 'Hello', accessRequired: false, ...more });

test('servers that can be played here come first, then by players', () => {
  const servers = parseDirectory(list([server('a'), server('b', { playersCount: 9 }), server('c')]), 0, { [id('c')]: { name: 'C', gateway: '/v1/connect' } });
  assert.deepEqual(servers.map(({ name }) => name), ['Server c', 'Server b', 'Server a']);
  assert.equal(servers[0]!.gateway, '/v1/connect');
  assert.equal(servers[1]!.gateway, undefined);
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

test('gateway addresses follow the page', () => {
  assert.equal(gatewayUrl('/v1/connect', 'https://play.example/x?y'), 'wss://play.example/v1/connect');
  assert.equal(gatewayUrl('/v1/connect', 'http://127.0.0.1:5173/'), 'ws://127.0.0.1:5173/v1/connect');
  assert.equal(gatewayUrl('wss://other.example/v1/connect', 'https://play.example/'), 'wss://other.example/v1/connect');
  assert.throws(() => gatewayUrl('javascript:1', 'https://play.example/'), /invalid/);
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
});
