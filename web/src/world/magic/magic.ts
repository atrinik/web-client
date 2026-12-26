import type { MapObject, MapUpdate } from '../map.ts';
import type { Look } from './looks.ts';
import type { Spell } from './names.ts';

/** Where something magical is: with somebody, by the number of their target or `self`, or at a point between tiles. With `on` it is along the weapon or bow in their hand, and nowhere while that is put away. */
export type At = { readonly who: string; readonly on?: 'weapon' | 'bow' } | {
  readonly level: number;
  /** (3, 4) is the middle of tile (3, 4). */
  readonly x: number;
  readonly y: number;
  /** On which floor of the tile it is; without one on the highest. */
  readonly subLayer?: number;
  /** Art pixels above that floor. */
  readonly height?: number;
};

/** Something that shows for as long as it is told, such as a spell that flies, a burning tile or a condition. */
export interface Lasting {
  /** The same one for as long as it is the same thing. */
  readonly key: string;
  readonly look: Look;
  readonly at: At;
}

/** Something that happens once, such as a hit. */
export interface Moment { readonly look: Look; readonly at: At }

/**
 * What a server tells of magic, for whichever server. Only what the player may know belongs in here: whatever it names is shown.
 * A source of the world without one keeps the old pictures.
 */
export interface Magic {
  /** Takes an update before it is drawn. `spellOf` tells which spell an object is, if it is one with an effect. The picture of such a one is not drawn, so it has to show here. */
  told(update: MapUpdate, spellOf: (object: MapObject) => Spell | undefined, nameOf: (object: MapObject) => string, now: number): void;
  /** Everything that lasts, asked for each frame. What is not in it any more burns out where it was. */
  lasting(now: number): Iterable<Lasting>;
  /** What has happened since it was last asked; each is given once. */
  happened(now: number): readonly Moment[];
}
