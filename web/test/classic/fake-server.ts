import type { StreamHandlers, Transport } from '../../src/classic/transport.ts';
import { StreamKind } from '../../src/classic/transport.ts';
import { deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { Receive, Send } from '../../src/classic/protocol/commands.ts';
import { PacketReader, PacketWriter } from '../../src/classic/protocol/packet.ts';

/** What a server publishes, shortened. */
export const SETTINGS = [
  'char Human', 'gender male human_male man.111', 'gender female human_female woman.111', '', 'desc Fit for any trade.', 'end', '',
  'text Physical', 'text I S', 'text Impact Slash', 'text Fire Frost',
  'text abcdefghijklmnopqrstuvwxyz0123456789', 'text 4-16', "text ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz '-", 'text 4-20',
  'text abcdefghijklmnopqrstuvwxyz0123456789 ', 'text 6-20', 'level 2', '0', '0', '7d0', '',
].join('\n');

const FILES: Readonly<Record<string, string>> = { settings: SETTINGS, bmaps: '1 1 man.111\n', anims: '' };

/** A server at the far end of a transport: answers the handshake and assets, and is told what to say otherwise. */
export class FakeServer implements Transport {
  readonly closed: Promise<string>;
  /** Every game command after the handshake, with its body. */
  readonly commands: [number, PacketReader][] = [];
  /** Files stay unanswered until the connection ends. */
  silent = false;
  /** The access code asked for, if any. */
  code = '';
  answer: (command: number, body: PacketReader) => void = () => {};
  ended = false;
  #game: StreamHandlers | undefined;
  #close!: (reason: string) => void;

  constructor() { this.closed = new Promise((done) => (this.#close = done)); }

  close(): void { this.lose(''); }
  lose(reason: string): void { this.ended = true; this.#close(reason); }
  finish(code?: number): void { this.#game!.end?.(code); }
  raw(...bytes: number[]): void { this.#game!.data(Uint8Array.from(bytes)); }

  send(packet: PacketWriter): void { this.#game!.data(packet.frame()); }

  open(kind: StreamKind, handlers: StreamHandlers) {
    if (kind === StreamKind.GAME) {
      this.#game = handlers;
      return { send: (data: Uint8Array) => this.#command(data), finish() {}, reset() {} };
    }
    let path = '';
    const silent = () => this.silent;
    return {
      send(data: Uint8Array) { path = new PacketReader(data).string(); },
      finish() {
        const file = FILES[/^data\/(\w+)\.zz$/.exec(path)?.[1] ?? ''];
        const body = file === undefined ? new Uint8Array() : deflateSync(file);
        const head = new Uint8Array(37);
        head[0] = file === undefined ? 1 : 0;
        new DataView(head.buffer).setUint32(1, body.length);
        head.set(createHash('sha256').update(body).digest(), 5);
        if (silent()) return;
        queueMicrotask(() => { handlers.data(head); if (body.length > 0) handlers.data(new Uint8Array(body)); handlers.end?.(); });
      },
      reset() {},
    };
  }

  #command(frame: Uint8Array): void {
    const [command, body] = [frame[2]!, new PacketReader(frame.subarray(3))];
    queueMicrotask(() => {
      if (command === Send.VERSION) {
        this.send(new PacketWriter(Receive.VERSION).u32(1085));
        this.send(new PacketWriter(Receive.ACCESS_POLICY).u8(1).u8(this.code ? 1 : 0));
      } else if (command === Send.ACCESS_AUTH) {
        body.u8();
        const right = new TextDecoder().decode(body.bytes(16)) === this.code;
        this.send(new PacketWriter(Receive.ACCESS_RESULT).u8(1).u8(right ? 0 : 1));
      } else if (command === Send.SETUP) this.send(new PacketWriter(Receive.SETUP).u8(0).u8(0));
      else {
        this.commands.push([command, body]);
        this.answer(command, body);
      }
    });
  }

  characters(...names: string[]): void {
    const packet = new PacketWriter(Receive.CHARACTERS).string('zeds').string('a').string('').u32(0).u32(0);
    for (const name of names) packet.string('human_male').string(name).string('').u16(0).u8(1);
    this.send(packet);
  }

  player(name: string): void { this.send(new PacketWriter(Receive.PLAYER).u32(77).u32(80_000).u32(0).string(name)); }
  say(text: string, color = 'ffffff', kind = 2): void { this.send(new PacketWriter(Receive.DRAWINFO).u8(kind).string(color).string(text)); }
}

/** Lets promises, streams and timers of the code under test run until something holds. */
export async function until(holds: () => boolean, what = 'it'): Promise<void> {
  for (let i = 0; i < 500; i += 1) {
    if (holds()) return;
    await new Promise((done) => setTimeout(done, 5));
  }
  throw new Error(`${what} did not happen`);
}
