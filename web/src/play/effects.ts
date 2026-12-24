import { signal } from '@preact/signals';
import { PacketReader, ProtocolError } from '../classic/protocol/packet.ts';
import { plain } from './markup.ts';

/** Kinds of a PLAYER_STATUS packet. */
const Change = { ALL: 0, SET: 1, REMOVE: 2 } as const;
const MOST = 48;

/** Something that works on the player for a while, such as poison or a potion. */
export interface Effect {
  readonly key: string;
  readonly face: number;
  readonly name: string;
  /** What it does; may be empty. */
  readonly text: string;
  /** When it should end, in the time of `performance.now()`. Undefined if the end is not known. */
  readonly ends: number | undefined;
}

function read(reader: PacketReader, now: number): Effect {
  const [key, face, name, text, seconds] = [reader.string(64), reader.u16(), plain(reader.string(128)), plain(reader.string(1024)), reader.i32()];
  if (key === '' || seconds < -1) throw new ProtocolError('invalid effect');
  return { key, face, name, text, ends: seconds < 0 ? undefined : now + seconds * 1000 };
}

/** What works on the player. An effect stays until the server takes it away, also when its time seems to be over. */
export class Effects {
  /** In the order in which they were first seen. */
  readonly now = signal<readonly Effect[]>([]);

  receive(body: Uint8Array, now: number): void {
    const reader = new PacketReader(body);
    const kind = reader.u8();
    const known = new Map(this.now.value.map((effect) => [effect.key, effect]));
    if (kind === Change.ALL) {
      const count = reader.u16();
      if (count > MOST) throw new ProtocolError('too many effects');
      const all = new Map<string, Effect>();
      for (let at = 0; at < count; at += 1) {
        const effect = read(reader, now);
        all.set(effect.key, effect);
      }
      for (const key of known.keys()) if (!all.has(key)) known.delete(key);
      for (const [key, effect] of all) known.set(key, effect);
    } else if (kind === Change.SET) {
      const effect = read(reader, now);
      known.set(effect.key, effect);
    } else if (kind === Change.REMOVE) known.delete(reader.string(64));
    else throw new ProtocolError(`unknown change ${kind} of effects`);
    reader.end();
    this.now.value = [...known.values()];
  }
}

/** The server does not tell good from bad. These are never good; many others may be either. */
export const harmful = ({ key }: Effect): boolean => /^(poison|disease|condition):/.test(key);

/** Whole seconds left. */
export const left = ({ ends }: Effect, now: number): number | undefined => (ends === undefined ? undefined : Math.max(0, Math.ceil((ends - now) / 1000)));

/** A time in the space of an icon: seconds, or whole minutes. */
export const brief = (seconds: number): string => (seconds < 100 ? `${seconds}` : seconds < 6000 ? `${Math.ceil(seconds / 60)}m` : `${Math.ceil(seconds / 3600)}h`);

/** A time in words. */
export function lasting(seconds: number | undefined): string {
  if (seconds === undefined) return 'until it is cured or ends';
  if (seconds === 0) return 'about to end';
  const [minutes, rest] = [Math.floor(seconds / 60), seconds % 60];
  return [minutes > 0 ? `${minutes} min` : '', rest > 0 ? `${rest} s` : ''].filter(Boolean).join(' ') + ' left';
}
