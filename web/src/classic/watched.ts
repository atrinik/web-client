import type { AnimationEntry } from '../assets/animations.ts';
import { NO_ART, type FaceEntry } from '../assets/art.ts';
import { Missing } from '../assets/files.ts';
import { Library } from '../assets/library.ts';
import type { Target } from '../controls.ts';
import { plain } from '../play/markup.ts';
import { wallKinds } from '../world/kinds.ts';
import { LayerKind, tileKey, type MapState } from '../world/map.ts';
import { Receive } from './protocol/commands.ts';
import { PacketReader } from './protocol/packet.ts';
import { Clock } from './world/sky.ts';
import { ClassicWorld } from './world/world.ts';

/** The kind of a MAPSTATS field that tells the time. */
const TIME = 5;

export interface Someone { readonly name: string; readonly health: number | undefined; readonly friend: boolean | undefined }

/** A square of the map that the watched character is on. */
export interface Square {
  /** In the server's coordinates of that map; outside of it on a neighbouring one. */
  readonly x: number;
  readonly y: number;
  /** Whether the character stands there. */
  readonly own: boolean;
  /** Everything there that has a name. */
  readonly named: readonly Someone[];
}

/** What the page brings of the content that it shows. */
export interface Brought {
  /** The PNG of a face, by its name. */
  face(name: string): Promise<Uint8Array>;
  /** The address of the folder `materials/` of an `atrinik/content` release. Without it, walls and roofs are flat pictures. */
  readonly materials?: string;
}

export async function artOf(page: Brought, faces: readonly FaceEntry[], animations: readonly AnimationEntry[]): Promise<Library> {
  const missing = (name: string) => Promise.reject(new Missing(name));
  return new Library({ face: (number) => page.face(faces[number]!.name), text: missing, get: missing }, faces, animations, NO_ART, undefined, await wallKinds(page.materials, false));
}

/** The renderer refuses a view with larger pixels, whatever the screen's own are. */
const LARGEST = 8;
const SMALLEST = 0.25;

/** The size to draw in, in the screen's pixels: so much larger than what shows the whole view, within limits. */
export const sizeOf = (whole: number, scale: number): number => Math.min(LARGEST, Math.max(Math.min(SMALLEST, whole), whole * scale));

/** What a square of the player's own level holds; its place is that of the scene. */
export function squareAt(state: MapState, x: number, y: number): Square {
  const { player, position } = state;
  const named: Someone[] = [];
  for (const { name, health, target } of state.levels.get(player.level)?.get(tileKey(x, y))?.objects.values() ?? []) {
    if (name && plain(name)) named.push({ name: plain(name), health, friend: target?.friend });
  }
  return { x: position[0] + x - player.x, y: position[1] + y - player.y, own: x === player.x && y === player.y, named };
}

/** The square that is meant by pointing: the one a creature or thing is on, or else the ground, which may be behind a wall. */
export function pointedAt(state: MapState, { placed, tile }: Target): Square | undefined {
  const kind = placed && placed.object.layer % 7;
  const thing = placed && (placed.object.door || placed.object.exit || kind === LayerKind.ITEM || kind === LayerKind.ITEM2 || kind === LayerKind.LIVING) ? placed : undefined;
  const [x, y, level] = thing ? [thing.x, thing.y, thing.level] : tile ?? [0, 0, NaN];
  return level === state.player.level ? squareAt(state, x, y) : undefined;
}

/** The world of somebody else's game, from the packets that their server sent them. */
export class Watched {
  readonly world: ClassicWorld;
  readonly #clock = new Clock();

  /** `size` is the width and height of the view that they asked their server for. */
  constructor(size: readonly [number, number]) {
    const nobody = { phase: 'playing', mapPieces: false, command() {} } as const;
    this.world = new ClassicWorld(nobody, () => this.#clock.read(performance.now()), () => {}, size);
  }

  /**
   * Takes packets as the gateway's `-record` writes them: a command, a length of four bytes and the body each.
   * Throws at one that does not fit; then all has to start again with a packet of a new map.
   */
  receive(records: Uint8Array): void {
    const reader = new PacketReader(records);
    while (reader.remaining > 0) {
      const command = reader.u8();
      const body = reader.bytes(reader.u32());
      if (command === Receive.MAPSTATS) this.#time(body);
      else this.world.receive({ command, body });
    }
  }

  #time(body: Uint8Array): void {
    const reader = new PacketReader(body);
    while (reader.remaining > 0) {
      const kind = reader.u8();
      if (kind === TIME) this.#clock.set(Number(reader.u64()), reader.u32(), performance.now());
      else if (kind >= 1 && kind <= 3) reader.string();
      else if (kind === 4) [reader.string(), reader.string()];
      else return; // Without knowing its length, nothing behind it can be read.
    }
  }
}
