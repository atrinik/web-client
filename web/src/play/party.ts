import { batch, signal } from '@preact/signals';
import { Send } from '../protocol/commands.ts';
import { PacketReader, PacketWriter, ProtocolError } from '../protocol/packet.ts';
import type { Session } from '../session.ts';
import { plain } from './markup.ts';

const Kind = { LIST: 1, WHO: 2, JOINED: 3, PASSWORD: 4, LEFT: 5, UPDATE: 6, GONE: 7 } as const;
/** The most bytes the server reads of a command. */
const MAXIMUM = 255;
/** It keeps this many bytes of a password, but compares with all that is sent. */
const PASSWORD = 8;

/** Health and mana in percent, at least 1. */
export interface Member { readonly name: string; readonly health: number; readonly mana: number }
export interface Listed { readonly name: string; readonly leader: string }

/** Who may take from what the party killed, in the server's words and ours. */
export const LOOT = {
  normal: 'Anyone may take it', leader: 'Only the leader may take it', owner: 'Only who earned the kill may take it',
  random: 'Everything goes to someone by chance', split: 'Shared out in turn, money evenly',
} as const;
export type Loot = keyof typeof LOOT;

/** What it takes to get back into a party. */
export interface Ticket { readonly name: string; readonly password: string }

const encoder = new TextEncoder();

/** As much of a password as the server keeps. A character that does not fit whole is left out. */
export function fit(password: string): string {
  let kept = '';
  for (const character of password.replace(/[[\]\t]/g, ' ')) {
    if (encoder.encode(kept + character).length > PASSWORD) break;
    kept += character;
  }
  return kept;
}

/** The party of the character, which ends with the connection. */
export class Party {
  /** Its name; undefined without one. */
  readonly name = signal<string | undefined>(undefined);
  /** Everybody in it, the character too. */
  readonly members = signal<readonly Member[]>([]);
  /** As far as the server has told: it does not say when another member becomes the leader. */
  readonly leader = signal('');
  readonly loot = signal<Loot | undefined>(undefined);
  /** The parties there are; undefined until the server has told. */
  readonly all = signal<readonly Listed[] | undefined>(undefined);
  /** The party that wants a password. */
  readonly locked = signal<string | undefined>(undefined);
  /** Changes when the player should see the window. */
  readonly called = signal(0);
  #password = '';
  #ticket: Ticket | undefined;
  readonly #session: Session;
  readonly #self: () => string;

  constructor(session: Session, self: () => string) {
    this.#session = session;
    this.#self = self;
  }

  get leads(): boolean { return this.name.value !== undefined && this.leader.value === this.#self(); }

  /** Everybody but the character. */
  get others(): readonly Member[] { return this.members.value.filter(({ name }) => name !== this.#self()); }

  /** Losing the connection ends a membership; this brings it back in the next game. */
  get ticket(): Ticket | undefined {
    const name = this.name.value;
    return name === undefined ? this.#ticket : this.others.length > 0 ? { name, password: this.#password } : undefined;
  }

  /** Goes back into the party of the game before, once this one has begun. */
  resume(ticket: Ticket | undefined): void { this.#ticket = ticket; }
  begin(): void { if (this.#ticket) this.join(this.#ticket.name, this.#ticket.password); }

  receive(body: Uint8Array): void {
    const reader = new PacketReader(body);
    const kind = reader.u8();
    const member = (): Member => ({ name: reader.string(255), health: reader.u8(), mana: reader.u8() });
    batch(() => {
      switch (kind) {
        case Kind.LIST: {
          const all: Listed[] = [];
          while (reader.remaining > 0) all.push({ name: reader.string(255), leader: reader.string(255) });
          this.all.value = all;
          this.leader.value = all.find(({ name }) => name === this.name.value)?.leader ?? '';
          return;
        }
        case Kind.WHO: {
          const all: Member[] = [];
          while (reader.remaining > 0) all.push(member());
          this.members.value = all;
          return;
        }
        case Kind.JOINED:
          this.#leave();
          this.name.value = reader.string(255);
          reader.end();
          // Who else is in it follows by itself, but not who leads it and what the rule for loot is.
          this.look();
          this.#send('loot');
          return;
        case Kind.PASSWORD:
          this.locked.value = reader.string(255);
          this.called.value += 1;
          return reader.end();
        case Kind.LEFT:
          this.#leave();
          reader.end();
          return this.look();
        case Kind.UPDATE: {
          // It comes for everyone eight times a second, changed or not.
          const now = member();
          reader.end();
          if (this.name.value === undefined) return;
          const members = this.members.value;
          const at = members.findIndex(({ name }) => name === now.name);
          const before = members[at];
          if (!before) this.members.value = [...members, now];
          else if (before.health !== now.health || before.mana !== now.mana) this.members.value = members.with(at, now);
          return;
        }
        case Kind.GONE: {
          const gone = reader.string(255);
          reader.end();
          this.members.value = this.members.value.filter(({ name }) => name !== gone);
          if (gone === this.leader.value) this.look();
          return;
        }
        default: throw new ProtocolError('unknown party record');
      }
    });
  }

  /** Some news comes as a message of the game only. */
  told(text: string): void {
    if (this.name.value === undefined) return;
    const words = plain(text);
    const loot = /^Current looting mode: (\w+)\.$/.exec(words) ?? /^Party looting mode changed to '(\w+)'\.$/.exec(words);
    if (loot) this.loot.value = Object.hasOwn(LOOT, loot[1]!) ? loot[1] as Loot : undefined;
    const password = /^The password for party .* changed to '(.*)'\.$/.exec(words);
    if (password) this.#password = password[1]!;
    const other = /^(.+) is the new leader of your party\.$/.exec(words);
    if (other) this.leader.value = other[1]!;
    else if (words.startsWith('You are the new leader of party ')) this.leader.value = this.#self();
  }

  /** Asks for the parties there are, which also tells who leads this one. */
  look(): void { this.#send('list'); }

  form(name: string): void {
    this.#password = '';
    if (name.trim() !== '') this.#send(`form ${name.trim()}`);
  }

  /** The name goes out as the server gave it, to the byte. */
  join(name: string, password = ''): void {
    this.locked.value = undefined;
    const word = this.#password = fit(password);
    this.#send(`join ${name}${word === '' ? '' : `\t${word}`}`);
  }

  leave(): void { this.#send('leave'); }
  remove(name: string): void { this.#send(`kick ${name}`); }
  promote(name: string): void { this.#send(`leader ${name}`); }
  share(loot: Loot): void { this.#send(`loot ${loot}`); }
  /** Without a password anyone may join. */
  lock(password: string): void { this.#send(`password ${fit(password) || ' '}`.replace(/ +$/, ' ')); }

  #leave(): void {
    this.#ticket = undefined;
    this.name.value = this.loot.value = this.locked.value = undefined;
    this.members.value = [];
    this.leader.value = '';
  }

  #send(words: string): void {
    const text = `/party ${words}`;
    if (this.#session.phase !== 'playing' || encoder.encode(text).length > MAXIMUM) return;
    this.#session.command(new PacketWriter(Send.PLAYER_CMD).string(text));
  }
}
