import { MAXIMUM_SERVER_MESSAGE_BYTES } from '@atrinik/play-protocol';
import type { Socket } from './index.ts';

/** The part of `WebTransport` that a connection needs. */
export interface Transport {
  readonly ready: Promise<unknown>;
  readonly closed: Promise<unknown>;
  readonly datagrams: {
    readonly readable: ReadableStream<Uint8Array>;
    readonly writable?: WritableStream<Uint8Array>;
    /** Newer browsers have this instead. */
    createWritable?(): WritableStream<Uint8Array>;
    incomingHighWaterMark?: number;
  };
  createBidirectionalStream(): Promise<{ readonly readable: ReadableStream<Uint8Array>; readonly writable: WritableStream<Uint8Array> }>;
  close(): void;
}

const [CONNECTING, OPEN, CLOSED] = [0, 1, 3];
/** So many datagrams wait while the page is busy with something else. The usual one would lose places of others in each long frame. */
const WAITING = 64;

/** A message with its length in front. */
export function framed(message: Uint8Array): Uint8Array<ArrayBuffer> {
  const length: number[] = [];
  for (let left = message.length; ; left >>>= 7) {
    length.push(left > 127 ? (left & 127) | 128 : left);
    if (left <= 127) break;
  }
  const bytes = new Uint8Array(length.length + message.length);
  bytes.set(length);
  bytes.set(message, length.length);
  return bytes;
}

/** Cuts a stream into its messages, however its bytes arrive. */
export class Messages {
  #kept = new Uint8Array(0);

  /** The messages that end in these bytes. It fails on a length that no message has. */
  take(bytes: Uint8Array): Uint8Array<ArrayBuffer>[] {
    const all = new Uint8Array(this.#kept.length + bytes.length);
    all.set(this.#kept);
    all.set(bytes, this.#kept.length);
    const messages: Uint8Array<ArrayBuffer>[] = [];
    let at = 0;
    for (;;) {
      let [length, start, ends] = [0, at, false];
      for (let shift = 0; start < all.length && !ends; shift += 7) {
        const byte = all[start]!;
        start += 1;
        length += (byte & 127) * 2 ** shift;
        ends = byte < 128;
        if (length > MAXIMUM_SERVER_MESSAGE_BYTES || (ends ? byte === 0 : shift === 14)) throw new Error('not the length of a message');
      }
      if (!ends || all.length - start < length) break;
      messages.push(all.slice(start, start + length));
      at = start + length;
    }
    this.#kept = all.slice(at);
    return messages;
  }
}

/** The connection over WebTransport, in the form of a `WebSocket`: one stream for what must arrive, and datagrams for what the next one replaces. */
export class TransportSocket implements Socket {
  binaryType = '';
  readyState = CONNECTING;
  onopen: Socket['onopen'] = null;
  onmessage: Socket['onmessage'] = null;
  onclose: Socket['onclose'] = null;
  readonly #line: Transport;
  #ordered: WritableStreamDefaultWriter<Uint8Array> | undefined;
  #latest: WritableStreamDefaultWriter<Uint8Array> | undefined;
  /** The last datagram has not left yet. */
  #isBusy = false;

  constructor(line: Transport) {
    this.#line = line;
    void this.#run();
  }

  /** One that a newer one replaces is left out while the line is busy. */
  send(data: Uint8Array<ArrayBuffer>, isLatest = false): void {
    if (this.readyState !== OPEN) return;
    // Whatever goes wrong here also ends the connection, and is told there.
    if (!isLatest) return void this.#ordered!.write(framed(data)).catch(() => {});
    if (this.#isBusy) return;
    this.#isBusy = true;
    void this.#latest!.write(data).catch(() => {}).then(() => (this.#isBusy = false));
  }

  close(): void {
    this.readyState = CLOSED;
    try { this.#line.close(); } catch { /* It never opened. */ }
  }

  async #run(): Promise<void> {
    const line = this.#line;
    line.closed.catch(() => {});
    try {
      await line.ready;
      const { datagrams } = line;
      if (datagrams.incomingHighWaterMark !== undefined) datagrams.incomingHighWaterMark = WAITING;
      const { readable, writable } = await line.createBidirectionalStream();
      if (this.readyState !== CONNECTING) return;
      this.#ordered = writable.getWriter();
      this.#latest = (datagrams.writable ?? datagrams.createWritable!()).getWriter();
      this.readyState = OPEN;
      this.#tell(() => this.onopen?.(undefined as never));
      const messages = new Messages();
      // The stream ends with the connection, also when there are no datagrams any more.
      this.#read(datagrams.readable, (data) => this.#receive(data.slice().buffer)).catch(() => {});
      await this.#read(readable, (bytes) => {
        let whole: Uint8Array<ArrayBuffer>[] = [];
        try { whole = messages.take(bytes); } catch { return this.#receive(undefined); }
        for (const { buffer } of whole) this.#receive(buffer);
      });
    } catch { /* It is over either way. */ }
    this.#tell(() => {
      if (this.readyState === CLOSED) return;
      this.close();
      this.onclose?.(undefined as never);
    });
  }

  /** Nothing instead of a message stands for one that cannot be read. */
  #receive(data: ArrayBuffer | undefined): void { this.#tell(() => this.onmessage?.({ data })); }

  /** In order, and so that a mistake in the page shows and does not look like the end of the line. */
  #tell(run: () => void): void { queueMicrotask(run); }

  async #read(from: ReadableStream<Uint8Array>, take: (bytes: Uint8Array) => void): Promise<void> {
    const reader = from.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done || this.readyState === CLOSED) return;
      take(value);
    }
  }
}

/** The fingerprints of certificates that no authority has signed, from what the server says about itself; nothing if it offers no WebTransport. */
export function offered(info: unknown): readonly string[] | undefined {
  const offer = (info as { webtransport?: { certificate_sha256?: unknown } } | null)?.webtransport;
  if (typeof offer !== 'object' || offer === null) return undefined;
  const hashes = offer.certificate_sha256 ?? [];
  return Array.isArray(hashes) && hashes.every((hash) => typeof hash === 'string' && /^[0-9a-f]{64}$/i.test(hash)) ? hashes as string[] : undefined;
}

export function dialTransport(url: string, certificates: readonly string[]): Socket {
  const hashes = certificates.map((hash) => ({ algorithm: 'sha-256', value: Uint8Array.from(hash.match(/../g)!, (byte) => parseInt(byte, 16)) }));
  // Without datagrams the ordinary way is as good.
  return new TransportSocket(new WebTransport(url, { requireUnreliable: true, ...(hashes.length > 0 && { serverCertificateHashes: hashes }) }) as unknown as Transport);
}
