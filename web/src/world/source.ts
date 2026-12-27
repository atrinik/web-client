import type { Cover } from './cover.ts';
import type { Magic } from './magic/magic.ts';
import type { MapObject, MapState, MapUpdate } from './map.ts';
import type { Posture } from './poses.ts';
import type { Sign } from './signs.ts';
import type { SkyTime } from './sky.ts';
import type { Sight } from './mist.ts';
import type { Climes } from './magic/skies.ts';

/** Where the player's character is right now, between tiles: (3, 4) is the middle of tile (3, 4). */
export interface Live {
  readonly level: number;
  readonly x: number;
  readonly y: number;
  /** Another number means that it was taken here and did not walk. */
  readonly jump: number;
  /** What to write above the head. */
  readonly label?: string;
  /** The health to show there, in percent. */
  readonly health?: number;
}

/** Somebody who is drawn where the source says for each frame, apart from the tiles. */
export interface Figure extends Omit<Live, 'jump'> {
  /** Another one is somebody else, or somebody who did not walk here. It is never used again. */
  readonly key: number;
  /** The number by which the target of the game is named. */
  readonly who?: number;
  /** A click means them even where only a wall shows before them. */
  readonly canBeAttacked?: boolean;
  /** The player can talk to them, which a sign tells. */
  readonly canTalk?: boolean;
  /** It flies, so high above the ground in art pixels, and is there and gone at once. */
  readonly flies?: number;
  /** The same one for as long as they look the same. */
  readonly object: MapObject;
}

/** A flash of lightning. */
export interface Flash {
  /** Where it strikes, if the player knows the place. */
  readonly at?: { readonly level: number; readonly x: number; readonly y: number };
  /** How much of its light reaches the player, 0 to 1. */
  readonly light: number;
  /** How far away it is, in tiles. */
  readonly far: number;
}

/** What there is to draw of one game, wherever it comes from. */
export interface WorldSource {
  readonly state: MapState | undefined;
  /** When there is enough to show; nothing if there is as soon as the game begins. */
  readonly ready?: Promise<void>;
  /** The roofs. */
  readonly cover: Cover;
  /** Where sun and moon stand now. */
  readonly time: SkyTime;
  /** Is told of every change that the server sent. `covered` are the levels whose roofs changed with it. */
  shows: ((update: MapUpdate, covered: ReadonlySet<number>) => void) | undefined;
  /** Tells how large the world is on the screen, in art pixels. Not much more than that is needed. */
  view(width: number, height: number): void;
  /** Where to draw the player's character and what the view centres on, asked for each frame. Without it both glide from tile to tile. Nobody walks while the view is `dark`. */
  own?(now: number, dark: boolean): Live | undefined;
  /** When the player's character last shot, or tried to where the server does not tell, in the time of `performance.now()`. */
  shot?: number;
  /** Who else is there, asked for each frame after `own`. Without it they are objects on the tiles. */
  others?(now: number): readonly Figure[];
  /** Who has something else above the head, by `who`, and by `OWN_SIGN` for the player's character. Asked for each frame after `others`. */
  signs?(now: number): ReadonlyMap<number, Sign>;
  /** Who sits, by the same numbers as `signs`. Asked for each frame after `others`. */
  seats?(now: number): ReadonlyMap<number, Posture>;
  /** What there is of magic, hits and conditions. Without it spells keep their pictures. */
  readonly magic?: Magic;
  /** The name of the weather where the player is, if the server says what it is; empty for none. */
  readonly weather?: string;
  /** The weather around, where the server tells it for each area and not as a name. Asked for each frame; nothing while another place is on its way. */
  skies?(now: number): Climes | undefined;
  /** The flashes of lightning since the last time, asked for each frame. */
  flashes?(now: number): readonly Flash[];
  /** How far one sees, asked for each frame; nothing where neither fog nor a storm hides anything. */
  sight?(now: number): Sight | undefined;
  /** The player is somewhere else, of which nothing can be shown yet. */
  readonly hidden?: boolean;
  /** Takes up more of the world that is there without a word from the server; nothing if there is no more for now. Without `all` only what the last time left. */
  fill(all?: boolean): MapUpdate | undefined;
  /** The last `fill` left something for the next frame that does not show yet, so that no frame has all of the work. */
  readonly rest?: boolean;
  /** Whether something that is in sight belongs to the place, as its author built it; undefined where nothing tells. */
  fixed(level: number, x: number, y: number, object: MapObject): boolean | undefined;
}
