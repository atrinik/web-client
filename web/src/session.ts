import { type Transport, type TransportStream, StreamKind } from './net/transport.ts';
import { PROTOCOL_VERSION, Receive, Send } from './protocol/commands.ts';
import { decompress, Framer, type Packet } from './protocol/framer.ts';
import { PacketReader, PacketWriter, ProtocolError } from './protocol/packet.ts';

const Account = { LOGIN: 1, REGISTER: 2, LOGIN_CHARACTER: 3, NEW_CHARACTER: 4 } as const;
const Setup = { SOUND: 0, MAP_SIZE: 1, DATA_URL: 2, TRANSPORT: 4 } as const;
/** The bit of the answer to `TRANSPORT` that offers whole maps around the player. */
const MAP_PIECES = 4;
/**
 * Tiles along each side of the view asked for; the server allows 13 to 32. At the usual
 * zoom, 25 brings the edge, where things come into sight, about to the edge of the screen.
 */
export const VIEW_SIZE = 25;
const KEEPALIVE_MS = 30_000;

export interface Character {
  readonly archetype: string;
  readonly name: string;
  readonly region: string;
  readonly animation: number;
  readonly level: number;
}

/** The player's own object. Its weight, in grams, includes what it carries. */
export interface Self { readonly id: number; readonly weight: number; readonly name: string }

/** Where the connection stands. Each phase accepts only its own packets. */
export type Phase = 'version' | 'policy' | 'access' | 'setup' | 'account' | 'characters' | 'entering' | 'playing' | 'closed';

/** A line of text from the server. */
export interface Message {
  /** 2 game, 3 public chat, 4 say, 5 private, 6 guild, 7 party, 8 operators. */
  readonly kind: number;
  /** Six hexadecimal digits. */
  readonly color: string;
  /** May carry the game's markup. */
  readonly text: string;
}

/** Who ended the connection: this page, the server, or neither (it broke). */
export type End = 'left' | 'server' | 'lost' | 'broken';

export interface SessionEvents {
  phase(phase: Phase): void;
  characters(account: string, characters: readonly Character[]): void;
  loginFailed(): void;
  playing(self: Self): void;
  message(message: Message): void;
  /** Every packet the client does not decode yet. */
  packet(packet: Packet): void;
  closed(reason: string, end: End): void;
}

/** Takes one game connection from the version handshake into the game. */
export class Session {
  readonly #transport: Transport;
  readonly #events: SessionEvents;
  readonly #game: TransportStream;
  readonly #framer = new Framer();
  #queue: Promise<void> = Promise.resolve();
  #phase: Phase = 'version';
  #failure = '';
  #broken = false;
  #end: End = 'lost';
  #keepalive: ReturnType<typeof setInterval> | undefined;
  #keepaliveId = 0;
  #mapPieces = false;

  constructor(transport: Transport, events: SessionEvents) {
    this.#transport = transport;
    this.#events = events;
    this.#game = transport.open(StreamKind.GAME, {
      data: (chunk) => {
        try {
          for (const packet of this.#framer.push(chunk)) this.#enqueue(packet);
        } catch (error) {
          this.#end = 'broken';
          throw error;
        }
      },
      end: (code) => {
        this.#failure ||= 'the server ended the connection';
        // A takeover ends in order; a reset means that the gateway lost the server.
        if (this.#end === 'lost' && code === undefined) this.#end = 'server';
        transport.close();
      },
    });
    void transport.closed.then((reason) => {
      // Packets that arrived before the close, such as the server's reason, come first.
      void this.#queue.then(() => {
        clearInterval(this.#keepalive);
        this.#phase = 'closed';
        this.#events.closed(this.#failure || reason, this.#end);
      });
    });
    this.#send(new PacketWriter(Send.VERSION).u32(PROTOCOL_VERSION));
  }

  get phase(): Phase {
    return this.#phase;
  }

  /** Whether the server gives the maps around the player whole (MAP_GEOMETRY.md). */
  get mapPieces(): boolean {
    return this.#mapPieces;
  }

  sendAccessCode(code: string): void {
    const digits = code.replace(/[\s-]/g, '').toUpperCase();
    if (this.#phase !== 'access' || !/^[0-9A-HJKMNP-TV-Z]{16}$/.test(digits)) throw new Error('invalid access code');
    const packet = new PacketWriter(Send.ACCESS_AUTH).u8(1);
    for (const digit of digits) packet.u8(digit.charCodeAt(0));
    this.#send(packet);
  }

  login(account: string, password: string): void {
    this.#expect('account');
    this.#send(new PacketWriter(Send.ACCOUNT).u8(Account.LOGIN).string(account).string(password));
  }

  register(account: string, password: string): void {
    this.#expect('account');
    this.#send(new PacketWriter(Send.ACCOUNT).u8(Account.REGISTER).string(account).string(password).string(password));
  }

  play(name: string): void {
    this.#expect('characters');
    this.#send(new PacketWriter(Send.ACCOUNT).u8(Account.LOGIN_CHARACTER).string(name));
    this.#enter('entering');
  }

  createCharacter(name: string, archetype: string): void {
    this.#expect('characters');
    this.#send(new PacketWriter(Send.ACCOUNT).u8(Account.NEW_CHARACTER).string(name).string(archetype));
  }

  /** Sends a command of the game itself. */
  command(packet: PacketWriter): void {
    this.#expect('playing');
    this.#send(packet);
  }

  close(): void {
    this.#end = 'left';
    this.#transport.close();
  }

  #expect(phase: Phase): void {
    if (this.#phase !== phase) throw new Error(`not possible while in phase ${this.#phase}`);
  }

  #send(packet: PacketWriter): void {
    this.#game.send(packet.frame());
  }

  #enter(phase: Phase): void {
    this.#phase = phase;
    this.#events.phase(phase);
  }

  /** Decompression is asynchronous, so packets are handled strictly in turn. */
  #enqueue(packet: Packet): void {
    this.#queue = this.#queue.then(async () => {
      if (this.#broken) return;
      try {
        this.#handle(await decompress(packet));
      } catch (error) {
        this.#broken = true;
        this.#end = 'broken';
        this.#failure = error instanceof ProtocolError ? error.message : 'could not read a server packet';
        this.#transport.close();
      }
    });
  }

  #handle(packet: Packet): void {
    const reader = new PacketReader(packet.body);
    switch (packet.command) {
      case Receive.VERSION:
        this.#require('version');
        if (reader.u32() !== PROTOCOL_VERSION) throw new ProtocolError('incompatible server version');
        reader.end();
        return this.#enter('policy');
      case Receive.ACCESS_POLICY: {
        this.#require('policy');
        const version = reader.u8();
        const required = reader.u8();
        reader.end();
        if (version !== 1 || required > 1) throw new ProtocolError('unknown access policy');
        if (required) return this.#enter('access');
        return this.#setup();
      }
      case Receive.ACCESS_RESULT: {
        this.#require('access');
        const version = reader.u8();
        const result = reader.u8();
        reader.end();
        if (version !== 1 || result !== 0) throw new ProtocolError('access code refused');
        return this.#setup();
      }
      case Receive.SETUP:
        this.#require('setup');
        this.#readSetup(reader);
        return this.#enter('account');
      case Receive.CHARACTERS:
        return this.#readCharacters(reader);
      case Receive.PLAYER: {
        this.#require('entering', 'characters');
        const [id, weight] = [reader.u32(), reader.u32()];
        reader.u32(); // face
        const name = reader.string();
        this.#enter('playing');
        this.#keepalive = setInterval(() => {
          this.#keepaliveId = (this.#keepaliveId + 1) >>> 0;
          this.#send(new PacketWriter(Send.KEEPALIVE).u32(this.#keepaliveId));
        }, KEEPALIVE_MS);
        return this.#events.playing({ id, weight, name });
      }
      case Receive.KEEPALIVE:
        return; // The echo of ours; answering it would never end.
      case Receive.DRAWINFO: {
        const [kind, color] = [reader.u8(), reader.string()];
        return this.#events.message({ kind, color: /^[0-9a-f]{6}$/i.test(color) ? color : 'ffffff', text: reader.remaining > 0 ? reader.string() : '' });
      }
      default:
        return this.#events.packet(packet);
    }
  }

  #require(...phases: Phase[]): void {
    if (!phases.includes(this.#phase)) throw new ProtocolError(`unexpected packet in phase ${this.#phase}`);
  }

  #setup(): void {
    this.#send(
      new PacketWriter(Send.SETUP)
        .u8(Setup.SOUND).u8(0)
        .u8(Setup.MAP_SIZE).u8(VIEW_SIZE).u8(VIEW_SIZE)
        .u8(Setup.DATA_URL).string('')
        .u8(Setup.TRANSPORT),
    );
    this.#enter('setup');
  }

  #readSetup(reader: PacketReader): void {
    while (reader.remaining > 0) {
      const field = reader.u8();
      if (field === Setup.SOUND) reader.u8();
      else if (field === Setup.MAP_SIZE) reader.u16();
      else if (field === Setup.DATA_URL) reader.string();
      else if (field === Setup.TRANSPORT) this.#mapPieces = (reader.u8() & MAP_PIECES) !== 0;
      else throw new ProtocolError(`unknown setup field ${field}`);
    }
  }

  #readCharacters(reader: PacketReader): void {
    this.#require('account', 'characters', 'entering');
    if (reader.remaining === 0) return this.#events.loginFailed();
    const account = reader.string();
    reader.string(); // connection ID
    reader.string(); // previous connection ID
    reader.u64(); // previous connection time
    const characters: Character[] = [];
    while (reader.remaining > 0) {
      characters.push({
        archetype: reader.string(),
        name: reader.string(),
        region: reader.string(),
        animation: reader.u16(),
        level: reader.u8(),
      });
    }
    this.#enter('characters');
    this.#events.characters(account, characters);
  }
}
