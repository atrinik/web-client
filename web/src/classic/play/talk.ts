import { signal } from '@preact/signals';
import { Send } from '../protocol/commands.ts';
import { PacketReader, PacketWriter } from '../protocol/packet.ts';
import type { Session } from '../session.ts';
import { cellOf, type MapState } from '../world/map.ts';
import { HEARING, type Someone } from './combat.ts';
import { blank, readFields, type Item } from './items.ts';
import { parseMarkup, plain, plainText, type Link } from '../../play/markup.ts';

/** Past this the server has forgotten the talk, wherever its partner stood. */
const APART = 2 * HEARING;
/** The most bytes of a message; a frame holds little more. */
const LONGEST = 3000;
const SHOWN = 20_000;
const ANSWERS = 500;
const OBJECTS = 500;

/** What someone, or something, says and what can be answered. */
export interface Dialogue {
  readonly title: string;
  readonly text: string;
  /** Complete links, in order. */
  readonly answers: readonly string[];
  /** A picture by its name, or an animation. */
  readonly icon?: string;
  readonly animation?: { readonly number: number; readonly facing: number };
  readonly input?: { readonly text: string; readonly prefix: string; readonly raw: boolean; readonly empty: boolean };
  /** Items that the text shows, by their numbers. */
  readonly objects: ReadonlyMap<number, Item>;
}

/** Text to read: a book, the list of quests or a help page. */
export interface Page {
  readonly title: string;
  readonly text: string;
  /** Who signed it and when, without markup; what the writer wrote must not touch it. */
  readonly signed?: string;
}

export interface Notice { readonly text: string; readonly action: string; readonly milliseconds: number }

const Kind = { TEXT: 0, LINK: 1, ICON: 2, TITLE: 3, INPUT: 4, PREFIX: 5, TAB: 6, RAW: 7, EMPTY: 8, BOTTOM: 9, AUTOCOMPLETE: 10, RESTORE: 11, APPEND: 12, ANIMATION: 13, OBJECT: 14 } as const;

/** Reads an INTERFACE packet; undefined closes the window. */
export function readDialogue(body: Uint8Array, before?: Dialogue): Dialogue | undefined {
  const reader = new PacketReader(body);
  if (reader.remaining === 0) return undefined;
  let [title, text, start, prefix, raw, empty] = ['', '', undefined as string | undefined, '', false, false];
  let [icon, animation]: [string | undefined, Dialogue['animation']] = [undefined, undefined];
  let answers: string[] = [];
  let objects = new Map<number, Item>();
  while (reader.remaining > 0) {
    const kind = reader.u8();
    if (kind === Kind.TEXT) text = reader.string().slice(0, SHOWN);
    else if (kind === Kind.APPEND) text = (text + reader.string()).slice(-SHOWN);
    else if (kind === Kind.LINK) answers.push(reader.string());
    else if (kind === Kind.ICON) icon = reader.string();
    else if (kind === Kind.TITLE) title = reader.string();
    else if (kind === Kind.INPUT) start = reader.string();
    else if (kind === Kind.PREFIX) prefix = reader.string();
    else if (kind === Kind.RAW) raw = true;
    else if (kind === Kind.EMPTY) empty = true;
    else if (kind === Kind.AUTOCOMPLETE) reader.string();
    else if (kind === Kind.ANIMATION) {
      const number = reader.u16();
      reader.u8();
      animation = { number, facing: reader.u8() };
    } else if (kind === Kind.OBJECT) {
      const fields = reader.u16();
      const item = blank(reader.u32(), 0);
      readFields(reader, fields, item);
      objects.set(item.id, item);
    } else if (kind === Kind.RESTORE) {
      if (before) {
        ({ title, text, icon, animation } = { icon: undefined, animation: undefined, ...before });
        [answers, objects] = [[...before.answers], new Map(before.objects)];
        if (before.input) ({ text: start, prefix, raw, empty } = before.input);
      }
    } else if (kind !== Kind.TAB && kind !== Kind.BOTTOM) break; // Nothing behind an unknown kind can be read.
  }
  return {
    title: plain(title), text, answers: answers.slice(0, ANSWERS), objects: new Map([...objects].slice(-OBJECTS)),
    ...(icon !== undefined && { icon }), ...(animation && { animation }),
    ...(start !== undefined && { input: { text: start, prefix, raw, empty } }),
  };
}

/** Reads the text of a BOOK packet; `[book]` holds its title. */
export function readBook(body: Uint8Array, untitled = 'Book'): Page {
  const reader = new PacketReader(body);
  const text = reader.string();
  const title = parseMarkup(text).find((node) => typeof node !== 'string' && node.name === 'book');
  const signed: string[] = [];
  while (reader.remaining > 0 && signed.length < 2) signed.push(reader.string());
  return { title: title && typeof title !== 'string' ? plainText(title.children).trim() : untitled, text, ...(signed.length > 0 && { signed: signed.join(', ') }) };
}

/** How the list of quests begins, which comes as a book. */
const QUESTS = /^\s*\[(book\]Quest List\[\/book|title\]No quests to speak of)/;

/** Text whose brackets are no markup. */
const literal = (text: string): string => text.replace(/[[\]]/g, (bracket) => (bracket === '[' ? '&lsqb;' : '&rsqb;'));

/** Reads the help pages, by their names in lower case. */
export function readHelp(text: string): Map<string, Page> {
  const pages = new Map<string, Page>();
  const lines = text.split(/\r?\n/);
  let [name, title, body]: [string, string, string[]] = ['', '', []];
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at]!;
    if (line.startsWith('help ')) [name, title, body] = [line.slice(5).trim(), '', []];
    else if (line.startsWith('title ')) title = line.slice(6);
    else if (line === 'msg') for (at += 1; at < lines.length && lines[at] !== 'endmsg'; at += 1) body.push(lines[at]!);
    else if (line === 'end' && name !== '') {
      pages.set(name.toLowerCase(), { title: title || name, text: body.join('\n') });
      name = '';
    }
  }
  return pages;
}

export function readNotice(body: Uint8Array): Notice {
  const reader = new PacketReader(body);
  let [text, action, milliseconds] = ['', '', 0];
  while (reader.remaining > 0) {
    const kind = reader.u8();
    if (kind === 0) text = reader.string();
    else if (kind === 1) action = reader.string();
    else if (kind === 2) reader.string(); // A key of another client.
    else if (kind === 3) milliseconds = reader.u32();
    else break;
  }
  return { text, action, milliseconds };
}

export interface TalkEvents {
  /** Runs a text command. */
  say(text: string): void;
  note(text: string): void;
  /** The help pages as the server has them. */
  help(): Promise<string>;
}

/** Talking to others, and everything that comes to be read. */
export class Talk {
  readonly dialogue = signal<Dialogue | undefined>(undefined);
  readonly page = signal<Page | undefined>(undefined);
  readonly notice = signal<Notice | undefined>(undefined);
  readonly #session: Session;
  readonly #state: () => MapState | undefined;
  readonly #events: TalkEvents;
  /** How many lists of quests are still to come. */
  #asked = 0;
  #wanted = false;
  #help: Promise<Map<string, Page>> | undefined;
  /** Where the player stood when the present talk began. */
  #began: { readonly x: number; readonly y: number; readonly level: number; readonly generation: number } | undefined;

  constructor(session: Session, state: () => MapState | undefined, events: TalkEvents) {
    this.#session = session;
    this.#state = state;
    this.#events = events;
  }

  receive(body: Uint8Array): void {
    this.dialogue.value = readDialogue(body, this.dialogue.value);
    const state = this.#state();
    this.#began = this.dialogue.value && state && { ...state.player, generation: state.generation };
  }

  /** Closes the window once the server has forgotten the talk, about which it says nothing. */
  moved(): void {
    const [state, began] = [this.#state(), this.#began];
    if (!state || !began) return;
    const { x, y, level } = state.player;
    if (state.generation === began.generation && level === began.level && Math.max(Math.abs(x - began.x), Math.abs(y - began.y)) <= APART) return;
    this.close();
  }

  #talk(mode: number, write: (packet: PacketWriter) => PacketWriter = (packet) => packet): void {
    if (this.#session.phase === 'playing') this.#session.command(write(new PacketWriter(Send.TALK).u8(mode)));
  }

  close(): void {
    if (!this.dialogue.value) return;
    this.dialogue.value = this.#began = undefined;
    this.#talk(6);
  }

  /** Greets exactly this one; the server is silent if it is too far away or has nothing to say. */
  greet({ id, x, y, level }: Someone): void {
    const state = this.#state();
    const cell = state && cellOf(state, x, y);
    if (cell) this.#talk(7, (packet) => packet.u8(cell[0]).u8(cell[1]).u8(level - state.player.level).u32(id).string('hello'));
  }

  /** Says something in the present talk, or does what the text of a link asks for. */
  answer(text: string): void {
    if (new TextEncoder().encode(text).length > LONGEST) return this.#events.note('That is too long to send.');
    // What does not fit must not go round between here and the text commands.
    if (/^\/talk(?=\s|$)/.test(text)) return this.#direct(text);
    const help = /^\/help(?:\s+(.*))?$/s.exec(text);
    if (help) return void this.help(help[1]);
    if (text.startsWith('/')) this.#events.say(text);
    else this.#say(text);
  }

  /** `/talk MODE [WHOM] TEXT`, as links write it. */
  #direct(text: string): void {
    const [, mode = '', rest = ''] = /^\/talk ([1-5]) (.+)$/s.exec(text) ?? [];
    const [, name, spoken] = /^"([^"]*)" (.+)$/s.exec(rest) ?? [];
    const [, id, message] = /^(\d+) (.+)$/s.exec(rest) ?? [];
    if (mode === '1') this.#say(rest);
    else if (mode === '5' && spoken) this.#talk(5, (packet) => packet.string(name!).string(spoken));
    else if (/[234]/.test(mode) && message && Number(id) <= 0xffff_ffff) this.#talk(Number(mode), (packet) => packet.u32(Number(id)).string(message));
    else this.#events.note('Nobody understands that.');
  }

  #say(message: string): void {
    if (message !== '') this.#talk(1, (packet) => packet.string(message));
  }

  /** Sends what was typed into the window's input; returns whether it was. */
  type(typed: string): boolean {
    const input = this.dialogue.value?.input;
    if (!input) return false;
    const text = input.raw ? typed : literal(typed.trim().replace(/\s+/g, ' '));
    if (text === '' && !input.empty) return false;
    this.answer(input.prefix + text);
    return true;
  }

  /**
   * Does what a link asks for. Text commands are returned instead, for the player to look at and send: a label can hide
   * them, and what others wrote, such as the name of an item, may show in a window of the server.
   */
  follow(link: Link): string | undefined {
    if (link.kind === 'help') void this.help(link.topic);
    if (link.kind !== 'say' && link.kind !== 'close') return undefined;
    const command = /^\/(?!(help|talk)(\s|$))/.test(link.text);
    if (!command && link.text !== '') this.answer(link.text);
    if (link.kind === 'close') this.close();
    return command ? link.text : undefined;
  }

  book(body: Uint8Array): void {
    const page = readBook(body, 'Quests');
    const quests = this.#asked > 0 && QUESTS.test(page.text);
    if (quests) this.#asked -= 1;
    if (!quests || this.#wanted) this.page.value = quests ? page : readBook(body);
  }

  /** Asks for the quests, which come as a book. */
  quests(): void {
    if (this.#session.phase !== 'playing') return;
    this.#asked += 1;
    this.#wanted = true;
    this.#session.command(new PacketWriter(Send.QUESTLIST));
  }

  /** Closes whatever there is to read, and what was asked for but has not come. */
  closePage(): void {
    this.page.value = undefined;
    this.#wanted = false;
  }

  async help(topic = 'main'): Promise<void> {
    try {
      const pages = await (this.#help ??= this.#events.help().then(readHelp));
      const page = pages.get(topic.trim().toLowerCase() || 'main');
      if (page) this.page.value = page;
      else this.#events.note(`There is no help about ${literal(topic)}.`);
    } catch {
      this.#help = undefined;
      this.#events.note('The help pages could not be loaded.');
    }
  }

  notify(body: Uint8Array): void {
    const notice = readNotice(body);
    if (notice.text.trim() !== '') this.notice.value = notice;
  }
}
