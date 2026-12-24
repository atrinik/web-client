import { cellOf, tileX, tileY, type MapState } from './map.ts';

/** A living thing in view that can be a target. */
export interface Someone { readonly id: number; readonly friend: boolean; readonly x: number; readonly y: number; readonly level: number }

/** Everyone in view on the player's level, the nearest first. */
export function around(state: MapState): Someone[] {
  const { player } = state;
  const found: Someone[] = [];
  for (const [key, tile] of state.levels.get(player.level) ?? []) {
    if (!cellOf(state, tileX(key), tileY(key))) continue;
    for (const { target } of tile.objects.values()) {
      if (target) found.push({ ...target, x: tileX(key), y: tileY(key), level: player.level });
    }
  }
  const far = ({ x, y }: Someone) => Math.hypot(x - player.x, y - player.y);
  return found.sort((a, b) => far(a) - far(b) || a.id - b.id);
}
