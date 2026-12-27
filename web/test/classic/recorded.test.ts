import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import type { World } from '@seraphinastudios/tilewright-render';
import { Cover, type Structure } from '../../src/world/cover.ts';
import { tileKey, tileX, tileY } from '../../src/world/map.ts';
import { Scene, type Sprites } from '../../src/world/scene.ts';
import { mason } from '../kinds-table.ts';
import { FakeWorld } from '../fake-world.ts';
import { Receive } from '../../src/classic/protocol/commands.ts';
import { readCover } from '../../src/classic/world/cover.ts';
import { MapDecoder } from '../../src/classic/world/map.ts';

/** What the renderer was told, in an order and with numbers that do not depend on how it came about. */
function told(world: FakeWorld): Record<string, unknown> {
  const settings = Object.entries(world.set).filter(([name]) => name !== 'setLight' && name !== 'setGrade')
    .map(([name, values]) => [name, [...values].filter(([key]) => name !== 'setLevel' || key !== 0).sort(([a], [b]) => Number(a) - Number(b))]);
  const plain = (all: Iterable<Record<string, unknown>>) => [...all].map(({ id: _, flicker: __, alpha = 1, shadow, ...rest }) =>
    JSON.stringify({ ...rest, alpha, shadow: shadow && { strength: 1, ...shadow } })).sort();
  return { ...Object.fromEntries(settings), objects: plain(world.objects.values()), lights: plain(world.set['setLight']!.values()) };
}

/** Grids as text by tile, for the tiles around the player that every window has. */
function sparse(settings: unknown, player: { readonly x: number; readonly y: number }): unknown {
  return (settings as [unknown, Record<string, any> | null][]).map(([key, value]) => {
    const grid = value?.['heights'] ?? value;
    if (!grid?.origin) return [key, value];
    const { origin: [left, top], width, height, ...rest } = grid;
    const cells = new Map<string, string>();
    for (const [name, values] of Object.entries(rest as Record<string, ArrayLike<number | null>>)) {
      const channels = values.length / (width * height);
      for (let at = 0; at < values.length; at += 1) {
        if (values[at] === null || values[at] === 0) continue;
        const cell = Math.floor(at / channels);
        const [x, y] = [left + (cell % width), top + Math.floor(cell / width)];
        if (Math.max(Math.abs(x - player.x), Math.abs(y - player.y)) <= 30) cells.set(`${name} ${x} ${y} ${at % channels}`, String(values[at]));
      }
    }
    return [key, value?.['elevation'], cells];
  });
}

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
  let structure: Structure | undefined;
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

test('following the walk step by step shows the same as drawing each step afresh', () => {
  for (const names of [[], WALLS, [...WALLS, 'x', 'x', 'x']]) follow(names);
});

/** Names that the faces of the walk get by their numbers, since the packets hold no names. */
const WALLS = ['wall_stone4.d.111', 'wall_stone4.d.131', 'door_wood1.111', 'wall_stone4.d.141', 'wall_stone9_w.111', 'x', 'wall_stone2.d.181'];

function follow(names: readonly string[]): void {
  const art: Sprites = {
    get: (face) => ({ texture: { id: face } as never, frame: { x: 0, y: 0, width: 48, height: 23 } }), loading: () => false, outline: () => undefined, pieces: () => undefined, name: (face) => names[face % names.length] ?? 'x',
  };
  // The numbers of textures depend on what was seen first, so both scenes share them.
  const walls = mason();
  let shapes = 0;
  // Every animation has the same single picture, so that creatures and the player show too.
  const animations = Array.from({ length: 65_536 }, () => ({ name: '', facings: 1, faces: [1] }));
  const map = new MapDecoder(17, 17);
  const cover = new Cover();
  const world = new FakeWorld();
  const scene = new Scene(world as unknown as World, art, animations, cover, walls);
  // Much of what comes with a step is beyond the edge of this one.
  scene.screen = [960, 540];
  let structure: Structure | undefined;
  let now = 0;
  let palace = 0;
  for (const { command, body } of recorded()) {
    if (command === Receive.CELESTIAL_STRUCTURE) structure = readCover(body);
    if (command !== Receive.MAP) continue;
    const update = map.read(body);
    if (!update) continue;
    const covered = cover.apply(structure, update.state);
    structure = undefined;
    scene.apply(update, covered, (now += 10_000));
    scene.frame((now += 10_000));
    // The light of a step may come with the frame after it.
    scene.frame((now += 10_000));
    // Storeys that come into view are drawn after that, at least 80 objects in each frame.
    const above = [...update.state.levels].filter(([level]) => level > update.state.player.level).flatMap(([, tiles]) => [...tiles.values()]);
    for (let left = above.reduce((sum, { objects }) => sum + objects.size, 0); left > 0; left -= 80) scene.frame(now);
    // The palace stands beside the player: its storeys must not roof over the open sky around it.
    const { player, levels } = update.state;
    if (update.state.info.path.endsWith('world_5_44') && cover.get(player.level, tileKey(player.x, player.y)) === 0) {
      const solid = world.set['setWalls']!.get(player.level + 2);
      const covered = [...solid.floors].flatMap((value, at) => value === 0 ? [] : [tileKey(solid.origin[0] + (at % solid.width), solid.origin[1] + Math.floor(at / solid.width))]);
      assert.ok(covered.every((key) => levels.get(player.level + 1)!.has(key) || levels.get(player.level + 2)?.has(key)), 'a roof over nothing');
      palace += 1;
    }
    const afresh = new FakeWorld();
    const other = new Scene(afresh as unknown as World, art, animations, cover, walls);
    other.apply({ ...update, reset: true }, new Set(), now);
    other.frame(now + 10_000);
    const [ours, theirs] = [told(world), told(afresh)];
    // The windows of sent tiles lie differently, so they are compared tile by tile.
    for (const name of ['objects', 'lights']) assert.deepEqual(ours[name], theirs[name], `${name} at packet ${now}`);
    for (const name of ['setHeights', 'setLevel', 'setWalls', 'setAmbient', 'setFog', 'setSky', 'setCutaway']) {
      assert.deepEqual(sparse(ours[name], update.state.player), sparse(theirs[name], update.state.player), `${name} at ${update.state.info.path}`);
    }
    shapes += [...world.objects.values()].filter((each) => each['shapes']).length;
  }
  assert.ok(palace > 5, `${palace}`);
  assert.equal(shapes > 0, names.length > 0);
}
