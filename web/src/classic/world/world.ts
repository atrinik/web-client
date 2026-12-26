import { Cover, type Structure } from '../../world/cover.ts';
import type { MapObject, MapState, MapUpdate } from '../../world/map.ts';
import type { SkyTime } from '../../world/sky.ts';
import type { WorldSource } from '../../world/source.ts';
import { Receive } from '../protocol/commands.ts';
import type { Packet } from '../protocol/framer.ts';
import { VIEW_SIZE, type Session } from '../session.ts';
import { Area, canCheck } from './area.ts';
import { ClassicMagic } from '../magic.ts';
import { Composer, REACH } from './compose.ts';
import { readCover } from './cover.ts';
import { MapDecoder } from './map.ts';
import { Sky } from './sky.ts';
import { BrowserStore } from './store.ts';

/** How much further than it shows the maps are asked for: the length of a map, since a new list comes with each. */
const AHEAD = 26;
/** The pieces that this browser keeps, for all characters. */
const pieces = new BrowserStore();

/** The world of one game, from the packets that tell of it. */
export class ClassicWorld implements WorldSource {
  shows: WorldSource['shows'];
  readonly cover: Cover;
  readonly magic = new ClassicMagic();
  /** The name of the weather, which the server tells apart from the map. */
  sky: () => string = () => '';
  readonly #decoder: MapDecoder;
  /** The maps around the player as a whole, where the server gives them. */
  readonly #area: Area | undefined;
  readonly #composer: Composer;
  readonly #sky = new Sky();
  readonly #seconds: () => number | undefined;
  readonly #arrived: (state: MapState) => void;
  /** A list of maps that came between the parts of a map update. */
  #list: Uint8Array | undefined;
  /** The roofs that belong to the next map update. */
  #structure: Structure | undefined;

  /**
   * `seconds` gives the game's time, once it is known. `arrived` is called when an update shows.
   * `size` is the width and height of the view that the server was asked for.
   */
  constructor(
    session: Pick<Session, 'phase' | 'mapPieces' | 'command'>, seconds: () => number | undefined, arrived: (state: MapState) => void,
    [width, height]: readonly [number, number] = [VIEW_SIZE, VIEW_SIZE],
  ) {
    this.#decoder = new MapDecoder(width, height);
    const area = new Area({
      send: (packet) => { if (session.phase === 'playing') session.command(packet); },
      store: pieces,
      ready: () => this.#composer.changed(),
    });
    this.#area = session.mapPieces && canCheck() ? area : undefined;
    this.#composer = new Composer(this.#area);
    this.cover = new Cover(this.#composer);
    this.#seconds = seconds;
    this.#arrived = arrived;
  }

  get state(): MapState | undefined { return this.#composer.state; }
  get weather(): string { return this.sky(); }
  get time(): SkyTime { return this.#sky.at(this.#seconds()); }
  view(width: number, height: number): void { this.#composer.view(width, height); }
  fill(): MapUpdate | undefined { return this.#composer.fill(); }
  fixed(level: number, x: number, y: number, object: MapObject): boolean | undefined { return this.#composer.fixed(level, x, y, object); }

  /** Takes the packets that belong to the world; returns whether this was one. */
  receive(packet: Packet): boolean {
    if (packet.command === Receive.CELESTIAL_STRUCTURE) {
      this.#structure = readCover(packet.body);
      return true;
    }
    if (packet.command === Receive.CELESTIAL) {
      this.#sky.receive(packet.body);
      return true;
    }
    if (packet.command === Receive.MAP_AREA) {
      this.#list = packet.body;
      this.#take();
      return true;
    }
    if (packet.command === Receive.MAP_PIECE) {
      void this.#area?.receivePiece(packet.body).catch(() => {}); // Too short to be for anything.
      return true;
    }
    if (packet.command !== Receive.MAP) return false;
    const read = this.#decoder.read(packet.body);
    if (read === undefined) return true;
    this.#area?.reach(REACH + AHEAD);
    const update = this.#composer.update(read);
    this.#take();
    const covered = this.cover.apply(this.#structure, update.state);
    this.#sky.arrive(this.#structure?.skies, update.state);
    this.#structure = undefined;
    this.shows?.(update, covered);
    this.#arrived(update.state);
    return true;
  }

  /** Takes the last list of maps once the map it belongs to is known. */
  #take(): void {
    const state = this.#decoder.state;
    if (!this.#list || !state || this.#decoder.unfinished) return;
    this.#area?.receiveList(this.#list, state);
    this.#list = undefined;
  }
}
