import { Receive } from './commands.ts';
import { PacketReader, ProtocolError } from './packet.ts';

export interface Packet {
  readonly command: number;
  readonly body: Uint8Array;
}

/** Largest decompressed packet accepted. */
export const MAXIMUM_PACKET = 16 * 1024 * 1024;

/** Splits the server's byte stream into packets, however it was chunked. */
export class Framer {
  readonly #header = new Uint8Array(3);
  #headerBytes = 0;
  #frame: Uint8Array | undefined;
  #filled = 0;

  push(chunk: Uint8Array): Packet[] {
    const packets: Packet[] = [];
    let at = 0;
    while (at < chunk.length) {
      if (this.#frame === undefined) {
        this.#header[this.#headerBytes++] = chunk[at++]!;
        const [a, b, c] = this.#header as unknown as [number, number, number];
        const long = (a & 0x80) !== 0;
        if (this.#headerBytes < (long ? 3 : 2)) continue;
        const size = long ? ((a & 0x7f) << 16) | (b << 8) | c : (a << 8) | b;
        if (size === 0) throw new ProtocolError('empty packet');
        this.#frame = new Uint8Array(size);
        this.#headerBytes = 0;
        this.#filled = 0;
      }
      const part = chunk.subarray(at, at + this.#frame.length - this.#filled);
      this.#frame.set(part, this.#filled);
      this.#filled += part.length;
      at += part.length;
      if (this.#filled === this.#frame.length) {
        packets.push({ command: this.#frame[0]!, body: this.#frame.subarray(1) });
        this.#frame = undefined;
      }
    }
    return packets;
  }
}

/** Unwraps a COMPRESSED packet; returns any other packet as it is. */
export async function decompress(packet: Packet): Promise<Packet> {
  if (packet.command !== Receive.COMPRESSED) return packet;
  const reader = new PacketReader(packet.body);
  const command = reader.u8();
  const size = reader.u32();
  if (command === Receive.COMPRESSED || size > MAXIMUM_PACKET) {
    throw new ProtocolError('invalid compressed packet');
  }
  return { command, body: await inflate(reader.bytes(reader.remaining), size) };
}

/** Unpacks zlib data that holds exactly so many bytes. */
export async function inflate(data: Uint8Array, size: number): Promise<Uint8Array> {
  const body = new Uint8Array(size);
  let filled = 0;
  const source = new Blob([data as Uint8Array<ArrayBuffer>]).stream();
  const stream = source.pipeThrough(new DecompressionStream('deflate'));
  // Not `for await`: Safari iterates streams only from version 27.
  const chunks = stream.getReader();
  for (;;) {
    const { done, value } = await chunks.read();
    if (done) break;
    if (filled + value.length > size) {
      void chunks.cancel().catch(() => {});
      throw new ProtocolError('compressed data is longer than declared');
    }
    body.set(value, filled);
    filled += value.length;
  }
  if (filled !== size) throw new ProtocolError('compressed data is shorter than declared');
  return body;
}
