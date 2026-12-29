import type { Pixels } from './art.ts';

/**
 * The old pictures of ground that ends in tufts or crumbs, which the maps lay over the ground beside it. For each how much there is at the
 * corners of the tile, 0 to 9, rear, right, left and front, and in its middle: measured on the pictures, of which nothing else is used.
 * They belong to floors of these soils, the first of which they are of where none is beside them.
 */
export const EDGES: readonly { readonly soils: readonly string[]; readonly pieces: Readonly<Record<string, string>> }[] = [
  {
    soils: ['grass'], pieces: {
      'grassd_m1.101': '68972', 'grassd_m2.101': '68972', 'grassd_m3.101': '51776', 'grassd_m4.101': '97615', 'grassd_m5.101': '15494',
      'grassd_m6.101': '69064', 'grassd_m7.101': '01573', 'grassd_m8.101': '19194', 'grassd_m9.101': '92817', 'grassd_m10.101': '98004',
      'grassd_m11.101': '02031', 'grassd_m12.101': '09000', 'grassd_m13.101': '20000', 'grassd_m14.101': '01109', 'grass_leafm1.101': '99005',
      'grass_leafm2.101': '80507', 'grass_leafm3.101': '98502', 'grass_leafm4.101': '95802', 'grass_leafm5.101': '54459', 'grass_leafm6.101': '69076',
      'grass_leafm7.101': '02494', 'grass_leafm8.101': '84505', 'grass_leafm9.101': '27783', 'grass_leafm10.101': '27783',
      'grass_leafm11.101': '94603', 'grass_leafm12.101': '05793', 'grass_leafm13.101': '69588', 'grass_leafm14.101': '65988',
      'grass_thick_m1.101': '94414', 'grass_thick_m2.101': '18695', 'grass_thick_m3.101': '39153', 'grass_thick_m4.101': '89213',
      'grass_thick_m5.101': '41965', 'grass_thick_m6.101': '21994', 'grass_thick_m7.101': '29294', 'grass_thick_m8.101': '92913',
      'grass.111': '22994', 'grass.121': '31953', 'grass.122': '00901', 'grass.131': '82924', 'grass.141': '94514', 'grass.142': '90002',
      'grass.151': '89224', 'grass.161': '39153', 'grass.162': '09001', 'grass.171': '29294', 'grass.181': '18695', 'grass.182': '00093',
    },
  },
  {
    soils: ['sand', 'sandstone', 'gravel'], pieces: {
      'sand_dm1.101': '01093', 'sand_dm2.101': '08001', 'sand_dm3.101': '94004', 'sand_dm4.101': '00019', 'sand_dm5.101': '06082',
      'sand_dm6.101': '99003', 'sand_dm7.101': '00695', 'sand_dm8.101': '80709', 'sand_dm9.101': '06083', 'sand_dm10.101': '98004',
      'sand_dm11.101': '00695', 'sand_dm12.101': '40509', 'sand_dm13.101': '50369', 'sand_dm14.101': '87904', 'sand_dm15.101': '89051',
      'sand_dm16.101': '07584', 'sand_dm17.101': '98883', 'sand_dm18.101': '97761', 'sand_dm19.101': '58154', 'sand_dm20.101': '16595',
      'sand_dm21.101': '87785', 'sand_dm22.101': '64877',
    },
  },
  {
    soils: ['dirt'], pieces: {
      'earth_m1.101': '68156', 'earth_m2.101': '64879', 'earth_m3.101': '17695', 'earth_m4.101': '87865', 'earth_m5.101': '03065',
      'earth_m6.101': '00019', 'earth_m7.101': '52007', 'earth_m8.101': '09002', 'earth_m9.101': '08094', 'earth_m10.101': '89006',
      'earth_m11.101': '00578', 'earth_m12.101': '50409', 'earth_m13.101': '08094', 'earth_m14.101': '89008', 'earth_m15.101': '00589',
      'earth_m16.101': '50308', 'earth_m17.101': '40259', 'earth_m18.101': '89909', 'earth_m19.101': '88098', 'earth_m20.101': '08897',
      'earth_m21.101': '99995', 'earth_m22.101': '98974',
    },
  },
];

/** Which of them are of grass that stands upright, by a floor with the same. On short grass, that is what they show. */
const TALL = [[/^grass_thick_m/, 'grass_thick1.101'], [/^grass\.1[1-9]\d$/, 'grass.101']] as const;
export const tallOf = (piece: string): string | undefined => TALL.find(([names]) => names.test(piece))?.[1];

/** Pixels of the world that a tile is wide and high as it is drawn. */
const [WIDE, HIGH] = [48, 24] as const;
/** The line of an edge is the same again after so many tiles along x and y. */
const AFTER = 4;
/** What of a tile is covered: where that is above this, half way between a corner that is and one that is not. */
const LEAST = 0.5;
/** How uneven the line is: patches and single tufts, by their number along a tile, and blades of grass. */
const ROUGH = [[2, 0.5], [6, 0.3]] as const;
const BLADES = 0.22;
/** How dark the ground is beside the edge, and up to where. */
const [SHADE, REACH] = [0.34, 0.13] as const;
const DARK = [16, 15, 8] as const;

const soft = (part: number) => (part <= 0 ? 0 : part >= 1 ? 1 : part * part * (3 - 2 * part));
const wrap = (value: number, end: number) => ((value % end) + end) % end;
/** A number from 0 to 1 for a point, the same in every browser. */
export function chance(x: number, y: number, salt: number): number {
  let hash = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(salt, 1274126177);
  hash = Math.imul(hash ^ (hash >>> 13), 1103515245);
  return ((hash ^ (hash >>> 16)) >>> 0) / 2 ** 32;
}

/** Uneven values from -0.5 to 0.5 that are the same again after `width` and `height` squares. */
function uneven(x: number, y: number, width: number, height: number, salt: number): number {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [a, b] = [soft(x - i), soft(y - j)];
  const at = (dx: number, dy: number) => chance(wrap(i + dx, width), wrap(j + dy, height), salt);
  return (at(0, 0) * (1 - a) + at(1, 0) * a) * (1 - b) + (at(0, 1) * (1 - a) + at(1, 1) * a) * b - 0.5;
}

/** Where the edge for a tile is in the picture for its way. `detail` is how many pixels there are for one of the world. */
export function edgeFrame(x: number, y: number, detail: number): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const [width, height] = [WIDE * detail, HIGH * detail];
  return { x: (wrap(y, AFTER) * AFTER + wrap(x, AFTER)) * width, y: 0, width, height };
}

/**
 * Draws an edge of a soil out of its picture: for one way, of which bit 0 is the rear corner, 1 the right, 2 the left and 3 the front one,
 * and for each place at which the line runs differently. It goes on from tile to tile, as all of them go by the corners that they share.
 */
export function edges(soil: Pixels, detail: number, blades: boolean, way: number): Pixels {
  const [wide, high] = [WIDE * detail, HIGH * detail];
  const [width, height] = [wide * AFTER ** 2, high];
  const rgba = new Uint8ClampedArray(width * height * 4);
  const at = (corner: number) => (way >> corner) & 1;
  for (let y = 0; y < AFTER; y += 1) for (let x = 0; x < AFTER; x += 1) {
    const [left, top] = [(x - y) * wide / 2, (x + y) * high / 2];
    for (let row = 0; row < high; row += 1) for (let column = 0; column < wide; column += 1) {
      // The picture repeats after one tile, so its pixels are the nearest ones to the tile. Half of them are beyond it, but for the border.
      const [right, down] = [wrap(column + 0.5 - left + wide / 2, wide) - wide / 2, wrap(row + 0.5 - top, high)];
      if (Math.abs(right) / (wide / 2) + Math.abs(down - high / 2) / (high / 2) > 1.1) continue;
      const [u, v] = [down / high + right / wide, down / high - right / wide].map((part) => Math.max(0, Math.min(1, part))) as [number, number];
      const [px, py] = [left + right - 0.5, top + down - 0.5];
      let rough = ROUGH.reduce((sum, [squares, much], salt) => sum + much * uneven((x + u) * squares, (y + v) * squares, AFTER * squares, AFTER * squares, salt), 0);
      if (blades) rough += BLADES * uneven(px / detail / 2, py / detail / 6, WIDE * AFTER / 2, HIGH * AFTER / 6, 7);
      const from = (wrap(py, soil.height) * soil.width + wrap(px, soil.width)) * 4;
      const covered = way === 0 ? 1.15 - 2.2 * Math.hypot(u - 0.5, v - 0.5) : (at(0) * (1 - u) + at(1) * u) * (1 - v) + (at(2) * (1 - u) + at(3) * u) * v;
      const line = covered - LEAST + rough * (way === 0 ? 0.6 : 1);
      const [cover, shade] = [soft(line / 0.07 + 0.5), SHADE * soft((line + REACH) / REACH)];
      const alpha = cover + shade * (1 - cover);
      if (alpha < 0.01) continue;
      const to = (row * width + (y * AFTER + x) * wide + column) * 4;
      for (let c = 0; c < 3; c += 1) rgba[to + c] = (soil.rgba[from + c]! * cover + DARK[c]! * shade * (1 - cover)) / alpha;
      rgba[to + 3] = alpha * 255;
    }
  }
  return { width, height, rgba };
}

/** Whether the old edges are the same for two soils. */
export const isAlike = (one: string | undefined, other: string | undefined): boolean =>
  one === other || EDGES.some(({ soils }) => soils.includes(one!) && soils.includes(other!));
