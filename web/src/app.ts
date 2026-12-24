import { signal } from '@preact/signals';
import type { Library } from './assets/library.ts';
import { complaint, type Rules } from './assets/rules.ts';
import { GATEWAYS, type ServerEntry } from './net/directory.ts';
import type { Play, WorldView } from './play/play.ts';
import type { Character, Connection, End, Login, Part } from './server.ts';
import { isOpen, type Protocol } from './servers.ts';
import { change, settings } from './settings.ts';

export type Stage = 'servers' | 'login' | 'characters' | 'game';

/** What the app needs from its surroundings, so that tests can supply it. */
export interface Surroundings {
  servers(): Promise<ServerEntry[]>;
  /** Servers to offer besides the list. */
  readonly extra: readonly ServerEntry[];
  /** Loads what a kind of server needs. */
  part(protocol: Protocol): Promise<Part>;
  /** The address of this page. */
  readonly page: string;
  world(play: Play, library: Promise<Library>, failed: (reason: string) => void): WorldView;
  now(): number;
  /** Runs something later; returns how to prevent it. */
  later(run: () => void, milliseconds: number): () => void;
}

/** Waits before each try to get back into the game. */
export const RETRIES = [1000, 2000, 4000, 8000, 15_000, 30_000] as const;
/** A game that ends sooner than this after coming back is not tried again: another device may be playing the character. */
const STEADY_MS = 30_000;
/** A connection that was cut sooner than this does not start the waits from the beginning again. */
const LASTING_MS = 60_000;

/** From the server list into the game and back. */
export class App {
  readonly stage = signal<Stage>('servers');
  readonly servers = signal<readonly ServerEntry[]>([]);
  readonly listError = signal('');
  readonly server = signal<ServerEntry | undefined>(undefined);
  /** What is being waited for. */
  readonly busy = signal('');
  readonly error = signal('');
  readonly needsCode = signal(false);
  readonly account = signal('');
  readonly characters = signal<readonly Character[]>([]);
  readonly rules = signal<Rules | undefined>(undefined);
  readonly library = signal<Library | undefined>(undefined);
  readonly play = signal<Play | undefined>(undefined);
  /** The game was lost; `retrying` while the app tries to come back by itself. */
  readonly lost = signal<{ readonly reason: string; readonly retrying: boolean } | undefined>(undefined);
  readonly #around: Surroundings;
  #connection: Connection | undefined;
  /** Kept in memory only, to come back after a lost connection. */
  #login: Omit<Login, 'register'> | undefined;
  /** What the last connection was made with. */
  #part: Part | undefined;
  #attempt = 0;
  #tries = 0;
  #entered = 0;
  /** The present game came back after a loss. */
  #returned = false;
  #cancel: (() => void) | undefined;

  constructor(around: Surroundings) {
    this.#around = around;
  }

  get connection(): Connection | undefined { return this.#connection; }

  async loadServers(): Promise<void> {
    this.listError.value = '';
    try {
      this.servers.value = [...this.#around.extra, ...await this.#around.servers()];
    } catch (error) {
      this.listError.value = `Could not load the server list: ${reasonOf(error)}`;
      // The servers this client knows by itself can be played without the list.
      const known = Object.entries(GATEWAYS).map(([id, { name, gateway }]) => ({ id, name, protocol: 'classic' as const, address: gateway, players: 0, version: '', comment: '', accessRequired: false }));
      this.servers.value = [...this.#around.extra, ...known];
    }
    // By the time a player has logged in, it is there. If not, connecting tries again and tells why.
    for (const protocol of new Set(this.servers.value.flatMap((server) => (server.address === undefined ? [] : [server.protocol])))) this.#around.part(protocol).catch(() => {});
  }

  choose(server: ServerEntry): void {
    if (server.address === undefined) return;
    this.server.value = server;
    this.error.value = '';
    this.needsCode.value = false;
    this.stage.value = 'login';
  }

  /** Logs in, or creates the account first. */
  async logIn(account: string, password: string, register = false, code = ''): Promise<void> {
    if (this.busy.value) return;
    this.#login = { account, password, code };
    await this.#connect(register);
  }

  /** Enters the game. */
  enter(name: string): void {
    const connection = this.#connection;
    const library = this.#library;
    if (!connection?.ready || library === undefined) return;
    this.error.value = '';
    this.busy.value = 'Entering the game…';
    const play = connection.enter(name);
    // The map comes before the server says that the game has begun.
    play.view = this.#around.world(play, library, (reason) => {
      if (this.play.value === play) this.#fail(`Cannot show the world: ${reason}`);
    });
    this.play.value = play;
  }

  /** Says why a name or race will not do, or asks the server for the character. */
  create(name: string, archetype: string): void {
    if (this.busy.value || !this.#connection?.ready) return;
    const rules = this.rules.value;
    this.error.value = rules ? complaint('A character name', name, rules.character) : '';
    if (this.error.value) return;
    this.busy.value = 'Creating the character…';
    this.#connection.create(name, archetype);
  }

  /** Leaves the game for the character list, which needs a new connection. */
  async changeCharacter(): Promise<void> {
    if (!this.#login) return this.leave();
    this.#drop();
    this.stage.value = 'characters';
    await this.#connect(false);
  }

  /** Ends everything and forgets the password. */
  leave(): void {
    this.#drop();
    this.#login = undefined;
    this.error.value = '';
    this.stage.value = this.server.value ? 'login' : 'servers';
  }

  backToServers(): void {
    this.leave();
    this.server.value = undefined;
    this.stage.value = 'servers';
  }

  /** Tries to get back into the game now. */
  async comeBack(): Promise<void> {
    const character = this.play.value?.character;
    if (!this.#login || character === undefined || this.busy.value) return;
    this.#cancel?.();
    this.#cancel = undefined;
    this.lost.value = { reason: this.lost.value?.reason ?? '', retrying: true };
    await this.#connect(false, character);
  }

  #library: Promise<Library> | undefined;

  /** Closes the connection and the game; reports of older connections are ignored from now on. */
  #drop(): void {
    this.#attempt += 1;
    this.#cancel?.();
    this.#cancel = undefined;
    this.#tries = 0;
    this.#hangUp();
    this.#part?.forget?.();
    this.play.value?.stop();
    this.play.value = undefined;
    this.lost.value = undefined;
    this.characters.value = [];
    this.busy.value = '';
  }

  #hangUp(): void {
    this.#connection?.close();
    this.#connection = undefined;
    this.library.value?.release();
    this.library.value = undefined;
    this.#library = undefined;
  }

  #fail(reason: string): void {
    this.#drop();
    this.#login = undefined;
    this.error.value = reason;
    this.stage.value = this.server.value ? 'login' : 'servers';
  }

  /** Connects and logs in; with a character, straight back into the game. */
  async #connect(register: boolean, back?: string): Promise<void> {
    const server = this.server.value;
    const login = this.#login;
    if (server?.address === undefined || !login) return;
    const mine = ++this.#attempt;
    const stale = () => mine !== this.#attempt;
    this.#hangUp();
    this.error.value = '';
    this.busy.value = 'Connecting…';
    /** Passes on what the present connection tells. */
    const mind = <Told extends unknown[]>(run: (...told: Told) => void) => (...told: Told): void => { if (!stale()) run(...told); };
    try {
      const part = await this.#around.part(server.protocol);
      if (stale()) return;
      this.#part = part;
      this.#connection = part.connect(server.address, { ...login, register }, { address: this.#around.page, later: this.#around.later }, {
        busy: mind((text) => (this.busy.value = text)),
        rules: mind((rules) => (this.rules.value = rules)),
        library: mind((library) => {
          this.#library = library;
          library.then((loaded) => {
            if (this.#library === library) this.library.value = loaded;
          }, () => { /* Entering the game reports it. */ });
        }),
        characters: mind((account, characters) => {
          this.account.value = account;
          change({ account });
          this.characters.value = characters;
          this.busy.value = '';
          this.error.value = '';
          const wanted = back ?? (isOpen(server.protocol) ? undefined : characters[0]?.name);
          if (wanted !== undefined && characters.some(({ name }) => name === wanted)) {
            const before = this.play.value;
            before?.stop();
            this.enter(wanted);
            // What was said before stays readable.
            if (before) this.play.value?.resume(before);
            return;
          }
          if (back !== undefined) {
            this.play.value?.stop();
            this.play.value = this.lost.value = undefined;
          }
          this.stage.value = 'characters';
        }),
        complaint: mind((text) => {
          this.busy.value = '';
          this.error.value = text;
        }),
        refused: mind((reason, { final, code }) => {
          if (back === undefined) this.#fail(reason);
          else {
            this.#hangUp();
            this.#ended(reason, final ? 'server' : 'lost');
          }
          if (code) this.needsCode.value = true;
        }),
        entered: mind(() => {
          this.busy.value = '';
          this.lost.value = undefined;
          this.#entered = this.#around.now();
          this.#returned = back !== undefined;
          this.stage.value = 'game';
        }),
        closed: mind((reason, end) => this.#ended(reason, end)),
      });
    } catch (error) {
      if (!stale()) this.#ended(reasonOf(error), 'lost');
    }
  }

  #ended(reason: string, end: End): void {
    this.#attempt += 1; // Whatever else this connection reports is old.
    this.#cancel?.();
    this.#cancel = undefined;
    this.busy.value = '';
    this.#connection = undefined;
    if (this.stage.value !== 'game') return this.#fail(this.play.value || this.characters.value.length > 0 ? `Disconnected: ${reason}` : `Could not connect: ${reason}`);
    // The world stays as it was seen last, behind the notice.
    let again = true;
    const inGame = this.lost.value === undefined;
    if (inGame) {
      const lasted = this.#returned ? this.#around.now() - this.#entered : Infinity;
      // Whoever comes back to a character that waits takes it from nobody.
      if (end !== 'cut' || lasted > LASTING_MS) this.#tries = 0;
      again = end === 'cut' || lasted > STEADY_MS;
    }
    const wait = end === 'cut' && this.#tries === 0 ? 0 : RETRIES[this.#tries];
    const retrying = (end === 'lost' || end === 'cut') && settings.value.reconnect && wait !== undefined && again;
    this.lost.value = { reason: end === 'server' && inGame ? 'The server ended the game. This character may be playing somewhere else.' : reason, retrying };
    if (!retrying) return;
    this.#tries += 1;
    this.#cancel = this.#around.later(() => {
      if (settings.value.reconnect) void this.comeBack();
      else this.lost.value = { reason, retrying: false };
    }, wait);
  }
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : 'unknown error');
