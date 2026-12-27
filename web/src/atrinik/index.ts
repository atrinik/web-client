import {
  decodeServer, encodeClient, Feature, Goodbye_Reason, isCharacterName, Look_Gender, LoginRefused_Reason, MAXIMUM_CHARACTERS,
  type Characters, type ClientMessage, type Limits, type LoginRefused, type Look, type PeopleChoices, type Refused, type ServerMessage,
} from '@atrinik/play-protocol';
import type { Making } from '../assets/rules.ts';
import type { Play as AnyPlay } from '../play/play.ts';
import type { Connection, End, Events, Login, Page, Part } from '../server.ts';
import { offerOf } from './models.ts';
import { loadPack, type Pack } from './pack.ts';
import { Pieces } from './pieces.ts';
import { Play } from './play.ts';
import { dialTransport, offered } from './transport.ts';
import { tileOf } from './walk.ts';
import { BAD_NAME, loginRefusal, NAMES, refusal, tooMany, type Wish } from './words.ts';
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
type Case = NonNullable<ClientMessage['message']['case']>;
/** What the page can send. */
type Sent = { [One in Case]: { case: One; value: Omit<Extract<ClientMessage['message'], { case: One }>['value'], '$typeName' | '$unknown'> } }[Case];

/** What the server says about items. */
type ItemMessage = Extract<ServerMessage['message'], { case: 'inventory' | 'contents' | 'closed' | 'reading' | 'done' | 'itemDetails' | 'dyed' }>;
/** And about fighting. */
type FightMessage = Extract<ServerMessage['message'], { case: 'own' | 'targeted' | 'died' }>;
/** And about talking and quests. */
type TalkMessage = Extract<ServerMessage['message'], { case: 'speech' | 'talkEnded' | 'line' | 'journal' }>;
/** And about trade. */
type TradeMessage = Extract<ServerMessage['message'], { case: 'trade' | 'tradeEnded' }>;
/** And about who has called the weather. */
type CallMessage = Extract<ServerMessage['message'], { case: 'weatherCalled' }>;

/** What lets a page back into the game without the password. It is never kept anywhere but here. */
interface Ticket {
  readonly address: string;
  readonly account: string;
  readonly password: string;
  readonly token: Uint8Array;
  /** How long the character waits, and since when. */
  readonly seconds: number;
  cut?: number;
  /** The character that entered last. */
  character: string;
}
/** Holds the one ticket of the page. */
interface Pocket {
  ticket: Ticket | undefined;
  /** Servers that only a WebSocket reaches from here. */
  readonly plain: Set<string>;
  /** The server and name of an account that was to be made when the connection broke. It may exist. */
  doubt: string | undefined;
}

const GOODBYE: Readonly<Record<number, readonly [reason: string, end: End]>> = {
  [Goodbye_Reason.FEATURE_MISSING]: ['this page is too old for the server. Please reload it', 'broken'],
  [Goodbye_Reason.TAKEN_OVER]: ['somebody logged in to this account somewhere else', 'broken'],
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
  #asked: 'login' | 'register' | 'resume' | undefined;
  /** This login only finds out whether the account exists already. */
  #looksFirst = false;
  #heard = 0;
  #cancel: (() => void) | undefined;
  /** Stops waiting for WebTransport, while it is tried. */
  #cancelTry: (() => void) | undefined;
  #info: Promise<unknown> | undefined;
  /** The connection goes over WebTransport. */
  #isTransport = false;
  #pack: Promise<Pack> | undefined;
  /** The same once it has come, or has failed to. */
  #opened: { readonly pack: Pack | undefined } | undefined;
  #files = '';
  #world: World | undefined;
  /** The server knows the rule for walking. */
  #walks = false;
  #play: Play | undefined;
  #own: number | undefined;
  #entered = false;
  /** The server has a list of characters. */
  #lists = false;
  /** The server knows items. */
  #hasItems = false;
  /** What it said last; nothing before that, or if the player came straight back into the world. */
  #list: Characters | undefined;
  /** The page has a list already. */
  #told = false;
  #requests = 0;
  /** The server knows fighting. */
  #fights = false;
  /** The server knows talking and quests. */
  #talks = false;
  /** The server knows sitting down to rest. */
  #rests = false;
  /** The server knows trade. */
  #trades = false;
  /** The server knows dyeing. */
  #dyes = false;
  /** The server lets characters choose their look. */
  #chooses = false;
  /** What came about the character before the page had taken the game. */
  #early: (ItemMessage | FightMessage | TalkMessage | TradeMessage | CallMessage)[] = [];
  /** What the player wants from the server, until it answers. */
  #wish: { readonly request: number; readonly what: Wish; waits: boolean } | undefined;
  /** The number of the last step in the world before. */
  #steps = 0;
  /** Stops the reports of corrections; missing until the first one is due. */
  #cancelReport: (() => void) | undefined;
  #counts = false;

  constructor(browser: Browser, pocket: Pocket, address: string, login: Login, page: Page, events: Events) {
    [this.#browser, this.#pocket, this.#address, this.#login, this.#page, this.#events] = [browser, pocket, address, login, page, events];
    void Promise.resolve().then(() => this.#start());
  }

  get ready(): boolean { return !this.#over && !this.#wish && (this.#list !== undefined || this.#world !== undefined); }
  get lists(): boolean { return this.#lists; }

  create(name: string, look: string, choices: readonly number[] = []): void {
    if (this.#isName(name)) this.#want('make', (request) => ({ case: 'makeCharacter', value: { request, name, look: Number(look), choices: [...choices] } }));
  }

  name(id: string, name: string): void {
    if (this.#isName(name)) this.#want('name', (request) => ({ case: 'nameCharacter', value: { request, character: Number(id), name } }));
  }

  #isName(name: string): boolean {
    const is = isCharacterName(name);
    // The answer comes later, as from the server.
    if (!is) void Promise.resolve().then(() => { if (!this.#over) this.#events.complaint(BAD_NAME); });
    return is;
  }

  leave(): void {
    if (this.#lists && this.#entered && !this.#wish) this.#want('leave', (request) => ({ case: 'leave', value: { request } }));
  }

  stay(): void { if (this.#wish?.waits) this.#send({ case: 'stay', value: { request: this.#wish.request } }); }

  /** Asks the server for something. It does one thing after the other. */
  #want(what: Wish, message: (request: number) => Sent): void {
    this.#wish = { request: this.#requests += 1, what, waits: false };
    this.#send(message(this.#requests));
  }

  enter(id: string): AnyPlay {
    const character = this.#own === undefined ? this.#list?.characters.find(({ number }) => `${number}` === id) : undefined;
    const { ticket } = this.#pocket;
    if (character) {
      this.#want('enter', (request) => ({ case: 'enter', value: { request, character: character.number } }));
      this.#world = this.#newWorld();
      this.#world.ownLook = { ...character.look!, name: character.name };
      if (ticket) ticket.character = character.name;
    }
    const name = character?.name ?? (this.#lists ? ticket?.character ?? '' : id);
    const world = this.#world!;
    const play = this.#play = new Play(name, world, {
      now: this.#browser.now, later: this.#page.later,
      use: (arrival, { level, ...at }) => this.#send({ case: 'useExit', value: { arrival, level, ...tileOf(at) } }),
      ask: this.#hasItems ? ({ case: what, value }) => {
        const request = this.#requests += 1;
        this.#send({ case: what, value: { ...value, request } } as Sent);
        return request;
      } : undefined,
      dyes: this.#dyes,
      chooses: this.#chooses,
      target: this.#fights ? (thing, attack) => {
        const request = this.#requests += 1;
        this.#send({ case: 'target', value: { request, thing, attack } });
        return request;
      } : undefined,
      talk: this.#talks ? (message) => {
        const request = this.#requests += 1;
        this.#send(message(request));
        return request;
      } : undefined,
      trade: this.#trades ? (message) => {
        const request = this.#requests += 1;
        this.#send(message(request));
        return request;
      } : undefined,
      act: this.#fights ? ({ case: what, value }) => {
        const request = this.#requests += 1;
        this.#send({ case: what, value: { ...value, request } } as Sent);
        return request;
      } : undefined,
      sit: this.#rests ? (down) => {
        const request = this.#requests += 1;
        // Later steps make the character stand up again.
        this.#send({ case: 'sit', value: { request, down, lastStep: down ? world.walk.steps : 0 } });
        return request;
      } : undefined,
    });
    void this.#pack!.then((pack) => {
      if (this.#over) return;
      world.use(pack);
      play.pack = pack;
      void world.ready.then(() => this.#tellMissing(play, pack));
      void this.#compare(play, pack);
    }, () => { /* The view reports it. */ });
    for (const message of this.#early.splice(0)) this.#tell(message);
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
      this.#send({ case: 'hello', value: { features: [Feature.WORLD, Feature.WALKING, Feature.CORRECTIONS, Feature.CHARACTERS, Feature.ITEMS, Feature.FIGHTING, Feature.SPEED, Feature.TALKING, Feature.TRADE, Feature.FIGURES, Feature.RESTING, Feature.DYES, Feature.WEATHER, Feature.CHOICES] } });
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

  #send(message: Sent): void {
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
      case 'arrived': {
        if (!this.#world && (!this.#lists || this.#list || this.#asked || !this.#pocket.ticket)) return;
        // The player was in the world when the connection broke, and is there again.
        const isBack = !this.#world;
        this.#world ??= this.#newWorld();
        this.#world.arrived(message.value);
        this.#play?.inventory?.arrived();
        this.#play?.combat?.arrived();
        this.#play?.resting?.arrived();
        this.#play?.talk?.arrived();
        this.#play?.trade?.ended();
        this.#early = this.#early.filter(({ case: what }) => !['targeted', 'speech', 'talkEnded', 'trade', 'tradeEnded'].includes(what));
        this.#own = message.value.ownId;
        if (this.#wish?.what === 'enter') this.#wish = undefined;
        if (this.#counts && !this.#cancelReport) this.#report();
        if (isBack) this.#events.characters(this.#login.account, [{ id: '', name: this.#pocket.ticket!.character, region: '', animation: 0, level: 0 }], true);
        return this.#begin();
      }
      case 'characters': return this.#listed(message.value);
      case 'refused': return this.#denied(message.value);
      case 'leaving':
        if (this.#wish?.request !== message.value.request) return;
        this.#wish.waits = true;
        return this.#events.waiting?.(message.value.seconds);
      case 'inventory': case 'contents': case 'closed': case 'reading': case 'done': case 'itemDetails': case 'dyed':
        // The page takes the game a moment after the arrival, and must not miss what came in between.
        return this.#own === undefined || !this.#hasItems ? undefined : this.#play ? this.#tell(message) : void this.#early.push(message);
      case 'own': case 'targeted': case 'died':
        return this.#own === undefined || !this.#fights ? undefined : this.#play ? this.#tell(message) : void this.#early.push(message);
      case 'speech': case 'talkEnded': case 'line': case 'journal':
        return this.#own === undefined || !this.#talks ? undefined : this.#play ? this.#tell(message) : void this.#early.push(message);
      case 'trade': case 'tradeEnded':
        return this.#own === undefined || !this.#trades ? undefined : this.#play ? this.#tell(message) : void this.#early.push(message);
      case 'fight': return this.#own === undefined || !this.#fights ? undefined : this.#world?.fight(message.value);
      case 'saving': return this.#events.failing?.(message.value.failing);
      // Before the character has arrived, these belong nowhere.
      case 'pieces': return this.#own === undefined ? undefined : this.#world?.list(message.value);
      case 'sight': return this.#own === undefined ? undefined : this.#world?.see(message.value);
      case 'calendar': return this.#own === undefined ? undefined : this.#world?.climate.calendar(message.value);
      case 'weather': return this.#own === undefined ? undefined : this.#world?.climate.weather(message.value);
      case 'lightning': return this.#own === undefined ? undefined : this.#world?.climate.lightning(message.value);
      case 'weatherCalled': return this.#own === undefined ? undefined : this.#play ? this.#tell(message) : void this.#early.push(message);
      case 'place': return this.#play?.at(message.value);
      case 'positions': return this.#own === undefined ? undefined : this.#world?.positions(message.value);
      // What is not known is ignored.
      default:
    }
  }

  /** What the server says about the character. */
  #tell(message: ItemMessage | FightMessage | TalkMessage | TradeMessage | CallMessage): void {
    const { hardship, inventory: things, combat, resting, condition, hands, talk, trade, journal } = this.#play!;
    const inventory = things!;
    switch (message.case) {
      case 'own':
        hands!.receive(message.value);
        hardship.cold(message.value.cold, message.value.isStart);
        return condition!.receive(message.value);
      case 'targeted': return combat!.targeted(message.value);
      case 'died': return this.#play!.died(message.value.by);
      case 'inventory': return inventory.inventory(message.value);
      case 'contents': return inventory.contents(message.value);
      case 'closed': return inventory.closed(message.value.thing);
      case 'reading': return inventory.reading(message.value);
      case 'done': return void (combat?.answered(message.value.request) || resting?.answered(message.value.request) || hands?.answered(message.value.request) || talk?.answered(message.value.request) || trade?.answered(message.value.request) || inventory.answered(message.value.request));
      case 'dyed': return void inventory.answered(message.value.request, undefined, message.value.item);
      case 'itemDetails': return void inventory.answered(message.value.request, message.value);
      case 'speech': return talk!.speech(message.value);
      case 'talkEnded': return talk!.ended();
      case 'trade': return trade!.receive(message.value);
      case 'tradeEnded': return trade!.ended();
      case 'journal': return journal!.receive(message.value);
      case 'line': return this.#play!.said(message.value);
      case 'weatherCalled': return this.#play!.called(message.value);
    }
  }

  #greeted(features: readonly Feature[], limits: Limits | undefined): void {
    if (this.#limits || !limits) return;
    this.#limits = limits;
    this.#listen(limits.silenceSeconds * 1000);
    this.#walks = features.includes(Feature.WALKING);
    this.#counts = this.#walks && features.includes(Feature.CORRECTIONS);
    this.#lists = features.includes(Feature.CHARACTERS);
    this.#hasItems = this.#lists && features.includes(Feature.ITEMS);
    this.#fights = this.#hasItems && features.includes(Feature.FIGHTING);
    this.#rests = this.#fights && features.includes(Feature.RESTING);
    this.#talks = this.#hasItems && features.includes(Feature.TALKING);
    this.#trades = this.#talks && features.includes(Feature.TRADE);
    this.#dyes = this.#hasItems && features.includes(Feature.FIGURES) && features.includes(Feature.DYES);
    this.#chooses = this.#lists && features.includes(Feature.FIGURES) && features.includes(Feature.CHOICES);
    if (!features.includes(Feature.WORLD)) return this.#end('this server has no world to show', 'broken');
    const { ticket, doubt } = this.#pocket;
    if (this.#login.register && !this.#lists) return this.#events.refused('This server makes no accounts here. Ask whoever runs it for one.', { final: true, code: false });
    // Everything takes a while, so it begins now.
    this.#pack = this.#browser.pack();
    this.#pack.then((pack) => (this.#opened = { pack }), () => (this.#opened = { pack: undefined }));
    if (ticket) {
      this.#asked = 'resume';
      return this.#send({ case: 'resume', value: { token: ticket.token } });
    }
    // Perhaps only the answer was lost, and the code is used up.
    this.#looksFirst = this.#login.register && doubt === this.#isFor;
    this.#identify(this.#login.register && !this.#looksFirst ? 'register' : 'login');
  }

  /** What the login is for. */
  get #isFor(): string { return `${this.#address} ${this.#login.account}`; }

  #identify(asked: 'login' | 'register'): void {
    const { account: name, password, code: invite, register } = this.#login;
    this.#events.busy(register ? 'Creating the account…' : 'Logging in…');
    this.#asked = asked;
    if (asked === 'register') this.#pocket.doubt = this.#isFor;
    try {
      this.#send(asked === 'register' ? { case: 'register', value: { invite, name, password } } : { case: 'login', value: { name, password } });
    } catch {
      this.#events.refused(`A name may be 64 characters long and a password 256${asked === 'register' ? ', and an invite code has 16' : ''}. ${asked === 'register' ? 'None' : 'Neither'} may be empty.`, { final: true, code: false });
    }
  }

  #newWorld(): World {
    const pieces = new Pieces(`${this.#files}pieces/`, { get: this.#browser.get, later: this.#page.later }, () => world.touch());
    const world = new World(pieces, {
      walks: this.#walks, steps: this.#steps, now: this.#browser.now, send: (last, steps) => this.#send({ case: 'steps', value: { last, steps: steps.map(([x, y]) => ({ x, y })) } as never }),
    });
    return world;
  }

  #loggedIn(token: Uint8Array): void {
    if (!this.#asked || !this.#limits || !this.#pack) return;
    this.#asked = undefined;
    const { account, password } = this.#login;
    this.#pocket.ticket = { address: this.#address, account, password, token, seconds: this.#limits.resumeSeconds, character: this.#pocket.ticket?.character ?? '' };
    this.#send({ case: 'tokenReceived', value: {} });
    this.#events.library(this.#pack.then(({ library }) => library));
    // Otherwise the server says next whether the player is at the list or in the world.
    if (this.#lists) return;
    this.#pocket.doubt = undefined;
    this.#world = this.#newWorld();
    this.#events.characters(account, [{ id: account, name: account, region: '', animation: 0, level: 0 }], true);
  }

  /** The player is at the list, or something in it has changed. */
  #listed(list: Characters): void {
    if (!this.#lists || this.#asked || !this.#pocket.ticket) return;
    const isAnswer = this.#wish !== undefined && this.#wish.request === list.request;
    if (isAnswer) this.#wish = undefined;
    if (this.#own !== undefined) {
      // Only this leads out of the world.
      if (!isAnswer) return;
      this.#forgetWorld();
      this.#pocket.ticket.character = '';
    }
    this.#list = list;
    // The pictures are known by name only once their list is there.
    const tell = (pack?: Pack) => {
      if (this.#over || this.#list !== list) return;
      const characters = list.characters.map(({ number, name, look, level, place, inWorld }) => ({
        id: `${number}`, name, region: place, animation: pack?.animation(look!.animation) ?? 0, level, inWorld,
        look: { animation: look!.animation, ...(look!.people > 0 && { chosen: { people: look!.people, pairs: [...look!.choices] } }) },
      }));
      this.#events.making?.(makingOf(list.looks, pack, this.#chooses ? list.offers : undefined));
      const isNews = this.#told && !isAnswer;
      this.#told = true;
      this.#pocket.doubt = undefined;
      if (isNews) this.#events.changed?.(characters);
      else this.#events.characters(this.#login.account, characters);
    };
    // At once if possible: what comes next, such as the arrival, must not overtake it.
    if (this.#opened) tell(this.#opened.pack);
    else this.#pack!.then(tell, () => tell());
  }

  /** The player is not in the world any more, or did not get in. */
  #forgetWorld(): void {
    this.#steps = Math.max(this.#steps, this.#world?.walk.steps ?? 0);
    this.#world?.stop();
    if (this.#play) this.#play.closed = true;
    this.#world = this.#play = this.#own = undefined;
    this.#early = [];
    this.#entered = false;
  }

  #denied({ request, reason, retrySeconds }: Refused): void {
    if (this.#play?.combat?.denied(request, reason) || this.#play?.resting?.denied(request) || this.#play?.hands?.denied(request, reason) || this.#play?.talk?.denied(request, reason) || this.#play?.trade?.denied(request, reason) || this.#play?.inventory?.denied(request, reason, retrySeconds)) return;
    const wish = this.#wish;
    if (!wish || wish.request !== request) return;
    this.#wish = undefined;
    if (wish.what === 'enter') this.#forgetWorld();
    this.#events.complaint(refusal(wish.what, reason, retrySeconds));
  }

  #refused({ reason, retrySeconds }: LoginRefused): void {
    const asked = this.#asked;
    if (!asked) return;
    this.#asked = undefined;
    // The token is still good.
    if (asked === 'resume' && reason === LoginRefused_Reason.TOO_MANY_ATTEMPTS) return this.#end(tooMany(retrySeconds), 'lost');
    if (asked === 'resume') this.#pocket.ticket = undefined;
    if (asked === 'login' && this.#looksFirst && reason === LoginRefused_Reason.WRONG_NAME_OR_PASSWORD) return this.#identify('register');
    if (asked === 'register') this.#pocket.doubt = undefined;
    this.#events.refused(asked === 'resume' ? AWAY : loginRefusal(reason, retrySeconds, this.#login.register), { final: true, code: false });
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
      const counted = this.#own === undefined ? undefined : this.#world?.walk.count();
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
    if (this.#login.register && this.#pocket.doubt === this.#isFor && end === 'cut') reason += ' before you were logged in. Try again: if your account was made, you will be logged in';
    // It opened and then let nothing through.
    if (this.#isTransport && !this.#reached) this.#pocket.plain.add(this.#address);
    const { ticket } = this.#pocket;
    const back = end === 'cut' || end === 'lost';
    if (!back) this.#pocket.ticket = undefined;
    else if (ticket) ticket.cut ??= this.#browser.now();
    this.#events.closed(reason, end === 'cut' && !ticket ? 'lost' : end);
  }
}

/** What new characters can look like, by race. */
function makingOf(looks: readonly Look[], pack: Pack | undefined, offers: readonly PeopleChoices[] | undefined): Making {
  const races = new Map<string, { people: number; forms: { gender: string; archetype: string; face: string; animation: string }[] }>();
  for (const { number, race, gender, image, animation, people } of looks) {
    const name = race.charAt(0).toUpperCase() + race.slice(1);
    const { forms } = races.get(name) ?? races.set(name, { people, forms: [] }).get(name)!;
    const still = pack?.library.still(pack.animation(animation) ?? 0);
    forms.push({ gender: gender === Look_Gender.MALE ? 'male' : gender === Look_Gender.FEMALE ? 'female' : 'other', archetype: `${number}`, face: (still !== undefined && pack?.library.faces[still]?.name) || image, animation });
  }
  return { races: [...races].map(([name, { people, forms }]) => ({ name, description: '', forms, ...(people > 0 && { people }) })), hint: NAMES, most: MAXIMUM_CHARACTERS, ...(offers && { offers: offers.map(offerOf) }) };
}

export const atrinik = (browser = BROWSER): Part => {
  const pocket: Pocket = { ticket: undefined, plain: new Set(), doubt: undefined };
  return {
    forget: () => { pocket.ticket = undefined; },
    connect: (address, login, page, events) => new AtrinikConnection(browser, pocket, address, login, page, events),
  };
};
