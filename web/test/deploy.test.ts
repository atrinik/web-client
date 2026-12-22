import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GATEWAYS } from '../src/net/directory.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the deployed page has the same content security policy as the one the gateway serves', () => {
  const go = read('../../gateway/internal/gateway/page.go');
  const constant = /pagePolicy = ([\s\S]*?)\n\tmaxPageBytes/.exec(go)![1]!;
  const policy = [...constant.matchAll(/"([^"]*)"/g)].map(([, part]) => part).join('');
  assert.equal(/Content-Security-Policy: (.*)/.exec(read('../public/_headers'))![1], policy);
});

test('the deployed gateway serves a server that the page offers from its own site', () => {
  const id = /"SERVER_ID": "([0-9a-f]{64})"/.exec(read('../wrangler.jsonc'))![1]!;
  assert.equal(GATEWAYS[id]?.gateway, '/v1/connect');
});
