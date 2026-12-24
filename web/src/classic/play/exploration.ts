import { signal } from '@preact/signals';
import { Send } from '../protocol/commands.ts';
import { PacketReader, PacketWriter, ProtocolError } from '../protocol/packet.ts';
import type { Session } from '../session.ts';

const Operation = { RESET: 0, BITMAP: 1, PATCH: 2, EMPTY: 3 } as const;
const LARGEST = 256;
const MAXIMUM_MAPS = 10_000;
/** Requests wait in line with the player's steps, so few go out at once: this many each tick of the server. */
const AT_ONCE = 4;
const TICK_MS = 125;
/** A request can get lost on the server when the player stops walking. */
const PATIENCE_MS = 5000;

/** Which tiles of one map the account has seen: a bit each, row by row, the lowest first. */
export interface Seen { readonly width: number; readonly height: number; readonly bits: Uint8Array }

export const isSeen = ({ width, height, bits }: Seen, x: number, y: number): boolean => {
  const at = y * width + x;
  return x < width && y < height && ((bits[at >> 3]! >> (at & 7)) & 1) !== 0;
};

/** What the account has seen of the world, as far as the server has told. */
export class Exploration {
  /** Changes with every news. */
  readonly changed = signal(0);
  /** Answers about earlier games are still to come. */
  readonly asking = signal(false);
  readonly #session: Session;
  readonly #maps = new Map<string, Seen>();
  readonly #answered = new Set<string>();
  readonly #asked = new Map<string, number>();
  #wanted: readonly string[] = [];
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(session: Session) {
    this.#session = session;
  }

  get(path: string): Seen | undefined { return this.#maps.get(path); }

  /** Asks for the history of these maps, the first ones first. It replaces what was wanted before. */
  want(paths: readonly string[]): void {
    this.#wanted = paths.filter((path) => !this.#answered.has(path));
    this.stop();
    if (this.#wanted.length === 0) return;
    this.asking.value = true;
    this.#timer = setInterval(() => this.#ask(), TICK_MS);
    this.#ask();
  }

  stop(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.asking.value = false;
  }

  #ask(): void {
    this.#wanted = this.#wanted.filter((path) => !this.#answered.has(path));
    if (this.#wanted.length === 0) return this.stop();
    if (this.#session.phase !== 'playing') return;
    const now = performance.now();
    for (const path of this.#wanted.filter((one) => now - (this.#asked.get(one) ?? -Infinity) > PATIENCE_MS).slice(0, AT_ONCE)) {
      this.#asked.set(path, now);
      // Nothing is kept from earlier games, so the server always answers.
      this.#session.command(new PacketWriter(Send.REGION_EXPLORATION).u8(0).string(path).u16(0));
    }
  }

  receive(body: Uint8Array): void {
    const reader = new PacketReader(body);
    const operation = reader.u8();
    const name = reader.string(255);
    if (operation === Operation.RESET) {
      this.#maps.clear();
      this.#answered.clear();
      this.#asked.clear();
    } else if (operation === Operation.BITMAP || operation === Operation.PATCH) this.#add(reader, operation, name);
    else if (operation !== Operation.EMPTY) throw new ProtocolError('unknown exploration record');
    reader.end();
    // What is seen just now comes unasked, and says nothing of what was seen before.
    if (this.#asked.has(name)) this.#answered.add(name);
    this.changed.value += 1;
  }

  #add(reader: PacketReader, operation: number, path: string): void {
    const [width, height] = [reader.u16(), reader.u16()];
    if (width < 1 || height < 1 || width > LARGEST || height > LARGEST) throw new ProtocolError('invalid size of an explored map');
    const size = Math.ceil((width * height) / 8);
    const known = this.#maps.get(path);
    if (!known && this.#maps.size >= MAXIMUM_MAPS) throw new ProtocolError('too many explored maps');
    const bits = known?.width === width && known.height === height ? known.bits.slice() : new Uint8Array(size);
    if (operation === Operation.BITMAP) reader.bytes(size).forEach((byte, at) => (bits[at]! |= byte));
    else for (let count = reader.u16(); count > 0; count -= 1) {
      const at = reader.u16();
      if (at >= size) throw new ProtocolError('an explored tile outside its map');
      bits[at]! |= reader.u8();
    }
    this.#maps.set(path, { width, height, bits });
  }
}
