import { decodeServer, encodeClient, Feature, Goodbye_Reason, LoginRefused_Reason, type ClientMessage, type Limits, type LoginRefused, type ServerMessage } from '@atrinik/play-protocol';
import type { Play as AnyPlay } from '../play/play.ts';
import type { Connection, End, Events, Login, Page, Part } from '../server.ts';
import { loadPack, type Pack } from './pack.ts';
import { Pieces } from './pieces.ts';
import { Play } from './play.ts';
import { dialTransport, offered } from './transport.ts';
import { tileOf } from './walk.ts';
import { World } from './world.ts';

/** How long the server may take to answer at all. */
const HELLO_MS = 15_000;
/** How long WebTransport is waited for. Some networks let nothing of it through, and never say so. */
const TRY_MS = 3000;
/** How often the server is told of corrections. */
const REPORT_MS = 60_000;
/** The part of `WebSocket` that a connection needs. */
export interface Socket {
  binaryType: string;
  readonly readyState: number;
  onopen: ((event: never) => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: ((event: never) => void) | null;
  /** `isLatest` marks what the next one replaces, so that it may be lost. */
  send(data: Uint8Array<ArrayBuffer>, isLatest?: boolean): void;
  close(): void;
}
/** What this part needs from the browser; tests have their own. */
export interface Browser {
  dial(url: string): Socket;
  /** The same over WebTransport, with the fingerprints of the server's own certificates; missing where the browser has none. */
  dialTransport?: ((url: string, certificates: readonly string[]) => Socket) | undefined;
  get(url: string, options?: RequestInit): Promise<Response>;
  pack(): Promise<Pack>;
  now(): number;
}
const BROWSER: Browser = {
  dial: (url) => new WebSocket(url) as Socket, dialTransport: 'WebTransport' in globalThis ? dialTransport : undefined,
  get: (url, options) => fetch(url, options), pack: loadPack, now: () => performance.now(),
};
const OPEN = 1;

/** What lets a page back into the game without the password. It is never kept anywhere but here. */
interface Ticket {
  readonly address: string;
  readonly account: string;
  readonly password: string;
  readonly token: Uint8Array;
  /** How long the character waits, and since when. */
  readonly seconds: number;
  cut?: number;
}
/** Holds the one ticket of the page. */
interface Pocket {
  ticket: Ticket | undefined;
  /** Servers that only a WebSocket reaches from here. */
  readonly plain: Set<string>;
}

const GOODBYE: Readonly<Record<number, readonly [reason: string, end: End]>> = {
  [Goodbye_Reason.FEATURE_MISSING]: ['this page is too old for the server. Please reload it', 'broken'],
  [Goodbye_Reason.TAKEN_OVER]: ['somebody logged in with this character somewhere else', 'broken'],
  [Goodbye_Reason.SHUTTING_DOWN]: ['the server is shutting down', 'lost'],
  [Goodbye_Reason.SERVER_FULL]: ['the server is full', 'lost'],
  [Goodbye_Reason.LOGIN_TIMEOUT]: ['logging in took too long', 'broken'],
  [Goodbye_Reason.BAD_MESSAGE]: ['the server did not understand this page', 'broken'],
  [Goodbye_Reason.TOO_MANY_MESSAGES]: ['this page sent too much', 'broken'],
};
const AWAY = 'You were away for too long. Please log in again.';

/** The addresses of the game, for a WebSocket and for WebTransport, and the one that everything else on the server begins with. */
export function addresses(address: string, page: string): { readonly play: string; readonly transport: string; readonly files: string } {
  const url = new URL(address, page);
  if (!/^(ws|http)s?:$/.test(url.protocol) || !url.pathname.endsWith('/play') || url.username !== '' || url.password !== '') throw new Error('this is not the address of a server');
  [url.search, url.hash] = ['', ''];
  const [play, files] = [new URL(url), new URL('.', url)];
  play.protocol = play.protocol.replace('http', 'ws');
  // It is always encrypted, but on the same port.
  const transport = new URL(`https://${url.hostname}:${url.port || (/^(ws|http):$/.test(url.protocol) ? 80 : 443)}${url.pathname}`);
  files.protocol = files.protocol.replace('ws', 'http');
  return { play: play.href, transport: transport.href, files: files.href };
}

/** One connection to the new server, as `spec/play.md` in `atrinik/protocol` describes it. */
class AtrinikConnection implements Connection {
  readonly #browser: Browser;
  readonly #pocket: Pocket;
  readonly #address: string;
  readonly #login: Login;
  readonly #page: Page;
  readonly #events: Events;
  #socket: Socket | undefined;
  #limits: Limits | undefined;
  #over = false;
  #reached = false;
  /** The answer to a login or a return is awaited. */
  #asked: 'login' | 'resume' | undefined;
  #heard = 0;
  #cancel: (() => void) | undefined;
  /** Stops waiting for WebTransport, while it is tried. */
  #cancelTry: (() => void) | undefined;
  #info: Promise<unknown> | undefined;
  /** The connection goes over WebTransport. */
  #isTransport = false;
  #pack: Promise<Pack> | undefined;
  #files = '';
  #world: World | undefined;
  /** The server knows the rule for walking. */
  #walks = false;
  #play: Play | undefined;
  #own: number | undefined;
  #entered = false;
  /** Stops the reports of corrections; missing until the first one is due. */
  #cancelReport: (() => void) | undefined;
  #counts = false;

  constructor(browser: Browser, pocket: Pocket, address: string, login: Login, page: Page, events: Events) {
    [this.#browser, this.#pocket, this.#address, this.#login, this.#page, this.#events] = [browser, pocket, address, login, page, events];
    void Promise.resolve().then(() => this.#start());
  }

  get ready(): boolean { return !this.#over && this.#world !== undefined; }

  /** The server gives every account its character. */
  create(): void { this.#events.complaint('This server makes no characters yet.'); }

  enter(name: string): AnyPlay {
    const world = this.#world!;
    const play = this.#play = new Play(name, world, {
      now: this.#browser.now, later: this.#page.later,
      use: (arrival, { level, ...at }) => this.#send({ case: 'useExit', value: { arrival, level, ...tileOf(at) } }),
    });
    void this.#pack!.then((pack) => {
      if (this.#over) return;
      world.use(pack);
      void world.ready.then(() => this.#tellMissing(play, pack));
      void this.#compare(play, pack);
    }, () => { /* The view reports it. */ });
    // The world may have come before.
    void Promise.resolve().then(() => this.#begin());
    return play;
  }

  close(): void {
    this.#pocket.ticket = undefined;
    this.#stop();
  }

  #start(): void {
    if (this.#over) return;
    const { ticket } = this.#pocket;
    const { account, password } = this.#login;
    if (ticket && (ticket.address !== this.#address || ticket.account !== account || ticket.password !== password)) this.#pocket.ticket = undefined;
    else if (ticket?.cut !== undefined && this.#browser.now() - ticket.cut > ticket.seconds * 1000) {
      this.#pocket.ticket = undefined;
      return this.#events.refused(AWAY, { final: true, code: false });
    }
    try {
      const { play, transport, files } = addresses(this.#address, this.#page.address);
      this.#files = files;
      if (this.#browser.dialTransport && !this.#pocket.plain.has(this.#address)) return this.#try(transport, play);
      this.#use(this.#browser.dial(play));
    } catch (error) {
      this.#end(error instanceof Error ? error.message : 'unknown error', 'broken');
    }
  }

  /** Goes over WebTransport if the server offers it and it answers soon, and else over a WebSocket. */
  #try(transport: string, play: string): void {
    let tried: Socket | undefined;
    const settle = () => {
      this.#cancelTry?.();
      this.#cancelTry = undefined;
      if (tried) [tried.onopen, tried.onclose] = [null, null];
    };
    const instead = () => {
      if (this.#over || !this.#cancelTry) return;
      settle();
      tried?.close();
      try {
        const socket = this.#browser.dial(play);
        // Only a server that answers this way shows that the other one is what fails.
        this.#use(socket, () => { if (tried) this.#pocket.plain.add(this.#address); });
      } catch (error) {
        this.#end(error instanceof Error ? error.message : 'unknown error', 'broken');
      }
    };
    this.#cancelTry = this.#page.later(instead, TRY_MS);
    // The fingerprints change every few days, so they are asked for each time.
    void this.#ask().then((info) => {
      const certificates = offered(info);
      if (this.#over || !this.#cancelTry) return;
      if (!certificates) return instead();
      // The question took its own time.
      this.#cancelTry();
      this.#cancelTry = this.#page.later(instead, TRY_MS);
      tried = this.#socket = this.#browser.dialTransport!(transport, certificates);
      tried.onclose = instead;
      tried.onopen = () => {
        settle();
        this.#isTransport = true;
        this.#use(tried!);
        tried!.onopen!(undefined as never);
      };
    }).catch(instead);
  }

  /** What the server says about itself. */
  #ask(): Promise<unknown> {
    return this.#info ??= this.#browser.get(`${this.#files}info`, { credentials: 'omit', cache: 'no-store' }).then((response) => (response.ok ? response.json() : undefined));
  }

  /** Says hello as soon as the line is open, and hears what comes. */
  #use(socket: Socket, opened?: () => void): void {
    this.#socket = socket;
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => {
      opened?.();
      this.#send({ case: 'hello', value: { features: [Feature.WORLD, Feature.WALKING, Feature.CORRECTIONS] } });
    };
    socket.onmessage = ({ data }) => this.#receive(data);
    socket.onclose = () => this.#end(this.#reached ? 'the connection was cut' : 'the server cannot be reached', 'cut');
    this.#heard = this.#browser.now();
    this.#listen(HELLO_MS);
  }

  /** Ends the connection when nothing is heard for so long. */
  #listen(patience: number): void {
    this.#cancel?.();
    const left = this.#heard + patience - this.#browser.now();
    if (left <= 0) return this.#end('the server does not answer', 'cut');
    this.#cancel = this.#page.later(() => this.#listen(patience), left);
  }

  #send(message: { [Case in NonNullable<ClientMessage['message']['case']>]: { case: Case; value: Omit<Extract<ClientMessage['message'], { case: Case }>['value'], '$typeName' | '$unknown'> } }[NonNullable<ClientMessage['message']['case']>]): void {
    if (this.#socket?.readyState === OPEN) this.#socket.send(encodeClient({ message }, this.#limits?.maxMessageBytes), message.case === 'steps');
  }

  #receive(data: unknown): void {
    if (this.#over) return;
    this.#heard = this.#browser.now();
    this.#reached = true;
    let message: ServerMessage['message'];
    try {
      if (!(data instanceof ArrayBuffer)) throw new Error('a text');
      ({ message } = decodeServer(new Uint8Array(data)));
    } catch {
      return this.#end('the server sent something that this page cannot read', 'broken');
    }
    switch (message.case) {
      case 'hello': return this.#greeted(message.value.features, message.value.limits);
      case 'loggedIn': return this.#loggedIn(message.value.token);
      case 'loginRefused': return this.#refused(message.value);
      case 'aliveCheck': return this.#send({ case: 'alive', value: { number: message.value.number } });
      case 'goodbye': return this.#end(...GOODBYE[message.value.reason] ?? ['the server ended the connection', 'broken'] as const);
      case 'arrived':
        if (!this.#world) return;
        this.#world.arrived(message.value);
        this.#own = message.value.ownId;
        if (this.#counts && !this.#cancelReport) this.#report();
        return this.#begin();
      // Before the character has arrived, these belong nowhere.
      case 'pieces': return this.#own === undefined ? undefined : this.#world?.list(message.value);
      case 'sight': return this.#own === undefined ? undefined : this.#world?.see(message.value);
      case 'place': return this.#play?.at(message.value);
      case 'positions': return this.#own === undefined ? undefined : this.#world?.positions(message.value);
      // What is not known is ignored.
      default:
    }
  }

  #greeted(features: readonly Feature[], limits: Limits | undefined): void {
    if (this.#limits || !limits) return;
    this.#limits = limits;
    this.#listen(limits.silenceSeconds * 1000);
    this.#walks = features.includes(Feature.WALKING);
    this.#counts = this.#walks && features.includes(Feature.CORRECTIONS);
    if (!features.includes(Feature.WORLD)) return this.#end('this server has no world to show', 'broken');
    const { ticket } = this.#pocket;
    // Everything takes a while, so it begins now.
    this.#pack = this.#browser.pack();
    this.#pack.catch(() => {});
    if (ticket) {
      this.#asked = 'resume';
      return this.#send({ case: 'resume', value: { token: ticket.token } });
    }
    this.#events.busy('Logging in…');
    this.#asked = 'login';
    try {
      this.#send({ case: 'login', value: { name: this.#login.account, password: this.#login.password } });
    } catch {
      this.#events.refused('A name may be 64 characters long and a password 256. Neither may be empty.', { final: true, code: false });
    }
  }

  #loggedIn(token: Uint8Array): void {
    if (!this.#asked || !this.#limits || !this.#pack) return;
    this.#asked = undefined;
    const { account, password } = this.#login;
    this.#pocket.ticket = { address: this.#address, account, password, token, seconds: this.#limits.resumeSeconds };
    this.#send({ case: 'tokenReceived', value: {} });
    const pieces = new Pieces(`${this.#files}pieces/`, { get: this.#browser.get, later: this.#page.later }, () => this.#world?.touch());
    this.#world = new World(pieces, {
      walks: this.#walks, now: this.#browser.now, send: (last, steps) => this.#send({ case: 'steps', value: { last, steps: steps.map(([x, y]) => ({ x, y })) } as never }),
    });
    this.#events.library(this.#pack.then(({ library }) => library));
    this.#events.characters(account, [{ name: account, archetype: '', region: '', animation: 0, level: 0 }]);
  }

  #refused({ reason, retrySeconds }: LoginRefused): void {
    const resuming = this.#asked === 'resume';
    if (!this.#asked) return;
    this.#asked = undefined;
    if (reason === LoginRefused_Reason.TOO_MANY_ATTEMPTS) {
      const wait = `Too many attempts. Try again in ${retrySeconds === 1 ? 'a second' : `${retrySeconds} seconds`}.`;
      // The token is still good.
      return resuming ? this.#end(wait, 'lost') : this.#events.refused(wait, { final: true, code: false });
    }
    if (resuming) this.#pocket.ticket = undefined;
    this.#events.refused(reason === LoginRefused_Reason.WRONG_NAME_OR_PASSWORD ? 'The name or the password is wrong.' : resuming ? AWAY : 'The server refused the login.', { final: true, code: false });
  }

  /** The game begins when the character is in the world and the page has taken it. */
  #begin(): void {
    if (this.#over || this.#own === undefined || !this.#play) return;
    this.#play.begin(this.#own);
    if (!this.#entered) this.#events.entered();
    this.#entered = true;
  }

  /** Tells the server once a minute how often it had to correct the player's steps. */
  #report(): void {
    this.#cancelReport = this.#page.later(() => {
      const counted = this.#world!.walk.count();
      if (counted) this.#send({ case: 'corrections', value: counted });
      this.#report();
    }, REPORT_MS);
  }

  #tellMissing(play: Play, { missing }: Pack): void {
    // The first picture is made right after this.
    this.#page.later(() => {
      if (missing.size === 0 || play.closed) return;
      console.warn(`missing pictures (${missing.size}):`, [...missing].map((name) => name || '(one without a name)').join(', '));
      play.once(missing.size === 1 ? 'A picture is missing and shows as a grey block.' : `${missing.size} pictures are missing and show as grey blocks.`);
    }, 1000);
  }

  /** Tells the player if the server's world was made for other pictures than this page has. */
  async #compare(play: Play, { release }: Pack): Promise<void> {
    try {
      const wanted = (await this.#ask() as { art_release?: unknown } | undefined)?.art_release;
      if (typeof wanted !== 'string' || wanted === '' || wanted === release || play.closed) return;
      play.once(`The world of this server is made for the pictures of ${wanted.slice(0, 40)}, but this page has ${release === '' ? 'others' : `those of ${release}`}. Some may be missing or wrong.`, true);
    } catch { /* It is only a hint. */ }
  }

  #stop(): void {
    this.#over = true;
    for (const cancel of [this.#cancel, this.#cancelTry, this.#cancelReport]) cancel?.();
    this.#cancel = this.#cancelTry = undefined;
    this.#world?.stop();
    if (this.#play) this.#play.closed = true;
    this.#socket?.close();
  }

  #end(reason: string, end: End): void {
    if (this.#over) return;
    this.#stop();
    // It opened and then let nothing through.
    if (this.#isTransport && !this.#reached) this.#pocket.plain.add(this.#address);
    const { ticket } = this.#pocket;
    const back = end === 'cut' || end === 'lost';
    if (!back) this.#pocket.ticket = undefined;
    else if (ticket) ticket.cut ??= this.#browser.now();
    this.#events.closed(reason, end === 'cut' && !ticket ? 'lost' : end);
  }
}

export const atrinik = (browser = BROWSER): Part => {
  const pocket: Pocket = { ticket: undefined, plain: new Set() };
  return {
    forget: () => { pocket.ticket = undefined; },
    connect: (address, login, page, events) => new AtrinikConnection(browser, pocket, address, login, page, events),
  };
};
