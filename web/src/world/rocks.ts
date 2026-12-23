import type { FaceInput, MoundShapeInput, TextureHandle } from '@seraphinastudios/tilewright-render';
import type { Pixels } from '../assets/art.ts';
import { rock, ROCK } from '../assets/rock.ts';
import { TILE_HEIGHT, TILE_WIDTH } from './grid.ts';

/** Which corners of a piece are high, from the back one with the sun: towards lower x and y, higher x, both, higher y. */
export type Rock = readonly [back: 0 | 1, right: 0 | 1, front: 0 | 1, left: 0 | 1];

/** The pieces of cave wall the maps know, by the ends of their names. Rock falls towards where one can walk. */
const PIECES: Readonly<Record<string, Rock>> = {
  '.101': [0, 0, 1, 0], '.111': [1, 1, 0, 0], '.121': [0, 0, 0, 1], '.131': [0, 1, 1, 0], '.141': [1, 0, 0, 0], '.151': [0, 0, 1, 1],
  '.161': [0, 1, 0, 0], '.171': [1, 0, 0, 1], '.181': [1, 1, 0, 1], 'b.121': [1, 1, 1, 0], 'b.141': [0, 1, 1, 1], 'b.161': [1, 0, 1, 1],
};

/** The piece of rock that a face shows, or nothing for all others, which stay pictures. */
export function rockOf(face: string): Rock | undefined {
  const end = /^wall_cave1(b?\.1\d1)$/.exec(face)?.[1];
  return end !== undefined && Object.hasOwn(PIECES, end) ? PIECES[end] : undefined;
}

/** The rock on the same foot this many tiles away, if there is any. */
export type RockNear = (dx: number, dy: number) => Rock | undefined;
/** How many art pixels higher the foot of that rock is, where the ground is uneven. */
export type RockAbove = (dx: number, dy: number) => number;

/** Art pixels from the foot of the rock to its top, which is uneven by some of this. */
const HIGH = 24;
const ROUGH = 0.5;
/** Squares along each side of a tile. */
const STEPS = 2;
/** How much brighter rock is at its top than at its foot. */
const [FOOT, RISE] = [0.84, 0.34];
/** The renderer shades upright sides. These stay a little darker than the slopes. */
const CUT = { south: 1.2, east: 1.4 } as const;
/** Tiles by which the foot of such a side stands out, so that nothing of the ground shows below it. */
const OUT = 0.04;

/** A number from -0.5 to 0.5 for a point of the map. */
function chance(x: number, y: number, salt: number): number {
  let hash = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(salt, 1274126177);
  hash = Math.imul(hash ^ (hash >>> 13), 1103515245);
  return ((hash ^ (hash >>> 16)) >>> 0) / 2 ** 32 - 0.5;
}

/** Four values at the corners of a tile, between them. */
const between = ([back, right, front, left]: readonly [number, number, number, number], u: number, v: number): number =>
  (back * (1 - u) + right * u) * (1 - v) + (left * (1 - u) + front * u) * v;

/** How high rock is within its tile. Pieces beside each other meet, for it depends on nothing but their corners and the place. */
function rise(rock: Rock, x: number, y: number, u: number, v: number): number {
  const flat = between(rock, u, v);
  if (flat === 0) return 0;
  const [px, py] = [Math.round((x + u) * STEPS), Math.round((y + v) * STEPS)];
  const uneven = ROUGH * chance(px, py, 77);
  // Where the rock is at its highest, ground or more rock may go on behind it, which must not show through a dip.
  return HIGH * Math.min(1, flat * 1.12) * (1 + (flat === 1 ? Math.max(0, uneven) : uneven));
}

/** Makes rock out of its pieces, and its art when it is first seen. */
export class Quarry {
  readonly #upload: (name: string, make: () => Pixels) => TextureHandle;

  constructor(upload: (name: string, make: () => Pixels) => TextureHandle) {
    this.#upload = upload;
  }

  /** What a piece at a tile of the map looks like: its slopes, and the sides where it ends high towards the viewer. */
  rock(piece: Rock, x: number, y: number, near: RockNear, above: RockAbove = () => 0): { readonly shapes: readonly MoundShapeInput[]; readonly faces: readonly FaceInput[] } {
    const texture = this.#upload('rock', () => rock(8));
    // On uneven ground, high corners are as high as at the highest of the pieces that share them.
    const lift = ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([cx, cy], at) =>
      (piece[at] ? Math.max(0, above(cx - 1, cy - 1), above(cx, cy - 1), above(cx - 1, cy), above(cx, cy)) : 0)) as unknown as readonly [number, number, number, number];
    const height = (u: number, v: number) => rise(piece, x, y, u, v) + between(lift, u, v);
    const heights: number[] = [];
    const shades: number[] = [];
    for (let j = -1; j <= STEPS + 1; j += 1) for (let i = -1; i <= STEPS + 1; i += 1) {
      const [dx, dy] = [i < 0 ? -1 : i > STEPS ? 1 : 0, j < 0 ? -1 : j > STEPS ? 1 : 0];
      const beside = dx === 0 && dy === 0 ? undefined : near(dx, dy);
      // Light falls on the edge by what goes on beyond it.
      const up = beside ? rise(beside, x + dx, y + dy, i / STEPS - dx, j / STEPS - dy) + above(dx, dy)
        : height(Math.max(0, Math.min(1, i / STEPS)), Math.max(0, Math.min(1, j / STEPS)));
      heights.push(up);
      if (dx === 0 && dy === 0) shades.push(FOOT + RISE * Math.min(1.3, up / HIGH));
    }
    const faces: FaceInput[] = [];
    const [, right, front, left] = piece;
    // The corners that a neighbour shares, as it has them.
    const [south, east] = [near(0, 1), near(1, 0)];
    const open = { south: (left && !south?.[0]) || (front && !south?.[1]), east: (front && !east?.[3]) || (right && !east?.[0]) };
    for (const way of ['south', 'east'] as const) if (open[way]) this.#side(height, way, Boolean(open.south && open.east), x, y, texture, faces);
    return { shapes: [{ kind: 'mound', steps: STEPS, heights, shades, relief: 1.4, texture, frame: { x: 0, y: 0, width: ROCK.across, height: ROCK.down }, repeat: [ROCK.across, ROCK.down] }], faces };
  }

  #side(height: (u: number, v: number) => number, way: 'south' | 'east', both: boolean, x: number, y: number, texture: TextureHandle, out: FaceInput[]): void {
    const [wide, high] = [ROCK.across + ROCK.margin[0], ROCK.down + ROCK.margin[1]];
    for (let step = 0; step < STEPS; step += 1) {
      const [from, to] = [step / STEPS, (step + 1) / STEPS].map((along) => {
        const [u, v] = way === 'south' ? [along, 1] : [1, 1 - along];
        return [u, v, height(u, v)] as const;
      }) as [readonly [number, number, number], readonly [number, number, number]];
      // Where both sides meet, so do their feet.
      const foot = ([u, v]: readonly [number, number, number]) => {
        const corner = both && u === 1 && v === 1;
        return [way === 'east' || corner ? u + OUT : u, way === 'south' || corner ? v + OUT : v, 0] as [number, number, number];
      };
      const corners = [from, to, foot(to), foot(from)] as const;
      // Its art lies on it as the viewer sees it, like that of the slopes.
      const seen = corners.map(([u, v, up]) => [(x + u - y - v) * TILE_WIDTH / 2, (x + u + y + v) * TILE_HEIGHT / 2 - up] as const);
      const [left, top] = [Math.min(...seen.map(([a]) => a)), Math.min(...seen.map(([, b]) => b))];
      const [startX, startY] = [Math.floor(left / ROCK.across) * ROCK.across, Math.floor(top / ROCK.down) * ROCK.down];
      const light = (up: number) => CUT[way] * (0.55 + 0.45 * Math.min(1, up / HIGH));
      out.push({
        texture, corners, uvs: seen.map(([a, b]) => [(a - startX) / wide, (b - startY) / high]) as unknown as FaceInput['uvs'],
        normal: way === 'south' ? [0, 1, 0] : [1, 0, 0], shade: corners.map(([, , up]) => light(up)) as unknown as FaceInput['shade'] & {},
      });
    }
  }
}
