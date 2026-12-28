import { batch, signal } from '@preact/signals';
import { SpeechPart_Kind as Kind, UNITS_PER_TILE, Refused_Reason as Reason, type Speech, type SpeechPart } from '@atrinik/play-protocol';
import type { Answer, Dialogue, Part, Talk } from '../play/talk.ts';
import { plain } from '../play/markup.ts';
import { calledOf } from './facts.ts';
import type { Being } from './others.ts';
import type { Goal } from './steering.ts';
import { tileOf, type Spot } from './walk.ts';
import { answerRefusal, talkRefusal } from './words.ts';

/** How close the player goes to talk to somebody, in tiles. The server allows 3, and ends the talk beyond that. */
const CLOSE = 2.5;
/** How far away somebody may be whom the player did not point at. */
const NEAR = 10;
/** Whoever was out of sight may have walked so far meanwhile, in tiles. */
const ASTRAY = 6;
/** A new text takes no answer for so long: a second click was meant for the one before. */
const HASTE_MS = 400;

/** What talks need from around them. */
export interface Hall {
  now(): number;
  /** Each asks the server and returns the number of the request. */
  talk(thing: number): number;
  answer(speech: number, answer: number): number;
  end(): number;
  /** Where the player is. */
  readonly spot: Spot;
  /** Somebody in sight. */
  get(id: number): Being | undefined;
  all(): Iterable<Being>;
  /** Whether nothing between two places stops sight. */
  sees(from: Spot, to: Spot): boolean;
  /** The player's own number. */
  readonly own: number;
  /** The picture of somebody in sight, or of the player. */
  picture(id: number): Pick<Dialogue, 'face' | 'animation' | 'who'>;
  /** The picture of an item. */
  face(item: { readonly image: string; readonly animation: string }): number | undefined;
  /** Walks to somebody, or no more. */
  follow(goal: Goal | undefined): void;
  note(text: string): void;
}

interface Asked { readonly request: number; readonly what: 'talk' | 'answer' | 'end'; readonly name: string; readonly speech?: number; readonly thing?: number }

const NOTES: Readonly<Partial<Record<Kind, string>>> = { [Kind.RECEIVED]: 'You receive', [Kind.HANDED_OVER]: 'You hand over', [Kind.LEARNED]: 'You have learned' };

/** Talking to those in the world who have something to say. `spec/play.md` has the rules under "Talking". */
export class Talks implements Talk {
  readonly dialogue = signal<Dialogue | undefined>(undefined);
  readonly waits = signal(false);
  readonly refused = signal('');
  readonly #hall: Hall;
  /** The text that is open on the server, also after the player has closed its window. */
  #speech: Speech | undefined;
  #since = -Infinity;
  /** One request after the other. */
  #asked: Asked | undefined;
  /** The player has closed the window while a request was on its way. */
  #leaves = false;
  /** Whom the player wants to talk to once the server has answered. */
  #next: number | undefined;

  constructor(hall: Hall) { this.#hall = hall; }

  // What the server says.

  speech(speech: Speech): void {
    this.#speech = speech;
    this.#since = this.#hall.now();
    if (!this.#leaves) this.#show();
  }

  /** The talk is over, for whatever reason. */
  ended(): void {
    this.#speech = undefined;
    this.#show();
  }

  /** The player is on another plane, or anew in the world. That ends every talk; an answer that led there says more later. */
  arrived(): void {
    this.#next = undefined;
    this.ended();
  }

  /** The pictures are there now. */
  redraw(): void { if (this.dialogue.value && this.#speech) this.dialogue.value = this.#read(this.#speech); }

  /** The answer to a request. Returns whether it was one of these. */
  answered(request: number): boolean {
    if (this.#asked?.request !== request) return false;
    // That ends whatever was open on the server, also a text that came meanwhile.
    if (this.#asked.what === 'end') this.ended();
    this.#free();
    return true;
  }

  denied(request: number, reason: Reason): boolean {
    if (this.#asked?.request !== request) return false;
    const { what, name, speech } = this.#asked;
    // The newest text takes no answer, so the talk is over, and the page has not heard of it.
    const isOver = what === 'answer' && reason === Reason.GONE && this.#speech?.number === speech;
    batch(() => {
      if (isOver) this.ended();
      if (what === 'talk') this.#hall.note(talkRefusal(reason, name));
      else if (what === 'answer' && !this.#leaves && !isOver) this.refused.value = answerRefusal(reason);
      this.#free();
    });
    return true;
  }

  /** The server has answered, so there can be another request. */
  #free(): void {
    this.#asked = undefined;
    this.waits.value = false;
    const leaves = this.#leaves;
    this.#leaves = false;
    if (leaves && this.#speech) return this.#end();
    const next = this.#next === undefined ? undefined : this.#hall.get(this.#next);
    this.#next = undefined;
    if (next) this.#start(next);
  }

  #show(): void {
    batch(() => {
      this.refused.value = '';
      this.dialogue.value = this.#speech && this.#read(this.#speech);
    });
  }

  #read({ thing, title, showsPlayer, parts, answers }: Speech): Dialogue {
    return {
      title: title || this.#hall.get(thing)?.name || '', ...this.#hall.picture(showsPlayer ? this.#hall.own : thing),
      parts: parts.map((part, at) => this.#part(part, at > 0)),
      // Without an answer, only the end is left.
      answers: answers.length > 0 ? answers.map(({ number, text }): Answer => ({ text, give: () => this.#answer(number) })) : [{ text: 'End the conversation', give: () => this.#act(() => this.close()) }],
    };
  }

  #part({ kind, text, color, item }: SpeechPart, isNext: boolean): Part {
    const note = NOTES[kind] ?? '';
    const colored = color === '' ? {} : { color };
    // What was learned is only a name.
    if (kind === Kind.LEARNED && !item) return { text: '', shown: { face: undefined, name: plain(text), note } };
    return {
      text: isNext && text !== '' ? `\n${text}` : text, ...colored,
      ...(item && { shown: { face: this.#hall.face(item), name: calledOf(item), note } }),
    };
  }

  // What the player wants.

  /** Does something with the open text, but not by the second click on the one before. */
  #act(what: () => void): void {
    if (!this.waits.value && this.#hall.now() - this.#since >= HASTE_MS) what();
  }

  #answer(number: number): void {
    this.#act(() => {
      const { number: speech } = this.#speech!;
      this.refused.value = '';
      this.#wait({ request: this.#hall.answer(speech, number), what: 'answer', name: '', speech });
    });
  }

  #wait(asked: Asked): void {
    this.#asked = asked;
    this.waits.value = true;
  }

  close(): void {
    this.#next = undefined;
    if (!this.#speech) return;
    this.dialogue.value = undefined;
    if (this.#asked) this.#leaves = true;
    else this.#end();
  }

  /** Whoever is to be talked to next is not wanted any more. */
  forget(): void { this.#next = undefined; }

  #end(): void {
    this.#speech = undefined;
    this.#wait({ request: this.#hall.end(), what: 'end', name: '' });
  }

  /** Talks to somebody who is close enough. */
  #start({ id, name }: Being): void {
    // The second click of two is no other wish, unless the window was closed between them.
    if (this.#asked) this.#next = this.#asked.thing === id && !this.#leaves ? undefined : id;
    else this.#wait({ request: this.#hall.talk(id), what: 'talk', name, thing: id });
  }

  /** Walking to somebody to talk to them. Nothing if they never talk, or are on another level, where no way is looked for. */
  goal(id: number): Goal | undefined {
    const being = this.#hall.get(id);
    if (!being?.canTalk || being.at.level !== this.#hall.spot.level) return undefined;
    let last = being;
    const far = (from: Spot, { at }: Being) => Math.hypot(at.x - from.x, at.y - from.y) / UNITS_PER_TILE;
    const isThey = (one: Being | undefined): one is Being => one !== undefined && one.canTalk && one.name === being.name;
    /** They may be out of sight on the way there, such as behind a wall, and have another number after that. */
    const seen = (): Being | undefined => {
      const same = this.#hall.get(last.id);
      const found = isThey(same) ? same : [...this.#hall.all()].filter((one) => isThey(one) && one.at.level === last.at.level && far(last.at, one) <= ASTRAY).sort((a, b) => far(last.at, a) - far(last.at, b))[0];
      if (found) last = found;
      return found;
    };
    const isNear = (at: Spot) => last.at.level === at.level && far(at, last) <= CLOSE && this.#hall.sees(at, last.at);
    return {
      follows: true,
      get tile() { return tileOf((seen() ?? last).at); },
      get level() { return (seen() ?? last).at.level; },
      // Only where they were last does it show that they are gone.
      isOver: () => !seen() && isNear(this.#hall.spot),
      near: (at) => seen() !== undefined && isNear(at),
      meet: () => this.#start(last),
      fail: () => this.#hall.note(`You cannot get to ${last.name || 'them'} from here.`),
    };
  }

  /** Talks to somebody, or else to whoever is near. */
  greet(wanted?: number): void {
    const { spot } = this.#hall;
    const far = ({ at }: Being) => Math.hypot(at.x - spot.x, at.y - spot.y) / UNITS_PER_TILE;
    const near = [...this.#hall.all()].filter((one) => one.canTalk && one.at.level === spot.level && far(one) <= NEAR).sort((a, b) => far(a) - far(b) || a.id - b.id)[0];
    const goal = (wanted === undefined ? undefined : this.goal(wanted)) ?? (near && this.goal(near.id));
    if (goal) this.#hall.follow(goal);
    else this.#hall.note('There is nobody near to talk to.');
  }
}
