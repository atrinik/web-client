export class ProtocolError extends Error {
  override readonly name = 'ProtocolError';
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Reads big-endian fields and refuses to run past the end. */
export class PacketReader {
  readonly #data: Uint8Array;
  readonly #view: DataView;
  #pos = 0;

  constructor(data: Uint8Array) {
    this.#data = data;
    this.#view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  get remaining(): number {
    return this.#data.length - this.#pos;
  }

  #advance(size: number): number {
    if (size > this.remaining) throw new ProtocolError(`packet ends early at byte ${this.#pos}`);
    const at = this.#pos;
    this.#pos += size;
    return at;
  }

  u8(): number { return this.#view.getUint8(this.#advance(1)); }
  i8(): number { return this.#view.getInt8(this.#advance(1)); }
  u16(): number { return this.#view.getUint16(this.#advance(2)); }
  i16(): number { return this.#view.getInt16(this.#advance(2)); }
  u32(): number { return this.#view.getUint32(this.#advance(4)); }
  i32(): number { return this.#view.getInt32(this.#advance(4)); }
  f32(): number { return this.#view.getFloat32(this.#advance(4)); }
  f64(): number { return this.#view.getFloat64(this.#advance(8)); }
  u64(): bigint { return this.#view.getBigUint64(this.#advance(8)); }

  bytes(size: number): Uint8Array {
    const at = this.#advance(size);
    return this.#data.subarray(at, at + size);
  }

  /** A NUL-terminated UTF-8 string of at most `maximum` bytes. */
  string(maximum = Infinity): string {
    const end = this.#data.indexOf(0, this.#pos);
    if (end < 0) throw new ProtocolError('unterminated string');
    if (end - this.#pos > maximum) throw new ProtocolError('string is too long');
    const text = decoder.decode(this.#data.subarray(this.#pos, end));
    this.#pos = end + 1;
    return text;
  }

  end(): void {
    if (this.remaining !== 0) throw new ProtocolError(`${this.remaining} unexpected trailing bytes`);
  }
}

/** Builds one framed browser-to-server command. */
export class PacketWriter {
  readonly #bytes: number[];

  constructor(command: number) {
    this.#bytes = [command];
  }

  u8(value: number): this {
    this.#bytes.push(value & 0xff);
    return this;
  }

  u16(value: number): this { return this.u8(value >>> 8).u8(value); }
  u32(value: number): this { return this.u16(value >>> 16).u16(value); }

  string(value: string): this {
    if (value.includes('\0')) throw new ProtocolError('text contains a NUL character');
    for (const byte of encoder.encode(value)) this.#bytes.push(byte);
    return this.u8(0);
  }

  frame(): Uint8Array {
    const size = this.#bytes.length;
    if (size > 0xffff) throw new ProtocolError('command is too long');
    return Uint8Array.from([size >>> 8, size & 0xff, ...this.#bytes]);
  }
}
