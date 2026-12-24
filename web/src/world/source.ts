import type { Cover } from './cover.ts';
import type { MapObject, MapState, MapUpdate } from './map.ts';
import type { SkyTime } from './sky.ts';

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
  /** Takes up more of the world that is there without a word from the server; nothing if there is no more for now. */
  fill(): MapUpdate | undefined;
  /** Whether something that is in sight belongs to the place, as its author built it; undefined where nothing tells. */
  fixed(level: number, x: number, y: number, object: MapObject): boolean | undefined;
}
