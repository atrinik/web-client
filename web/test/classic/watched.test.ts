import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { Receive } from '../../src/classic/protocol/commands.ts';
import { artOf, pointedAt, sizeOf, squareAt, Watched } from '../../src/classic/watched.ts';
import { MapDecoder } from '../../src/classic/world/map.ts';
import type { MapObject, MapState, MapUpdate } from '../../src/world/map.ts';
import { Mason } from '../../src/world/walls.ts';
import { TABLE } from '../kinds-table.ts';

const walk = new Uint8Array(gunzipSync(readFileSync(new URL('recorded/walk.bin.gz', import.meta.url))));
/** The places where the records of a walk start, and its end. */
const starts = (all: Uint8Array): number[] => {
  const found = [0];
  while (found.at(-1)! < all.length) found.push(found.at(-1)! + 5 + new DataView(all.buffer, all.byteOffset).getUint32(found.at(-1)! + 1));
  return found;
};
const record = (command: number, body: readonly number[]) => Uint8Array.from([command, 0, 0, body.length >> 8, body.length & 255, ...body]);

test('shows a recorded walk, however many packets come at once', () => {
  const places = starts(walk);
  const decoder = new MapDecoder(17, 17);
  for (const [i, at] of places.slice(0, -1).entries()) if (walk[at] === Receive.MAP) decoder.read(walk.subarray(at + 5, places[i + 1]));
  for (const size of [1, 7, places.length]) {
    const watched = new Watched([17, 17]);
    let shown = 0;
    watched.world.shows = () => (shown += 1);
    for (let i = 0; i < places.length - 1; i += size) watched.receive(walk.subarray(places[i], places[Math.min(i + size, places.length - 1)]));
    assert.deepEqual(watched.world.state, decoder.state);
    assert.ok(shown > 100, 'each update shows');
  }
});

test('refuses records that end early', () => {
  assert.throws(() => new Watched([17, 17]).receive(walk.subarray(0, 40)), { name: 'ProtocolError' });
  assert.throws(() => new Watched([17, 17]).receive(Uint8Array.of(Receive.MAP, 0, 0)), { name: 'ProtocolError' });
});

test('follows the time that the server tells, between other news of the map', () => {
  const watched = new Watched([17, 17]);
  const text = [...new TextEncoder().encode('Inn'), 0];
  // Half past five in the morning, at 3125 ms a minute; then a field nobody knows.
  watched.receive(record(Receive.MAPSTATS, [1, ...text, 4, ...text, ...text, 5, 0, 0, 0, 0, 0, 0, 0x4d, 0x58, 0, 0, 0x0c, 0x35, 99, 1]));
  assert.equal(watched.world.time.hour, 12, 'noon until there is a sky');
  watched.receive(walk);
  assert.ok(watched.world.state);
});

const object = (layer: number, more: Partial<MapObject> = {}): MapObject => ({ layer, face: 1, flags: 0, ...more });

test('names squares as the server does, and what is on them', () => {
  const watched = new Watched([17, 17]);
  watched.receive(walk);
  const state = watched.world.state!;
  const { player, position } = state;
  const own = squareAt(state, player.x, player.y);
  assert.deepEqual([own.x, own.y, own.own], [...position, true]);
  assert.ok(own.named.some(({ name }) => name === 'Webtester'));
  assert.deepEqual(squareAt(state, player.x - 2, player.y + 1), { x: position[0] - 2, y: position[1] + 1, own: false, named: squareAt(state, player.x - 2, player.y + 1).named });
});

test('means the thing that is pointed at, but the ground behind a wall', () => {
  const watched = new Watched([17, 17]);
  watched.receive(walk);
  const state: MapState = watched.world.state!;
  const { x, y, level } = state.player;
  const on = (made: MapObject, at = level) => pointedAt(state, { placed: { id: 1, level: at, x: x + 1, y, object: made }, tile: [x + 2, y, level] });
  const steps = (square: ReturnType<typeof on>) => square && square.x - state.position[0];
  assert.equal(steps(on(object(5))), 1, 'a creature');
  assert.equal(steps(on(object(2))), 1, 'an item');
  assert.equal(steps(on(object(4))), 2, 'a wall');
  assert.equal(steps(on(object(4, { door: true }))), 1, 'a door');
  assert.equal(on(object(5), level + 1), undefined, 'another level');
  assert.equal(pointedAt(state, {}), undefined);
  assert.equal(pointedAt(state, { tile: [x, y, level + 1] }), undefined);
});

test('starts again with a new map after a packet that does not fit', () => {
  const places = starts(walk);
  const maps = places.slice(0, -1).filter((at) => walk[at] === Receive.MAP);
  const fresh = maps.filter((at) => walk[at + 5] === 1);
  assert.ok(fresh.length > 2);
  const watched = new Watched([17, 17]);
  watched.receive(walk.subarray(0, fresh[1]));
  assert.throws(() => watched.receive(record(Receive.MAP, [9])));
  const updates: MapUpdate[] = [];
  watched.world.shows = (update) => updates.push(update);
  watched.receive(walk.subarray(fresh[1]));
  assert.equal(updates[0]!.reset, true);
});

test('keeps the size within what can be drawn, also on fine and small screens', () => {
  assert.equal(sizeOf(1.5, 1), 1.5);
  assert.equal(sizeOf(2.7, 1.35 ** 5), 8);
  assert.equal(sizeOf(12, 1), 8, 'a large and fine screen');
  assert.equal(sizeOf(1, 0.1), 0.25);
  assert.equal(sizeOf(0.1, 0.5), 0.1, 'a small one still shows the whole view');
});

test('takes the table of walls from where the page has it, and asks for nothing if it has none', async (context) => {
  const asked: string[] = [];
  context.mock.method(globalThis, 'fetch', async (url: string) => { asked.push(url); return Response.json(TABLE); });
  const faces = [{ name: 'roof_brick.111', size: 1, crc: 1 }];
  const page = { letters: new TextEncoder(), async face(name: string) { return this.letters.encode(name); } };
  const plain = await artOf(page, faces, []);
  assert.deepEqual([plain.kinds, asked], [undefined, []]);
  assert.equal(new TextDecoder().decode(await plain.client.face(0)), 'roof_brick.111');
  for (const materials of ['/content/materials', 'https://art.example/materials/']) {
    const { kinds } = await artOf({ ...page, materials }, faces, []);
    assert.equal(new Mason((id) => ({ id }) as never, kinds).kinds?.of('roof_brick.111')?.shape, 'roof');
  }
  const { pictures } = (await artOf({ ...page, materials: '/content/materials' }, faces, [])).kinds!;
  assert.deepEqual(pictures['clay'], ['/content/materials/clay.png', '/content/materials/clay-half.png']);
  // Neither what only rocks are of nor what has no pictures yet.
  assert.deepEqual(['rock', 'ice'].filter((name) => pictures[name]), []);
  asked.pop();
  assert.deepEqual(asked, ['/content/materials/kinds.json', 'https://art.example/materials/kinds.json']);
});
