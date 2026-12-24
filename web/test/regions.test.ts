import assert from 'node:assert/strict';
import { test } from 'node:test';
import { average, Colors, type Color } from '../src/assets/colors.ts';
import { parseRegion, Uncovered } from '../src/assets/region.ts';
import { Exploration, isSeen } from '../src/classic/play/exploration.ts';
import { Receive } from '../src/classic/protocol/commands.ts';
import { PacketWriter } from '../src/classic/protocol/packet.ts';
import type { Session } from '../src/classic/session.ts';
import { tileKey, type MapObject, type MapState, type Tile } from '../src/classic/world/map.ts';
import { paint, RADIUS, SIDE } from '../src/world/minimap.ts';

const Op = { RESET: 0, BITMAP: 1, PATCH: 2, EMPTY: 3 };
const record = (operation: number, name: string) => new PacketWriter(Receive.REGION_EXPLORATION).u8(operation).string(name);
const body = (packet: PacketWriter) => packet.frame().subarray(3);

function explorer() {
  const sent: string[] = [];
  const session = {
    phase: 'playing',
    command: (packet: PacketWriter) => {
      const frame = Buffer.from(packet.frame());
      assert.deepEqual([frame[2], frame[3], ...frame.subarray(-3)], [25, 0, 0, 0, 0]);
      sent.push(frame.subarray(4, -3).toString());
    },
  };
  return { exploration: new Exploration(session as unknown as Session), take: () => sent.splice(0) };
}

test('what was seen adds up, bit by bit', () => {
  const { exploration } = explorer();
  exploration.receive(body(record(Op.BITMAP, '/a').u16(3).u16(3).u8(0b10).u8(1)));
  exploration.receive(body(record(Op.PATCH, '/a').u16(3).u16(3).u16(1).u16(0).u8(0b1000)));
  const seen = exploration.get('/a')!;
  const all = Array.from({ length: 9 }, (_, at) => isSeen(seen, at % 3, Math.floor(at / 3)));
  assert.deepEqual(all, [false, true, false, true, false, false, false, false, true]);
  assert.equal(isSeen(seen, 3, 0), false);
  exploration.receive(body(record(Op.RESET, 'somebody')));
  assert.equal(exploration.get('/a'), undefined);
});

test('a map of another size starts afresh, and there is an end to maps', () => {
  const { exploration } = explorer();
  exploration.receive(body(record(Op.BITMAP, '/0').u16(2).u16(1).u8(0b10)));
  exploration.receive(body(record(Op.PATCH, '/0').u16(20).u16(1).u16(1).u16(2).u8(1)));
  assert.deepEqual([exploration.get('/0')!.width, ...exploration.get('/0')!.bits], [20, 0, 0, 1]);
  for (let i = 1; i < 10_000; i += 1) exploration.receive(body(record(Op.BITMAP, `/${i}`).u16(1).u16(1).u8(1)));
  assert.throws(() => exploration.receive(body(record(Op.BITMAP, '/more').u16(1).u16(1).u8(1))), /too many/);
});

test('exploration that cannot be is refused', () => {
  const { exploration } = explorer();
  assert.throws(() => exploration.receive(body(record(9, '/a'))), /unknown/);
  assert.throws(() => exploration.receive(body(record(Op.BITMAP, '/a').u16(0).u16(3))), /size/);
  assert.throws(() => exploration.receive(body(record(Op.BITMAP, '/a').u16(257).u16(3))), /size/);
  assert.throws(() => exploration.receive(body(record(Op.BITMAP, '/a').u16(3).u16(3).u8(1))), /ends early/);
  assert.throws(() => exploration.receive(body(record(Op.PATCH, '/a').u16(3).u16(3).u16(1).u16(2).u8(1))), /outside/);
});

test('history is asked for a few maps at a time, and again if no answer comes', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const tick = () => { now += 125; t.mock.timers.tick(125); };
  const { exploration, take } = explorer();
  exploration.want(['/1', '/2', '/3', '/4', '/5']);
  assert.deepEqual(take(), ['/1', '/2', '/3', '/4']);
  tick();
  assert.deepEqual([take(), exploration.asking.value], [['/5'], true]);
  for (const path of ['/1', '/3', '/4', '/5']) exploration.receive(body(record(Op.EMPTY, path)));
  tick();
  assert.deepEqual(take(), []);
  for (let i = 0; i < 40; i += 1) tick();
  assert.deepEqual(take(), ['/2']);
  exploration.receive(body(record(Op.BITMAP, '/2').u16(1).u16(1).u8(1)));
  // Known by now, but one that only came by itself is still asked for.
  exploration.receive(body(record(Op.BITMAP, '/6').u16(2).u16(1).u8(1)));
  exploration.want(['/2', '/6']);
  assert.deepEqual(take(), ['/6']);
  exploration.receive(body(record(Op.EMPTY, '/6')));
  tick();
  assert.equal(exploration.asking.value, false);
  exploration.want(['/7']);
  assert.deepEqual(take(), ['/7']);
  exploration.stop();
  for (let i = 0; i < 50; i += 1) tick();
  assert.deepEqual(take(), []);
});

const DEF = `pixel_size 3
map_size_x 24
map_size_y 24
map 48 0 /w/world_2_1_-1 cave,world
map 0 0 /w/world_1_1_-1
map 0 0 /w/world_1_1_-2
map 0 0 /w/world_1_1_-1
label 4b 6 town [font=serif 14]Two\\nTowns[/font]
label 4b 6 town [font=serif 14]Two\\nTowns[/font]
tooltip 0 0 6 6 smith The smith.
tooltip 6c 6 6 6 inn The inn.
t_outline #ff0000 2
tooltip 0 0 6 ffffffee broken Nothing.
`;

test('the description of a region is read', () => {
  const region = parseRegion(DEF);
  assert.equal(region.pixel, 3);
  assert.deepEqual([...region.maps], [['/w/world_2_1_-1', { x: 72, y: 0 }], ['/w/world_1_1_-1', { x: 0, y: 0 }], ['/w/world_1_1_-2', { x: 0, y: 0 }]]);
  assert.deepEqual([...region.ground], ['/w/world_2_1_-1', '/w/world_1_1_-1']);
  assert.deepEqual(region.labels, [{ x: 75, y: 6, text: 'Two\nTowns' }]);
  assert.deepEqual(region.places.map(({ text, x, width }) => [text, x, width]), [['The smith.', 0, 6], ['The inn.', 108, 6]]);
  assert.throws(() => parseRegion('map 0 0 /a'), /invalid/);
  assert.throws(() => parseRegion('pixel_size 3\nmap 0 zz /a'), /invalid/);
});

test('only what was seen is uncovered, names included', () => {
  const region = parseRegion(DEF);
  const seen = (paths: Record<string, number>) => new Uncovered(region, 144, 72, (path) => {
    const at = paths[path];
    if (at === undefined) return undefined;
    const bits = new Uint8Array(72);
    bits[at >> 3] = 1 << (at & 7);
    return { width: 24, height: 24, bits };
  });
  const none = seen({ '/w/world_1_1_-2': 0 });
  assert.deepEqual([none.box, none.labels, none.places, none.cells.some((cell) => cell !== 0)], [undefined, [], [], false], 'another floor shows nothing');
  const smith = seen({ '/w/world_1_1_-1': 25 });
  assert.deepEqual(smith.box, { left: 3, top: 3, right: 6, bottom: 6 });
  assert.deepEqual([smith.columns, smith.rows, smith.cells.indexOf(255), smith.cells.filter((cell) => cell !== 0).length], [48, 24, 49, 1]);
  assert.deepEqual([smith.labels, smith.places.map(({ text }) => text)], [[], ['The smith.']]);
  const town = seen({ '/w/world_2_1_-1': 24 + 2 });
  assert.deepEqual([town.labels.length, town.places], [1, []]);
  const whole = new Uncovered(region, 144, 72);
  assert.deepEqual([whole.box, whole.labels.length, whole.places.length], [{ left: 0, top: 0, right: 144, bottom: 72 }, 1, 2]);
});

test('colours are those of the opaque pixels', () => {
  const rgba = new Uint8Array(8 * 4 * 4);
  for (let y = 0; y < 4; y += 1) for (let x = 4; x < 8; x += 1) rgba.set([200, 100, 50, x < 6 ? 255 : 0], (y * 8 + x) * 4);
  const pixels = { width: 8, height: 4, rgba };
  assert.deepEqual(average(pixels, 4, 0, 4, 4), { red: 200, green: 100, blue: 50, cover: 8 / 576 });
  assert.deepEqual(average(pixels, 0, 0, 4, 4), { red: 0, green: 0, blue: 0, cover: 0 });
  const colors = new Colors([{ name: 'a', size: 1, crc: 5 }, { name: 'b', size: 1, crc: 6 }], {
    schema: '', atlases: [{ file: 'one', width: 8, height: 4 }], faces: { a: [5, 0, 4, 0, 4, 4], b: [7, 0, 4, 0, 4, 4] },
  });
  colors.atlas('one', pixels);
  assert.deepEqual([colors.get(0)?.red, colors.get(1), colors.changed.value], [200, undefined, 1], 'another file of the same name is no source');
});

test('the small map shows the ground, walls and ways out around the player', () => {
  const object = (layer: number, face: number, more: Partial<MapObject> = {}): [number, MapObject] => [layer, { layer, face, flags: 0, ...more }];
  const tile = (objects: [number, MapObject][], fog = false) => ({ fog, objects: new Map(objects) }) as unknown as Tile;
  const level = new Map([
    [tileKey(100, 50), tile([object(0, 1)])],
    [tileKey(101, 50), tile([object(0, 1)], true)],
    [tileKey(100, 51), tile([object(0, 1), object(4, 2)])],
    [tileKey(99, 50), tile([object(0, 1), object(4, 2, { door: true })])],
    [tileKey(100, 49), tile([object(0, 1, { exit: true })])],
    [tileKey(98, 50), tile([object(7, 2, { roof: true })])],
    [tileKey(100 + RADIUS + 1, 50), tile([object(0, 1)])],
  ]);
  const state = { player: { x: 100, y: 50, level: 2 }, levels: new Map([[2, level]]) } as unknown as MapState;
  const colors: Record<number, Color> = { 1: { red: 100, green: 80, blue: 60, cover: 1 }, 2: { red: 0, green: 0, blue: 0, cover: 0.1 } };
  const pixels = paint(state, ({ face }) => colors[face]);
  const at = (dx: number, dy: number) => [...pixels.subarray(((dy + RADIUS) * SIDE + dx + RADIUS) * 4).subarray(0, 4)];
  assert.deepEqual(at(0, 0), [100, 80, 60, 255]);
  assert.deepEqual(at(1, 0), [55, 44, 33, 255], 'darker when remembered');
  assert.deepEqual(at(0, 1), [76, 76, 76, 255], 'a wall hides the ground and is lighter than its art');
  assert.deepEqual([at(-1, 0), at(0, -1)], [[214, 150, 84, 255], [255, 214, 90, 255]]);
  assert.deepEqual([at(-2, 0)[3], at(5, 5)[3], pixels.filter((value, i) => i % 4 === 3 && value > 0).length], [0, 0, 5]);
});
