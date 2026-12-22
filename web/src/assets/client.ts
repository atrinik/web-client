import type { Transport } from '../net/transport.ts';
import { StreamKind } from '../net/transport.ts';
import { PacketReader, ProtocolError } from '../protocol/packet.ts';

/** The gateway and the server allow this many at once. */
const STREAMS = 3;
const HEAD = 1 + 4 + 32;
const MAXIMUM_FACE = 50_000;
const MAXIMUM_DATA = 16 * 1024 * 1024;
const encoder = new TextEncoder();

/** Unpacks zlib data of at most `maximum` bytes. */
async function inflate(data: Uint8Array<ArrayBuffer>, maximum: number): Promise<Uint8Array> {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maximum) {
      void reader.cancel().catch(() => {});
      throw new ProtocolError('asset is too long');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Fetches files from the server, a few at a time. */
export class AssetClient {
  readonly #transport: Transport;
  readonly #waiting: (() => void)[] = [];
  #active = 0;
  #closed = false;

  constructor(transport: Transport) {
    this.#transport = transport;
    void transport.closed.then(() => {
      this.#closed = true;
      for (const start of this.#waiting.splice(0)) start();
    });
  }

  /** The PNG of a face. */
  face(number: number): Promise<Uint8Array> {
    return this.get(`faces/${number}.png`, MAXIMUM_FACE);
  }

  /** One of the server's packed text files, such as `bmaps`. */
  async text(name: string): Promise<string> {
    const packed = await this.get(`data/${name}.zz`, MAXIMUM_DATA);
    return new TextDecoder().decode(await inflate(packed, MAXIMUM_DATA));
  }

  async get(path: string, maximum: number): Promise<Uint8Array<ArrayBuffer>> {
    if (this.#active >= STREAMS) await new Promise<void>((start) => this.#waiting.push(start));
    else this.#active += 1;
    try {
      return await this.#fetch(path, maximum);
    } finally {
      // The next in line takes over this one's place.
      const next = this.#waiting.shift();
      if (next) next();
      else this.#active -= 1;
    }
  }

  async #fetch(path: string, maximum: number): Promise<Uint8Array<ArrayBuffer>> {
    if (this.#closed) throw new Error('disconnected');
    const answer = await new Promise<Uint8Array>((resolve, reject) => {
      const head = new Uint8Array(HEAD);
      let out: Uint8Array = head;
      let filled = 0;
      let failed = false;
      const fail = (reason: string) => {
        if (failed) return;
        failed = true;
        stream.reset(0);
        reject(new Error(`${path}: ${reason}`));
      };
      void this.#transport.closed.then(() => reject(new Error('disconnected')));
      const stream = this.#transport.open(StreamKind.ASSET, {
        data(chunk) {
          if (failed) return;
          if (out === head) {
            const part = chunk.subarray(0, HEAD - filled);
            head.set(part, filled);
            filled += part.length;
            if (filled < HEAD) return;
            const size = new DataView(head.buffer).getUint32(1);
            if (head[0] !== 0) return fail(`the server answered ${head[0]}`);
            if (size > maximum) return fail('too long');
            out = new Uint8Array(HEAD + size);
            out.set(head);
            chunk = chunk.subarray(part.length);
          }
          if (filled + chunk.length > out.length) return fail('longer than declared');
          out.set(chunk, filled);
          filled += chunk.length;
        },
        end(code) {
          if (failed) return;
          if (code !== undefined || out === head || filled !== out.length) return fail('ended early');
          resolve(out);
        },
      });
      // The path, then what is cached here (nothing: size and digest zero) and no flags.
      const name = encoder.encode(path);
      const request = new Uint8Array(name.length + 1 + 4 + 32 + 1);
      request.set(name);
      stream.send(request);
      stream.finish();
    });
    const reader = new PacketReader(answer);
    reader.bytes(5);
    const digest = reader.bytes(32);
    const body = reader.bytes(reader.remaining) as Uint8Array<ArrayBuffer>;
    const actual = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
    if (digest.some((byte, i) => byte !== actual[i])) throw new Error(`${path}: wrong checksum`);
    return body;
  }
}
