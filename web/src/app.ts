import { signal } from '@preact/signals';
import type { Library } from './assets/library.ts';
import { complaint, type Making, type Rules } from './assets/rules.ts';
import { GATEWAYS, type ServerEntry } from './net/directory.ts';
import type { Play, WorldView } from './play/play.ts';
import type { Character, Connection, End, Login, Part } from './server.ts';
import type { Protocol } from './servers.ts';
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
  /** What new characters can be. */
  readonly making = signal<Making | undefined>(undefined);
  /** The way into the game or out of it takes until then, in the time of `now`. */
  readonly waiting = signal<{ readonly until: number; readonly entering: boolean } | undefined>(undefined);
  /** The server cannot save what happens. */
  readonly failing = signal(false);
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
  /** Since when the player is at the list of characters; nothing while the connection is gone. */
  #listed: number | undefined;
  /** A character is on its way into the game, or in it. */
  #way: 'entering' | 'inside' | undefined;
  /** The player has asked to leave for the list. */
  #leaving = false;
  /** The present account has a list of characters. It is still known when the connection is gone. */
  #lists = false;
  /** The present game came back after a loss. */
  #returned = false;
  #cancel: (() => void) | undefined;

  constructor(around: Surroundings) {
    this.#around = around;
  }

  get connection(): Connection | undefined { return this.#connection; }
  /** Whether the player can leave the game for a list of characters. */
  get lists(): boolean { return this.#lists; }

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

  now(): number { return this.#around.now(); }

  /** Enters the game. */
  enter(id: string): void {
    const connection = this.#connection;
    const library = this.#library;
    if (!connection?.ready || library === undefined) return;
    this.error.value = '';
    this.busy.value = 'Entering the game…';
    this.#way = 'entering';
    const play = connection.enter(id);
    // The map comes before the server says that the game has begun.
    play.view = this.#around.world(play, library, (reason) => {
      if (this.play.value === play) this.#fail(`Cannot show the world: ${reason}`);
    });
    this.play.value = play;
  }

  /** Says why a name or race will not do, or asks the server for the character. */
  create(name: string, archetype: string, choices: readonly number[] = []): void {
    if (this.busy.value || !this.#connection?.ready) return;
    const limits = this.making.value?.character;
    this.error.value = limits ? complaint('A character name', name, limits) : '';
    if (this.error.value) return;
    this.busy.value = 'Creating the character…';
    this.#connection.create(name, archetype, choices);
  }

  /** Gives a character that has no name one. */
  name(id: string, name: string): void {
    if (this.busy.value || !this.#connection?.ready) return;
    this.error.value = '';
    this.busy.value = 'Saving the name…';
    this.#connection.name?.(id, name);
  }

  /** Stays after all, in the game or at the list. */
  stay(): void {
    this.#leaving = false;
    this.#connection?.stay?.();
  }

  /** Leaves the game for the character list, which may need a new connection. */
  async changeCharacter(): Promise<void> {
    if (this.#connection?.leave && this.#way === 'inside') {
      this.#leaving = true;
      return this.#connection.leave();
    }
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
    this.#leavePlay();
    this.characters.value = [];
    this.busy.value = '';
  }

  /** Nobody is in the game any more, nor on the way. */
  #leavePlay(): void {
    this.play.value?.stop();
    this.play.value = this.lost.value = this.#way = undefined;
    this.#leaving = false;
  }

  #hangUp(): void {
    this.#connection?.close();
    this.#connection = undefined;
    this.waiting.value = undefined;
    this.failing.value = false;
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
    /** Which character to go on with, and whether the first to enter does so after a loss. */
    let [returning, cameBack] = [this.#leaving ? undefined : back, back !== undefined];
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
        rules: mind((rules) => (this.rules.value = this.making.value = rules)),
        making: mind((making) => (this.making.value = making)),
        library: mind((library) => {
          this.#library = library;
          library.then((loaded) => {
            if (this.#library === library) this.library.value = loaded;
          }, () => { /* Entering the game reports it. */ });
        }),
        characters: mind((account, characters, straight = false) => {
          this.account.value = account;
          change({ account });
          this.characters.value = characters;
          this.busy.value = '';
          this.error.value = '';
          this.waiting.value = undefined;
          const wanted = straight ? characters[0] : characters.find(({ name }) => name === returning);
          // Whoever leaves the game later wants the list.
          returning = undefined;
          if (wanted) {
            const before = this.play.value;
            before?.stop();
            this.enter(wanted.id);
            // What was said before stays readable.
            if (before) this.play.value?.resume(before);
            return;
          }
          // Whoever enters from here on starts anew.
          cameBack = false;
          this.#leavePlay();
          if (this.stage.value !== 'characters') this.#listed = undefined;
          this.#listed ??= this.#around.now();
          this.stage.value = 'characters';
        }),
        changed: mind((characters) => (this.characters.value = characters)),
        complaint: mind((text) => {
          this.#leaving = false;
          this.busy.value = '';
          this.waiting.value = undefined;
          if (this.#way === 'inside') {
            if (text) this.play.value?.note(text);
            return;
          }
          // The character did not get in, and the player is at the list again.
          if (this.#way === 'entering' && this.#connection?.ready) {
            this.#leavePlay();
            this.stage.value = 'characters';
          }
          this.error.value = text;
        }),
        waiting: mind((seconds) => (this.waiting.value = { until: this.#around.now() + seconds * 1000, entering: this.#way === 'entering' })),
        failing: mind((isFailing) => (this.failing.value = isFailing)),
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
          this.lost.value = this.waiting.value = undefined;
          this.#way = 'inside';
          this.#leaving = false;
          this.#lists = this.#connection?.lists ?? false;
          this.#entered = this.#around.now();
          this.#returned = cameBack;
          cameBack = false;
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
    this.waiting.value = undefined;
    if (this.stage.value === 'characters' && this.#comesBackToList(reason, end)) return;
    if (this.stage.value !== 'game') return this.#fail(this.play.value || this.characters.value.length > 0 ? `Disconnected: ${reason}` : `Could not connect: ${reason}`);
    this.#way = undefined;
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

  /** The connection broke at the list, or on the way from there. If the server still knows the player, the page comes back by itself, as from the game. */
  #comesBackToList(reason: string, end: End): boolean {
    const isFirst = this.#listed !== undefined;
    if (isFirst && this.#around.now() - this.#listed! > LASTING_MS) this.#tries = 0;
    this.#listed = undefined;
    const wait = isFirst && this.#tries === 0 ? 0 : RETRIES[this.#tries];
    if (!(end === 'cut' || (end === 'lost' && !isFirst)) || !settings.value.reconnect || wait === undefined) return false;
    this.#tries += 1;
    this.#leavePlay();
    this.error.value = '';
    this.busy.value = `Disconnected: ${reason}. Trying again…`;
    this.#cancel = this.#around.later(() => void this.#connect(false), wait);
    return true;
  }
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : 'unknown error');
