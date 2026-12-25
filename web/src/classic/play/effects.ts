import { signal } from '@preact/signals';
import type { Effect } from '../../play/effects.ts';
import { plain } from '../../play/markup.ts';
import { PacketReader, ProtocolError } from '../protocol/packet.ts';

/** Kinds of a PLAYER_STATUS packet. */
const Change = { ALL: 0, SET: 1, REMOVE: 2 } as const;
const MOST = 48;
/** The server does not tell good from bad, but these are never good. */
const HARMFUL = /^(poison|disease|condition):/;

function read(reader: PacketReader, now: number): Effect {
  const [key, face, name, text, seconds] = [reader.string(64), reader.u16(), plain(reader.string(128)), plain(reader.string(1024)), reader.i32()];
  if (key === '' || seconds < -1) throw new ProtocolError('invalid effect');
  return { key, face, name, text, ends: seconds < 0 ? undefined : now + seconds * 1000, isHarmful: HARMFUL.test(key) };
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
