import type { Point } from '@seraphinastudios/tilewright-render';
import { TILE_WIDTH } from './grid.ts';

const HALF = TILE_WIDTH / 2;

/**
 * The point of a picture that lies on the front corner of the tiles it stands on, in its own pixels from its top left.
 *
 * The art is drawn to begin at the left edge of its tile, or of the box around all of its tiles, and only a picture that
 * is wider than that lies on the middle of it. Most are cut off at the right and not at the left, so their own middle says
 * nothing. The lower edge is on the front corner. All of this goes for the picture as large and as turned as it shows,
 * and which way it is turned makes no difference to the box around it.
 * Every picture gets a pivot, for Tilewright rounds those with one in another way than those without.
 */
export function pivotOf({ width, height }: { readonly width: number; readonly height: number }, [along, deep]: readonly [number, number] = [1, 1], [wide, high]: readonly [number, number] = [1, 1], degrees = 0): Point {
  const turn = (degrees * Math.PI) / 180;
  const [sin, cos] = [Math.abs(Math.sin(turn)), Math.abs(Math.cos(turn))];
  const [across, up] = [width * wide, height * high];
  const [turned, tall] = [across * cos + up * sin, across * sin + up * cos];
  // By whole pixels, or a frame of odd width would shift by half of one against the others.
  const over = Math.floor(Math.max(0, Math.round(turned) - (along + deep) * HALF) / 2);
  // Tilewright turns the picture about its middle, once it is in its place.
  return [(along * HALF + over + (across - turned) / 2) / wide, (up + tall) / 2 / high];
}
