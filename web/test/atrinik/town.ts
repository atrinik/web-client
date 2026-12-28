import type { FigureFiles } from '../../src/assets/figures.ts';
/** A small made-up place in pieces, without any content of the game. */
import type { Piece, PieceLook, PieceValue } from '@seraphinastudios/tilewright-pack/piece';
import { Pack } from '../../src/atrinik/pack.ts';

export const SIZE = 32;
type Thing = Partial<Omit<PieceLook, 'fields'>> & { readonly fields?: Readonly<Record<string, PieceValue>>; readonly z?: number };
export interface Spot { readonly ground?: Thing; readonly zone?: number; readonly things?: readonly Thing[]; readonly height?: number }
const OUTDOORS = { sky_above: 'open', light: 1280, weather_area: 'town' };
const INDOORS = { sky_above: 'sealed', light: 40, weather_area: 'town' };
const ELSEWHERE = { sky_above: 'open', light: 1280 };

/** Makes a piece by asking for each tile, x and y counted within it. Zone 1 is outdoors, 2 indoors, and 3 outdoors without weather. */
export function piece(at: (x: number, y: number) => Spot | undefined): Piece {
  const looks: PieceLook[] = [];
  const numbers = new Map<string, number>();
  const look = ({ fields = {}, z: _, ...rest }: Thing): number => {
    const name = JSON.stringify([rest, fields]);
    if (!numbers.has(name)) numbers.set(name, looks.push({ tag: '', layer: 'floor', subLayer: 0, body: 'none', opaque: false, roof: false, ownLayerOnly: false, ...rest, fields: new Map(Object.entries(fields)) }) - 1);
    return numbers.get(name)!;
  };
  const [ground, heights, zoneGrid] = [new Uint32Array(SIZE ** 2), new Int32Array(SIZE ** 2), new Uint32Array(SIZE ** 2)];
  const things: Piece['things'] = [];
  for (let tile = 0; tile < SIZE ** 2; tile += 1) {
    const spot = at(tile % SIZE, Math.floor(tile / SIZE));
    if (!spot) continue;
    if (spot.ground) ground[tile] = look(spot.ground) + 1;
    heights[tile] = spot.height ?? 0;
    zoneGrid[tile] = spot.zone ?? 1;
    for (const thing of spot.things ?? []) things.push({ tile, look: look(thing), z: thing.z ?? 0 });
  }
  return { chunkSize: SIZE, zones: [OUTDOORS, INDOORS, ELSEWHERE].map((zone) => new Map(Object.entries(zone))), looks, ground: [ground], heights, zoneGrid, things };
}

export const GRASS: Thing = { fields: { image: 'grass' } };
export const WALL: Thing = { layer: 'wall', opaque: true, body: 'square', fields: { image: 'wall' } };
export const ROOF: Thing = { layer: 'effect', roof: true, fields: { animation: 'roof', direction: 'east' } };

/** A house from 20 to 26 along x and y, with one more floor of nothing but its roof, on grass. */
const edge = (x: number, y: number) => x === 20 || x === 26 || y === 20 || y === 26;
const inHouse = (x: number, y: number) => x >= 20 && x <= 26 && y >= 20 && y <= 26;
export const STREET = piece((x, y) => (inHouse(x, y) ? { ground: GRASS, zone: 2, things: edge(x, y) ? [WALL] : [{ layer: 'item', fields: { image: 'table' } }] } : { ground: GRASS }));
export const ROOFS = piece((x, y) => (inHouse(x, y) ? { things: [ROOF] } : undefined));

export const pack = (release = 'v1.0.0', figures?: FigureFiles) => new Pack({
  schema: '', atlases: [], faces: Object.fromEntries(['grass', 'wall', 'table', 'roof.1', 'roof.3', 'man.1', 'door.1', 'door.2', 'rat.1', 'rat.2', 'slime.1'].map((name, at) => [name, [at + 1, 0, 0, 0, 1, 1] as const])),
}, {
  schema: '', release, animations: { roof: [9, 'roof.1', 'roof.1', 'roof.1', 'roof.3', ...Array<string>(5).fill('roof.1')], door: [1, 'door.1', 'door.2'], guard: [25, ...Array.from({ length: 25 }, (_, block) => (block > 16 ? ['rat.1', 'rat.2'] : ['man.1', 'man.1'])).flat()], bat: [25, ...Array<string>(50).fill('rat.1')], human_male: [9, ...Array<string>(9).fill('man.1')], rat: [9, ...Array<string>(4).fill('rat.1'), ...Array<string>(5).fill('rat.2')], rat_b: [1, 'rat.1'] },
}, undefined, undefined, figures);
