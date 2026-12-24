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

/** The same grid around a tile, which is asked only once about each tile. */
export function remembered(grid: Grid, x: number, y: number): Grid {
  const side = 2 * SIGHT + 1;
  const memo = (ask: (level: number, x: number, y: number) => boolean) => {
    const levels = new Map<number, Uint8Array>();
    return (level: number, tx: number, ty: number) => {
      let known = levels.get(level);
      if (!known) levels.set(level, (known = new Uint8Array(side * side)));
      const at = (ty - y + SIGHT) * side + tx - x + SIGHT;
      if (known[at] === 0) known[at] = ask(level, tx, ty) ? 2 : 1;
      return known[at] === 2;
    };
  };
  return { opaque: memo((...tile) => grid.opaque(...tile)), ground: memo((...tile) => grid.ground(...tile)) };
}

const [STEP_X, STEP_Y, STEP_LEVEL] = [1, 2, 4] as const;

/**
 * Whether the line between the middles of two tiles is free, by the rule that the
 * server uses (package `sight` of tilewright-world):
 *
 * - The two tiles themselves never stop it, so one sees a wall and who stands in a doorway.
 * - It passes the corner of one tile that stops it, but not between two that meet there.
 * - It changes level halfway from one to the next, and the higher one must have no ground there.
 */
export function clear(grid: Grid, from: Spot, to: Spot): boolean {
  if (from[0] === to[0]) return flat(grid, from, to);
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
    const steps = (nextX === next ? STEP_X : 0) | (nextY === next ? STEP_Y : 0) | (nextLevel === next ? STEP_LEVEL : 0);
    // Of several steps at the same place any may come first, as long as one is only ever in free tiles.
    let reached = 1;
    for (let taken = 1; taken <= steps; taken += 1) if ((taken & ~steps) === 0) {
      const [l, sx, sy] = [taken & STEP_LEVEL ? level + up : level, taken & STEP_X ? x + right : x, taken & STEP_Y ? y + below : y];
      if (!free(l, sx, sy)) continue;
      for (const last of [STEP_X, STEP_Y, STEP_LEVEL]) {
        if ((taken & last) === 0 || (reached & (1 << (taken & ~last))) === 0) continue;
        if (last === STEP_LEVEL && grid.ground(Math.max(l, l - up), sx, sy)) continue;
        reached |= 1 << taken;
      }
    }
    if ((reached & (1 << steps)) === 0) return false;
    if (steps & STEP_LEVEL) [level, nextLevel] = [level + up, nextLevel + 2 * stepLevel];
    if (steps & STEP_X) [x, nextX] = [x + right, nextX + 2 * stepX];
    if (steps & STEP_Y) [y, nextY] = [y + below, nextY + 2 * stepY];
  }
}

/** The same rule on one level, which is most of the work of looking around. */
function flat(grid: Grid, [level, x, y]: Spot, [, toX, toY]: Spot): boolean {
  const [across, down] = [Math.abs(toX - x), Math.abs(toY - y)];
  const [right, below] = [Math.sign(toX - x), Math.sign(toY - y)];
  let [nextX, nextY] = [across === 0 ? Infinity : down || 1, down === 0 ? Infinity : across || 1];
  const [stepX, stepY] = [2 * nextX, 2 * nextY];
  if (across === 0 && down === 0) return true;
  for (;;) {
    const [goesX, goesY] = [nextX <= nextY, nextY <= nextX];
    // Between two tiles that meet at a corner nothing passes.
    if (goesX && goesY && grid.opaque(level, x + right, y) && grid.opaque(level, x, y + below)) return false;
    if (goesX) [x, nextX] = [x + right, nextX + stepX];
    if (goesY) [y, nextY] = [y + below, nextY + stepY];
    if (x === toX && y === toY) return true;
    if (grid.opaque(level, x, y)) return false;
  }
}
