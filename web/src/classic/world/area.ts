import { MAXIMUM_DEPTH, type MapState } from '../../world/map.ts';
import { Send } from '../protocol/commands.ts';
import { inflate } from '../protocol/framer.ts';
import { PacketReader, PacketWriter } from '../protocol/packet.ts';
import { hex, readArea, readPiece, type MapPiece, type Offer } from './piece.ts';
import type { Store } from './store.ts';

/** The server's limits: ids in one packet, and ids without an answer. */
const AT_ONCE = 32;
const WAITING = 256;
const FARTHEST = 64;
/** Unpacked pieces kept beside those of the area, for the way back. */
const SPARE = 200;

/** A map of the area, in the coordinates of the `MapState` it was offered for. */
export interface Neighbour extends Offer { readonly piece: MapPiece | undefined }

export interface AreaLink {
  /** Sends a command, as long as the game goes on. */
  send(packet: PacketWriter): void;
  readonly store: Store;
  /** Pieces have arrived. */
  ready(): void;
}

/** SHA-256 needs a secure page; without it nothing the server sends could be kept by its digest. */
export const canCheck = (): boolean => globalThis.crypto?.subtle !== undefined;

/**
 * The maps around the player as their authors drew them. Asks the server for
 * the area and for those pieces that are not stored, the nearest first.
 */
export class Area {
  readonly #link: AreaLink;
  #distance = 0;
  /** The newest list. Its places do not change until the next list, wherever the player walks. */
  #maps: readonly Offer[] = [];
  #generation = -1;
  /** Counts the lists, to know what an answer from the store was for. */
  #lists = 0;
  readonly #pieces = new Map<string, MapPiece>();
  /** Ids asked for and not answered. */
  readonly #asked = new Map<number, Offer>();
  #wanted: Offer[] = [];
  /** What came damaged is not asked for again. */
  readonly #bad = new Set<string>();
  /** The server gives no pieces until the next list. */
  #off = false;

  constructor(link: AreaLink) { this.#link = link; }

  /** Asks for the maps up to so many tiles away. Never asks for less than before. */
  reach(tiles: number): void {
    const distance = Math.min(FARTHEST, Math.ceil(tiles));
    if (distance <= this.#distance) return;
    this.#distance = distance;
    this.#link.send(new PacketWriter(Send.MAP_AREA).u8(0).u8(distance));
  }

  /** The maps offered for this world, or none. The places are its coordinates. */
  maps(state: MapState): readonly Neighbour[] {
    if (state.generation !== this.#generation) return [];
    return this.#maps.filter(({ level }) => Math.abs(level - state.player.level) <= MAXIMUM_DEPTH).map((map) => ({ ...map, piece: this.#pieces.get(map.digest) }));
  }

  /**
   * Takes a new list. It counts from the map of the last MAP packet, so while
   * parts of that are still to come it has to wait for the state they give.
   */
  receiveList(body: Uint8Array, state: MapState): void {
    const { maps } = readArea(body);
    // The server counts from the player's map; the world's own coordinates never shift.
    const [left, top] = [state.player.x - state.position[0], state.player.y - state.position[1]];
    this.#maps = maps.map((map) => ({ ...map, x: map.x + left, y: map.y + top, level: map.level + state.player.level }));
    this.#generation = state.generation;
    this.#off = false;
    this.#wanted = [];
    const list = (this.#lists += 1);
    this.#tidy();
    const near = ({ x, y, level }: Offer) => Math.max(Math.abs(x + 12 - state.player.x), Math.abs(y + 12 - state.player.y)) + 12 * Math.abs(level - state.player.level);
    const missing = this.#maps.filter(({ digest }) => !this.#pieces.has(digest) && !this.#bad.has(digest)).sort((a, b) => near(a) - near(b));
    if (missing.length > 0) void this.#load(missing, list);
    this.#link.ready();
  }

  /** Takes the answer for one id. */
  async receivePiece(body: Uint8Array): Promise<void> {
    const reader = new PacketReader(body);
    const [id, status] = [reader.u32(), reader.u8()];
    const offer = this.#asked.get(id);
    if (offer === undefined) return;
    if (status !== 0) {
      this.#asked.delete(id);
      // Still in the newest list, so the server has stopped giving pieces.
      if (this.#maps.some((map) => map.id === id)) {
        this.#off = true;
        this.#wanted = [];
      } else {
        // The map has left the area, but one like it may still wait for this piece.
        const like = this.#maps.find(({ digest }) => digest === offer.digest);
        if (like && !this.#pieces.has(like.digest)) this.#wanted.unshift(like);
      }
      return this.#ask();
    }
    const data = reader.bytes(reader.remaining);
    try {
      const bytes = await inflate(data, offer.size);
      if (!(await this.#take(offer, bytes))) throw new Error('not what was offered');
      this.#link.store.put(offer.digest, bytes);
      this.#link.ready();
    } catch {
      // The world shows there what the player sees, as it does without pieces.
      this.#bad.add(offer.digest);
    } finally {
      // Only now: a list that came meanwhile must not ask for it again.
      this.#asked.delete(id);
      this.#ask();
    }
  }

  /** Keeps a piece if it is the one that was offered. */
  async #take({ digest, size }: Offer, bytes: Uint8Array): Promise<boolean> {
    if (bytes.length !== size || hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))) !== digest) return false;
    this.#pieces.set(digest, readPiece(bytes));
    return true;
  }

  async #load(missing: readonly Offer[], list: number): Promise<void> {
    const stored = await this.#link.store.get([...new Set(missing.map(({ digest }) => digest))]);
    await Promise.all(missing.map(async (offer) => {
      const bytes = stored.get(offer.digest);
      if (bytes) await this.#take(offer, bytes).catch(() => false);
    }));
    if (stored.size > 0) this.#link.ready();
    if (list !== this.#lists) return; // A newer list has asked for its own.
    // Maps that are alike share a piece.
    const asked = new Set([...this.#asked.values()].map(({ digest }) => digest));
    for (const offer of missing) {
      if (this.#pieces.has(offer.digest) || this.#bad.has(offer.digest) || asked.has(offer.digest)) continue;
      asked.add(offer.digest);
      this.#wanted.push(offer);
    }
    this.#ask();
  }

  #ask(): void {
    if (this.#off) return;
    while (this.#wanted.length > 0 && this.#asked.size < WAITING) {
      const now = this.#wanted.splice(0, Math.min(AT_ONCE, WAITING - this.#asked.size));
      const packet = new PacketWriter(Send.MAP_AREA).u8(1).u8(now.length);
      for (const offer of now) {
        packet.u32(offer.id);
        this.#asked.set(offer.id, offer);
      }
      this.#link.send(packet);
    }
  }

  /** Forgets the pieces unpacked first that are not of this area. */
  #tidy(): void {
    const here = new Set(this.#maps.map(({ digest }) => digest));
    const spare = [...this.#pieces.keys()].filter((digest) => !here.has(digest));
    for (const digest of spare.slice(0, Math.max(0, spare.length - SPARE))) this.#pieces.delete(digest);
  }
}
