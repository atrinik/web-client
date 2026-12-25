/**
 * Everything that only Classic's servers need. Nothing else imports from this
 * folder; `../servers.ts` loads it once the list has such a server to play on.
 */
import { Library } from '../assets/library.ts';
import { complaint, type Rules } from '../assets/rules.ts';
import { plain } from '../play/markup.ts';
import type { Connection, Events, Login, Message, Page, Part } from '../server.ts';
import { AssetClient } from './assets.ts';
import { Play } from './play/play.ts';
import { Send } from './protocol/commands.ts';
import { PacketWriter } from './protocol/packet.ts';
import { parseRules } from './rules.ts';
import { Session, type Phase } from './session.ts';
import { connectGateway, gatewayUrl, type Transport } from './transport.ts';

const REFUSED = 'ff3030';
/** After a refusal to enter the game, how long the server has to close or let the player in after all. */
const REFUSAL_MS = 3000;
/** Refusals that trying again does not change. */
const FINAL = /access code|no such account|invalid password/i;

type Dial = (url: string) => Promise<Transport>;

/** From the first byte to a gateway until the end of the game. */
class ClassicConnection implements Connection {
  readonly #login: Login;
  readonly #page: Page;
  readonly #events: Events;
  #session: Session | undefined;
  #library: Promise<Library> | undefined;
  #rules: Rules | undefined;
  #play: Play | undefined;
  /** What the server said against the last request. */
  #refusal = '';
  #cancel: (() => void) | undefined;
  /** Nothing more is told. */
  #over = false;

  constructor(dial: Dial, address: string, login: Login, page: Page, events: Events) {
    this.#login = login;
    this.#page = page;
    this.#events = events;
    // Not before whoever asked for it has it.
    void Promise.resolve().then(() => this.#connect(dial, address));
  }

  get ready(): boolean { return this.#session?.phase === 'characters'; }
  readonly lists = true;

  create(name: string, archetype: string): void { this.#session!.createCharacter(name, archetype); }

  enter(name: string): Play {
    const [session, library] = [this.#session!, this.#library!];
    const play = new Play(session, name, () => library.then(({ client }) => client.text('hfiles')), this.#rules);
    session.play(name);
    return (this.#play = play);
  }

  close(): void {
    this.#end();
    this.#session?.close();
  }

  command(text: string): void { this.#session?.command(new PacketWriter(Send.PLAYER_CMD).string(text)); }

  #end(): void {
    this.#over = true;
    this.#cancel?.();
    this.#cancel = undefined;
  }

  async #connect(dial: Dial, address: string): Promise<void> {
    try {
      const transport = await dial(gatewayUrl(address, this.#page.address));
      if (this.#over) return transport.close();
      const assets = new AssetClient(transport);
      const session = this.#session = new Session(transport, {
        phase: (phase) => { if (!this.#over) this.#entered(phase, session, assets); },
        characters: (account, characters) => {
          if (this.#over) return;
          this.#refusal = '';
          this.#events.characters(account, characters.map((character) => ({ ...character, id: character.name })));
        },
        loginFailed: () => this.#refused(this.#refusal || 'The server refused the login.'),
        playing: (self) => {
          if (this.#over) return;
          this.#refusal = '';
          this.#play!.begin(self);
          this.#events.entered();
        },
        message: (message) => { if (!this.#over) this.#message(message, session); },
        packet: (packet) => { if (!this.#over) this.#play?.receive(packet); },
        closed: (reason, end) => {
          if (this.#over) return;
          this.#end();
          this.#events.closed(this.#refusal || reason, end);
        },
      });
    } catch (error) {
      if (this.#over) return this.#session?.close();
      this.#end();
      this.#events.closed(reasonOf(error), 'lost');
    }
  }

  #entered(phase: Phase, session: Session, assets: AssetClient): void {
    const { code, register } = this.#login;
    if (phase === 'access') {
      if (code === '') return this.#refused('This server needs an access code.', true);
      try { session.sendAccessCode(code); } catch { this.#refused('That is not an access code: it has 16 letters and digits.'); }
    } else if (phase === 'account') {
      this.#events.busy(register ? 'Creating the account…' : 'Logging in…');
      this.#authenticate(assets, session).catch((error: unknown) => this.#refused(reasonOf(error)));
    }
  }

  /** Checks the login against the server's own rules, since it does not answer some mistakes. */
  async #authenticate(assets: AssetClient, session: Session): Promise<void> {
    const { account, password, register } = this.#login;
    const rules = parseRules(await assets.text('settings'));
    if (this.#over || session.phase !== 'account') return;
    this.#rules = rules;
    this.#events.rules(rules);
    const wrong = complaint('An account name', account, rules.account) || complaint('A password', password, rules.password);
    if (wrong) throw new Error(wrong);
    this.#events.library(this.#library = Library.load(assets));
    if (register) session.register(account, password);
    else session.login(account, password);
  }

  #message(message: Message, session: Session): void {
    if (session.phase === 'playing') return this.#play?.message(message);
    if (session.phase === 'entering') this.#play?.message(message);
    if (message.color.toLowerCase() !== REFUSED) return;
    this.#refusal = plain(message.text);
    if (session.phase === 'entering') {
      this.#cancel?.();
      this.#cancel = this.#page.later(() => {
        if (session.phase === 'entering') this.#refused(this.#refusal);
      }, REFUSAL_MS);
    }
    // These come without any other answer.
    if (session.phase === 'account' && this.#login.register) this.#refused(this.#refusal);
    else if (session.phase === 'characters') {
      this.#events.complaint(this.#refusal);
      this.#refusal = ''; // It has been told, and is no reason for what comes later.
    }
  }

  /** The login did not work, although the connection does. */
  #refused(reason: string, code = false): void {
    if (!this.#over) this.#events.refused(reason, { final: FINAL.test(reason), code });
  }
}

/** `dial` opens the way to a gateway; tests have their own. */
export const classic = (dial: Dial = connectGateway): Part => ({
  connect: (address, login, page, events) => new ClassicConnection(dial, address, login, page, events),
});

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : 'unknown error');
