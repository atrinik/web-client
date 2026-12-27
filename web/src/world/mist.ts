import type { SkyTime } from './sky.ts';
import { daylight } from './look.ts';

/** How far one sees where fog or a storm hides what is further away. */
export interface Sight {
  /** In tiles. */
  readonly tiles: number;
  /** How thick the fog beyond is, 0 to 1. */
  readonly thick: number;
}

/** So many tiles before the end of sight the fog begins, and so many behind it nothing gets thicker any more. */
const [BEFORE, BEHIND] = [2.5, 1.5];
/** Ground and walls still show through the thickest fog. */
const THICKEST = 0.8;
/** So fast its edge moves, in tiles a second. */
const PACE = 2;
/** Fog by the brightest day, and in the darkest night. */
const [DAY, NIGHT] = [[202, 209, 216], [34, 40, 54]] as const;

/** The colour of fog at a time of the day, as bright as the light that is in it. */
export function mistColor(time: SkyTime): readonly number[] {
  const { sky, ambient } = daylight(time);
  const bright = Math.min(1, Math.max(0, (sky.open![1] + ambient[1] - 0.14) / 0.5));
  return DAY.map((day, at) => Math.round(NIGHT[at]! + (day - NIGHT[at]!) * bright));
}

/**
 * The fog that closes in around the player: clear in the middle, and thick from where the server tells of nobody any more.
 * It lies over the finished world and under the names, and costs nothing for each tile.
 */
export class Mist {
  readonly element = document.createElement('div');
  /** What shows now. */
  #tiles = Infinity;
  #thick = 0;
  #at = -Infinity;
  #style = '';

  constructor() {
    this.element.className = 'mist';
    this.element.hidden = true;
  }

  /**
   * `place` is where the player stands on the page, and `aside` and `below` are the points as many tiles away as are asked for, to
   * the side and towards the bottom of the screen: a circle on the ground is an ellipse there. `jumped`: the player is in another place.
   */
  frame(now: number, sight: Sight | undefined, time: SkyTime, jumped: boolean, place: readonly [number, number], away: (tiles: number) => readonly [right: number, down: number]): void {
    const step = jumped ? Infinity : Math.max(0, now - this.#at) / 1000;
    this.#at = now;
    const goal = sight?.thick ?? 0;
    this.#thick += Math.max(-step, Math.min(step, goal - this.#thick));
    // Without any fog there is no edge that could move.
    if (sight) this.#tiles = this.#tiles === Infinity ? sight.tiles : this.#tiles + Math.max(-PACE * step, Math.min(PACE * step, sight.tiles - this.#tiles));
    if (this.#thick <= 0) {
      this.#tiles = Infinity;
      if (!this.element.hidden) this.element.hidden = true;
      return;
    }
    const [across, down] = away(this.#tiles + BEHIND);
    const from = (this.#tiles - BEFORE) / (this.#tiles + BEHIND);
    const color = mistColor(time).join(' ');
    const [near, half, full] = [from, (from + 1) / 2, 1].map((part) => `${(part * 100).toFixed(1)}%`);
    const veil = (part: number) => `rgb(${color} / ${(part * THICKEST * this.#thick).toFixed(3)})`;
    const style = `radial-gradient(${across.toFixed(1)}px ${down.toFixed(1)}px at ${place[0].toFixed(1)}px ${place[1].toFixed(1)}px, ${veil(0)} ${near}, ${veil(0.55)} ${half}, ${veil(1)} ${full})`;
    if (style !== this.#style) this.element.style.background = this.#style = style;
    if (this.element.hidden) this.element.hidden = false;
  }
}
