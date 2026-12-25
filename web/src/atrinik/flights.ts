import { UNITS_PER_TILE, type Shot } from '@atrinik/play-protocol';
import type { MapObject } from '../world/map.ts';
import type { Figure } from '../world/source.ts';

/** How long a tick of the server takes. */
const TICK_MS = 50;
/** How high above the ground something flies, in art pixels: about at the chest. */
const HIGH = 24;
/** Their keys begin above those of people, who are never so many. */
const FIRST = 2 ** 40;

interface Flight { readonly key: number; readonly from: NonNullable<Shot['from']>; readonly to: NonNullable<Shot['to']>; readonly since: number; readonly lasts: number; readonly object: MapObject }

/** Arrows, spells and whatever else flies. It is only to be seen: what it does, the server says when it arrives. */
export class Flights {
  #all: Flight[] = [];
  #next = FIRST;

  add({ from, to, ticks }: Shot, object: MapObject, now: number): void {
    if (!from || !to) return;
    // Nobody asks what to draw while the page is hidden.
    this.#drop(now);
    this.#all.push({ key: this.#next++, from, to, since: now, lasts: Math.max(1, ticks) * TICK_MS, object });
  }

  #drop(now: number): void { this.#all = this.#all.filter(({ since, lasts }) => now < since + lasts); }

  clear(): void { this.#all = []; }

  /** Where everything is now. */
  shown(now: number): Figure[] {
    this.#drop(now);
    return this.#all.map(({ key, from, to, since, lasts, object }) => {
      const part = Math.max(0, (now - since) / lasts);
      const between = (one: number, other: number) => (one + (other - one) * part) / UNITS_PER_TILE - 0.5;
      return { key, level: from.level, x: between(from.x, to.x), y: between(from.y, to.y), object, flies: HIGH };
    });
  }
}
