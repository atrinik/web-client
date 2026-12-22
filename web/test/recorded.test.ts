import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { Receive } from '../src/protocol/commands.ts';
import { Cover, readCover, type CoverLevel } from '../src/world/cover.ts';
import { MapDecoder, tileKey, tileX, tileY } from '../src/world/map.ts';

/** What a local server sent on one walk: per packet a command, a length of four bytes and the body. */
function* recorded(): Generator<{ command: number; body: Uint8Array }> {
  const all = gunzipSync(readFileSync(new URL('recorded/walk.bin.gz', import.meta.url)));
  for (let at = 0; at < all.length;) {
    const size = all.readUInt32BE(at + 1);
    yield { command: all[at]!, body: all.subarray(at + 5, at + 5 + size) };
    at += 5 + size;
  }
}
const maps = () => [...recorded()].filter(({ command }) => command === Receive.MAP).map(({ body }) => body);

test('follows a recorded walk through towns, caves and floors', () => {
  const map = new MapDecoder(17, 17);
  const cover = new Cover();
  const places: string[] = [];
  let structure: readonly CoverLevel[] | undefined;
  let crossed = 0;
  const met = new Set<string>();
  for (const { command, body } of recorded()) {
    if (command === Receive.CELESTIAL_STRUCTURE) {
      structure = readCover(body);
      continue;
    }
    const before = map.state;
    const update = map.read(body);
    if (!update) continue;
    cover.apply(structure, update.state);
    structure = undefined;
    const { state } = update;
    const place = state.info.path.split('/').at(-1)!;
    if (places.at(-1) !== place) places.push(place);
    // The first byte is the kind of update; 2 leads to a neighbouring map.
    if (body[0] === 2) {
      crossed += 1;
      assert.equal(update.reset, false);
      assert.ok(Math.hypot(state.player.x - before!.player.x, state.player.y - before!.player.y) < 2, 'the world stays where it is');
    }
    const own = state.levels.get(state.player.level)?.get(tileKey(state.player.x, state.player.y));
    assert.ok(own, `the player is on a tile of ${place}`);
    // A large map comes in parts; the player may be in a later one.
    if ([...own.objects.values()].some(({ name }) => name === 'Webtester')) met.add(place);
    for (const [level, keys] of update.changed) for (const key of keys) {
      const reach = Math.max(Math.abs(tileX(key) - state.player.x), Math.abs(tileY(key) - state.player.y));
      if (state.levels.get(level)?.has(key)) assert.ok(reach <= 24, `a changed tile ${reach} away`);
    }
  }
  assert.equal(crossed, 1);
  assert.deepEqual([...met], [...new Set(places)], 'the player shows everywhere');
  assert.deepEqual(places, [
    'world_7_56', 'world_2_67', 'world_7_57', 'world_7_56', 'world_4_53', 'hemlock_cave_0202', 'world_3_81_-1', 'world_5_44', 'world_1_67_1',
  ]);
});

test('refuses recorded packets that were cut short, and keeps its state', () => {
  const map = new MapDecoder(17, 17);
  for (const [number, body] of maps().entries()) {
    const { state } = map;
    // Every length of the first few packets, and a sample of the others.
    for (let size = 0; size < body.length; size += number < 3 ? 1 : 1 + Math.floor(body.length / 23)) {
      assert.throws(() => map.read(body.subarray(0, size)), { name: 'ProtocolError' }, `packet ${number} cut to ${size}`);
      assert.equal(map.state, state);
    }
    map.read(body);
  }
});

test('survives damaged packets', () => {
  // A small fixed generator, so that a failure can be repeated.
  let seed = 7;
  const random = (below: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % below;
  const all = maps();
  let refused = 0;
  for (let walk = 0; walk < 25; walk += 1) {
    const map = new MapDecoder(17, 17);
    for (const body of all) {
      const damaged = Uint8Array.from(body);
      damaged[random(damaged.length)] = random(256);
      const { state } = map;
      // Damage that still reads as a map leads elsewhere, so the packets after it may not fit either.
      for (const each of [damaged, body]) {
        try {
          map.read(each);
          break;
        } catch (error) {
          refused += 1;
          assert.equal((error as Error).name, 'ProtocolError', String(error));
          assert.equal(map.state, state);
        }
      }
    }
  }
  assert.ok(refused > 100, `${refused}`);
});
