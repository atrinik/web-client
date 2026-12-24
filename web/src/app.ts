import { signal } from '@preact/signals';
import { AssetClient } from './classic/assets.ts';
import { Library } from './assets/library.ts';
import { complaint, type Rules } from './assets/rules.ts';
import { parseRules } from './classic/rules.ts';
import { GATEWAYS, gatewayUrl, type ServerEntry } from './net/directory.ts';
import type { Transport } from './classic/transport.ts';
import { Play, type WorldView } from './classic/play/play.ts';
import { plain } from './play/markup.ts';
import { Session } from './classic/session.ts';
import type { Character, End } from './server.ts';
import { change, settings } from './settings.ts';

export type Stage = 'servers' | 'login' | 'characters' | 'game';

/** What the app needs from its surroundings, so that tests can supply it. */
export interface Surroundings {
  servers(): Promise<ServerEntry[]>;
  /** Servers to offer besides the list. */
  readonly extra: readonly ServerEntry[];
  connect(url: string): Promise<Transport>;
  /** The address of this page. */
  readonly page: string;
  world(play: Play, library: Promise<Library>, failed: (reason: string) => void): WorldView;
  now(): number;
  /** Runs something later; returns how to prevent it. */
  later(run: () => void, milliseconds: number): () => void;
}

interface Login { readonly account: string; readonly password: string; readonly code: string }

/** Waits before each try to get back into the game. */
export const RETRIES = [1000, 2000, 4000, 8000, 15_000, 30_000] as const;
/** A game that ends sooner than this after coming back is not tried again: another device may be playing the character. */
const STEADY_MS = 30_000;
const REFUSED = 'ff3030';
/** After a refusal to enter the game, how long the server has to close or let the player in after all. */
const REFUSAL_MS = 3000;
/** Refusals that trying again does not change. */
const FINAL = /access code|no such account|invalid password/i;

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
  #session: Session | undefined;
  /** Kept in memory only, to come back after a lost connection. */
  #login: Login | undefined;
  #attempt = 0;
  #tries = 0;
  #entered = 0;
  /** The present game came back after a loss. */
  #returned = false;
  #cancel: (() => void) | undefined;

  constructor(around: Surroundings) {
    this.#around = around;
  }

  get session(): Session | undefined { return this.#session; }

  async loadServers(): Promise<void> {
    this.listError.value = '';
    try {
      this.servers.value = [...this.#around.extra, ...await this.#around.servers()];
    } catch (error) {
      this.listError.value = `Could not load the server list: ${reasonOf(error)}`;
      // The servers this client knows by itself can be played without the list.
      const known = Object.entries(GATEWAYS).map(([id, { name, gateway }]) => ({ id, name, gateway, players: 0, version: '', comment: '', accessRequired: false }));
      this.servers.value = [...this.#around.extra, ...known];
    }
  }

  choose(server: ServerEntry): void {
    if (server.gateway === undefined) return;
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
    const session = this.#session;
    const library = this.#library;
    if (session?.phase !== 'characters' || library === undefined) return;
    this.error.value = '';
    this.busy.value = 'Entering the game…';
    const play = new Play(session, name, () => library.then(({ client }) => client.text('hfiles')));
    session.play(name);
    // The map comes before the server says that the game has begun.
    play.world = this.#around.world(play, library, (reason) => {
      if (this.play.value === play) this.#fail(`Cannot show the world: ${reason}`);
    });
    this.play.value = play;
  }

  /** Says why a name or race will not do, or asks the server for the character. */
  create(name: string, archetype: string): void {
    if (this.busy.value || this.#session?.phase !== 'characters') return;
    const rules = this.rules.value;
    this.error.value = rules ? complaint('A character name', name, rules.character) : '';
    if (this.error.value) return;
    this.busy.value = 'Creating the character…';
    this.#session.createCharacter(name, archetype);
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
    this.play.value?.stop();
    this.play.value = undefined;
    this.lost.value = undefined;
    this.characters.value = [];
    this.busy.value = '';
  }

  #hangUp(): void {
    this.#session?.close();
    this.#session = undefined;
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
    if (server?.gateway === undefined || !login) return;
    const mine = ++this.#attempt;
    const stale = () => mine !== this.#attempt;
    this.#hangUp();
    this.error.value = '';
    this.busy.value = 'Connecting…';
    let session: Session | undefined;
    let refusal = '';
    /** The login did not work, although the connection does. */
    const refused = (reason: string) => {
      if (back === undefined) return this.#fail(reason);
      this.#hangUp();
      this.#ended(reason, FINAL.test(reason) ? 'server' : 'lost');
    };
    try {
      const transport = await this.#around.connect(gatewayUrl(server.gateway, this.#around.page));
      if (stale()) return transport.close();
      const assets = new AssetClient(transport);
      const current = session = new Session(transport, {
        phase: (phase) => {
          if (stale()) return;
          if (phase === 'access') {
            if (login.code === '') {
              refused('This server needs an access code.');
              this.needsCode.value = true;
              return;
            }
            try { current.sendAccessCode(login.code); } catch { refused('That is not an access code: it has 16 letters and digits.'); }
          } else if (phase === 'account') {
            this.busy.value = register ? 'Creating the account…' : 'Logging in…';
            this.#authenticate(assets, current, login, register).catch((error: unknown) => {
              if (!stale()) refused(reasonOf(error));
            });
          }
        },
        characters: (account, characters) => {
          if (stale()) return;
          refusal = '';
          this.account.value = account;
          change({ account });
          this.characters.value = characters;
          this.busy.value = '';
          this.error.value = '';
          if (back !== undefined && characters.some(({ name }) => name === back)) {
            const before = this.play.value;
            before?.stop();
            this.enter(back);
            // What was said before stays readable.
            if (before) this.play.value?.resume(before);
            return;
          }
          if (back !== undefined) {
            this.play.value?.stop();
            this.play.value = this.lost.value = undefined;
          }
          this.stage.value = 'characters';
        },
        loginFailed: () => {
          if (!stale()) refused(refusal || 'The server refused the login.');
        },
        playing: (self) => {
          if (stale()) return;
          refusal = '';
          this.play.value!.begin(self);
          this.busy.value = '';
          this.lost.value = undefined;
          this.#entered = this.#around.now();
          this.#returned = back !== undefined;
          this.stage.value = 'game';
        },
        message: (message) => {
          if (stale()) return;
          if (current.phase === 'playing') return this.play.value?.message(message);
          if (current.phase === 'entering') this.play.value?.message(message);
          if (message.color.toLowerCase() === REFUSED) {
            refusal = plain(message.text);
            if (current.phase === 'entering') {
              this.#cancel?.();
              this.#cancel = this.#around.later(() => {
                if (!stale() && current.phase === 'entering') refused(refusal);
              }, REFUSAL_MS);
            }
            // These come without any other answer.
            if (current.phase === 'account' && register) refused(refusal);
            else if (current.phase === 'characters') {
              this.busy.value = '';
              this.error.value = refusal;
              refusal = ''; // It has been told, and is no reason for what comes later.
            }
          }
        },
        packet: (packet) => {
          if (!stale()) this.play.value?.receive(packet);
        },
        closed: (reason, end) => {
          if (stale()) return;
          this.#ended(refusal || reason, end);
        },
      });
      this.#session = current;
    } catch (error) {
      if (stale()) return session?.close();
      this.#ended(reasonOf(error), 'lost');
    }
  }

  /** Checks the login against the server's own rules, since it does not answer some mistakes. */
  async #authenticate(assets: AssetClient, session: Session, { account, password }: Login, register: boolean): Promise<void> {
    const rules = parseRules(await assets.text('settings'));
    if (session.phase !== 'account') return;
    this.rules.value = rules;
    const wrong = complaint('An account name', account, rules.account) || complaint('A password', password, rules.password);
    if (wrong) throw new Error(wrong);
    const library = this.#library = Library.load(assets);
    library.then((loaded) => {
      if (this.#library === library) this.library.value = loaded;
    }, () => { /* Entering the game reports it. */ });
    if (register) session.register(account, password);
    else session.login(account, password);
  }

  #ended(reason: string, end: End): void {
    this.#attempt += 1; // Whatever else this connection reports is old.
    this.#cancel?.();
    this.#cancel = undefined;
    this.busy.value = '';
    this.#session = undefined;
    if (this.stage.value !== 'game') return this.#fail(this.play.value || this.characters.value.length > 0 ? `Disconnected: ${reason}` : `Could not connect: ${reason}`);
    // The world stays as it was seen last, behind the notice.
    let again = true;
    const inGame = this.lost.value === undefined;
    if (inGame) {
      this.#tries = 0;
      again = !this.#returned || this.#around.now() - this.#entered > STEADY_MS;
    }
    const wait = RETRIES[this.#tries];
    const retrying = end === 'lost' && settings.value.reconnect && wait !== undefined && again;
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
