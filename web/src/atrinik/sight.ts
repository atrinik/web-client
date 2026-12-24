/** What a line of sight meets. */
export interface Grid {
  /** Whether a tile stops sight: a wall or a closed door. */
  opaque(level: number, x: number, y: number): boolean;
  /** Whether a tile has ground, which hides the level below it. */
  ground(level: number, x: number, y: number): boolean;
}
export type Spot = readonly [level: number, x: number, y: number];

/** How far one sees, in tiles from one middle to the other. */
export const SIGHT = 18;

/**
 * Whether the line between the middles of two tiles is free, by the rule that the
 * server uses (package `sight` of tilewright-world):
 *
 * - The two tiles themselves never stop it, so one sees a wall and who stands in a doorway.
 * - It passes the corner of one tile that stops it, but not between two that meet there.
 * - It changes level halfway from one to the next, and the higher one must have no ground there.
 */
export function clear(grid: Grid, from: Spot, to: Spot): boolean {
  let [level, x, y] = from;
  const [levels, across, down] = to.map((end, i) => Math.abs(end - from[i]!)) as [number, number, number];
  const [up, right, below] = to.map((end, i) => Math.sign(end - from[i]!)) as [number, number, number];
  const same = (spot: Spot, l: number, sx: number, sy: number) => spot[0] === l && spot[1] === sx && spot[2] === sy;
  const free = (l: number, sx: number, sy: number) => same(from, l, sx, sy) || same(to, l, sx, sy) || !grid.opaque(l, sx, sy);
  // Along each axis the next edge comes after an odd number of halves of its length. The same denominator makes them whole numbers.
  const whole = (levels || 1) * (across || 1) * (down || 1);
  const part = (length: number) => (length === 0 ? Infinity : whole / length);
  const [stepLevel, stepX, stepY] = [part(levels), part(across), part(down)];
  let [nextLevel, nextX, nextY] = [stepLevel, stepX, stepY];
  const end = 2 * whole;
  for (;;) {
    const next = Math.min(nextLevel, nextX, nextY);
    if (next >= end) return true;
    const [moveX, moveY] = [nextX === next, nextY === next];
    /** The tiles that touch where the line is now. */
    const touched: (readonly [number, number])[] = [[x, y]];
    if (moveX) touched.push([x + right, y]);
    if (moveY) touched.push([x, y + below]);
    if (moveX && moveY) touched.push([x + right, y + below]);
    if (moveX && moveY && !free(level, x + right, y) && !free(level, x, y + below)) return false;
    if (nextLevel === next) {
      const higher = Math.max(level, level + up);
      if (!touched.some(([tx, ty]) => !grid.ground(higher, tx, ty) && free(level, tx, ty) && free(level + up, tx, ty))) return false;
      level += up;
      nextLevel += 2 * stepLevel;
    }
    if (moveX) [x, nextX] = [x + right, nextX + 2 * stepX];
    if (moveY) [y, nextY] = [y + below, nextY + 2 * stepY];
    if (!free(level, x, y)) return false;
  }
}
