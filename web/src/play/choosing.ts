import { batch, computed, signal, type ReadonlySignal } from '@preact/signals';
import { bodyFor, chosenLook, optionOf, valueOf, withValues, type Choices, type Chosen, type Option } from '../assets/choices.ts';
import { lookOf, type FigureFiles, type Look } from '../assets/figures.ts';
import type { Gear } from '../assets/looks.ts';
import type { Model } from './dyeing.ts';

/** What a server lets characters of one people choose, in the order for the screen. */
export interface Offer { readonly people: number; readonly options: readonly { readonly option: number; readonly values: readonly number[] }[] }

/** Something to choose from, with its name, since not everybody can tell colours apart. */
export interface Choosable { readonly number: number; readonly name: string; /** For a style sheet. */ readonly color?: string | undefined }
/** One thing about the look, such as the skin. */
export interface Choice {
  readonly option: number;
  readonly name: string;
  readonly kind: Option['kind'];
  readonly values: readonly Choosable[];
  /** What the figure shows now, whoever said so. */
  readonly now: Choosable | undefined;
  /** The player has chosen it, now or before. */
  readonly isChosen: boolean;
}

/** Whose look it is. */
export interface Sitter {
  readonly name: string;
  readonly animation: string;
  /** What they wear, and what they have chosen before. */
  readonly gear?: Gear | undefined;
}

/** What somebody without anything on the head tries hair with: a brown hat. */
const HAT: Gear['parts'][number] = { slot: 'head', name: 'hat', colours: [0x016b_452e], magic: 0 };
const NOTHING: ReadonlyMap<number, number> = new Map();
const css = (colour: number | undefined): string | undefined => (colour === undefined ? undefined : `#${colour.toString(16).padStart(6, '0')}`);
const signed = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1).replaceAll('_', ' ');

/** Whether the page has pictures of a shape for a body, near and far. */
const hasShape = ({ bodies }: FigureFiles, body: Look['body'], shape: string): boolean => {
  const file = bodies.use(body);
  return file !== undefined && Object.values(file).every((size) => {
    const { shapes } = size as { readonly shapes?: object };
    return shapes !== undefined && Object.hasOwn(shapes, shape);
  });
};

/** The colours to choose from, whether one can do without or not. */
const palette = ({ kind, values }: Choice): string => (kind === 'colour' ? values.filter(({ number }) => number > 0).map(({ color }) => color).sort().join() : '');
/** Puts together what has the same colours, where the first of it is. */
export function grouped(choices: readonly Choice[]): readonly (readonly Choice[])[] {
  const groups = new Map<string, Choice[]>();
  for (const choice of choices) {
    const key = palette(choice) || `${choice.option}`;
    const group = groups.get(key);
    if (group) group.push(choice);
    else groups.set(key, [choice]);
  }
  return [...groups.values()];
}

/** Choosing how a character looks, for a new one or later. Nothing here asks the server. */
export class Choosing {
  /** Whether something is on the head. */
  readonly hat = signal(false);
  readonly #files: () => FigureFiles | undefined;
  readonly #offer: () => Offer | undefined;
  readonly #sitter: () => Sitter;
  readonly #picked = signal(NOTHING);
  readonly #before = computed(() => this.#look(this.#sitter().gear?.chosen?.pairs ?? []));
  /** Everything as it would be, with what was chosen before. */
  readonly #all = computed(() => withValues(this.#sitter().gear?.chosen?.pairs ?? [], this.#mine.value));
  readonly #after = computed(() => this.#look(this.#all.value));
  /** What the player has picked of what is offered: the rest is of another people. */
  readonly #mine: ReadonlySignal<ReadonlyMap<number, number>> = computed(() => {
    const options = this.#offer()?.options ?? [];
    return new Map([...this.#picked.value].filter(([option, value]) => options.find((each) => each.option === option)?.values.includes(value)));
  });
  readonly #choices = computed<readonly Choice[]>(() => this.#read());
  readonly #now = computed(() => this.#model(this.#sitter().gear?.chosen?.pairs ?? []));
  readonly #then = computed(() => this.#model(this.#all.value));

  constructor(files: () => FigureFiles | undefined, offer: () => Offer | undefined, sitter: () => Sitter) { [this.#files, this.#offer, this.#sitter] = [files, offer, sitter]; }

  /** What there is to choose: what the server offers, as far as the page can draw it. */
  get choices(): readonly Choice[] { return this.#choices.value; }
  /** The files of the bodies are still on their way. */
  get isComing(): boolean {
    const [files, offer] = [this.#files(), this.#offer()];
    return files !== undefined && this.#bodies(files, offer).some((body) => !files.bodies.use(body) && !files.bodies.isMissing(body));
  }
  /** The character as before, and with what is chosen now. Nothing if there is no picture. */
  get now(): Model | undefined { return this.#now.value; }
  get then(): Model | undefined { return this.#then.value; }
  /** Whether the player has picked anything here that is not so already. */
  get hasPicked(): boolean { return this.pairs.length > 0; }

  pick(option: number, value: number): void { this.#picked.value = new Map(this.#picked.value).set(option, value); }
  /** Takes back all that was picked here. */
  reset(): void { batch(() => { this.#picked.value = NOTHING; }); }

  /** What to tell the server: only what is different from before. */
  get pairs(): readonly number[] {
    const before = this.#sitter().gear?.chosen ?? { pairs: [] };
    return withValues([], new Map([...this.#mine.value].filter(([option, value]) => valueOf(before, option) !== value)));
  }
  /** Whether the figure would look different, clothes and hats aside. Nobody is to pay for what cannot be seen. */
  get isDifferent(): boolean { return this.pairs.length > 0 && JSON.stringify(this.#before.value) !== JSON.stringify(this.#after.value); }

  #chosen(pairs: readonly number[]): Chosen { return { people: this.#offer()?.people ?? this.#sitter().gear?.chosen?.people ?? 0, pairs }; }

  #look(pairs: readonly number[]): Look | undefined {
    const [files, { name, animation }, chosen] = [this.#files(), this.#sitter(), this.#chosen(pairs)];
    const body = files?.choices && bodyFor(files.choices, animation, chosen)?.body;
    return body === undefined ? undefined : chosenLook(files!.choices!, lookOf(files!.outfits, body, name), chosen, (shape) => hasShape(files!, body, shape));
  }

  /** All bodies of the people that is offered something. */
  #bodies({ choices }: FigureFiles, offer: Offer | undefined): readonly Look['body'][] { return offer ? [...choices?.peoples.get(offer.people)?.bodies.values() ?? []].map(({ figure }) => figure) : []; }

  #model(pairs: readonly number[]): Model | undefined {
    const [look, { name, gear }] = [this.#look(pairs), this.#sitter()];
    if (!look) return undefined;
    const parts = gear?.parts ?? [];
    const [head, others] = [parts.filter(({ slot }) => slot === 'head'), parts.filter(({ slot }) => slot !== 'head')];
    return { body: look.body, name, gear: { parts: [...(this.hat.value ? head.length > 0 ? head : [HAT] : []), ...others], conditions: [], chosen: this.#chosen(pairs) }, shoots: false };
  }

  #read(): readonly Choice[] {
    const [files, offer, look] = [this.#files(), this.#offer(), this.#after.value];
    if (!files?.choices || !offer || !look) return [];
    const { choices } = files;
    const people = choices.peoples.get(offer.people);
    const bodies = this.#bodies(files, offer);
    // The body is one of the choices, so a page without all of them could not show what is paid for.
    if (bodies.length === 0 || bodies.map((body) => files.bodies.use(body)).includes(undefined)) return [];
    const chosen = this.#all.value;
    return offer.options.flatMap(({ option: number, values: offered }): Choice[] => {
      const option = choices.options.get(number);
      if (!option) return [];
      const { name, kind } = option;
      const canShow = (value: number): boolean => {
        if (kind === 'body') return people!.bodies.has(value);
        const known = option.values.get(value);
        // A style has to fit whatever body is chosen next.
        return kind === 'colour' ? known !== undefined : value === 0 || (known !== undefined && bodies.every((body) => hasShape(files, body, known.shape!)));
      };
      const of = (value: number): Choosable => ({ number: value, name: value === 0 ? 'None' : signed(option.values.get(value)?.name ?? ''), color: css(option.values.get(value)?.colour) });
      const now = this.#shown(choices, option, look, chosen);
      const values = offered.filter(canShow).map(of);
      // What colours nothing on this figure waits until there is something.
      if (values.length === 0 || now === 'nowhere') return [];
      return [{ option: number, name: signed(name), kind, values, now: now === undefined ? undefined : of(now), isChosen: valueOf({ pairs: chosen }, number) !== undefined }];
    });
  }

  /** The value that the figure shows for an option, if the list has it. */
  #shown(choices: Choices, { number, kind, values }: Option, look: Look, pairs: readonly number[]): number | 'nowhere' | undefined {
    if (kind === 'body') return bodyFor(choices, this.#sitter().animation, this.#chosen(pairs))?.number;
    /** What the figure has of the shapes of an option. */
    const partOf = (option: Option) => {
      const shapes = new Set([...option.values.values()].map(({ shape }) => shape));
      for (const { bodies } of choices.peoples.values()) for (const { own } of bodies.values()) shapes.add(own.get(option.number));
      return look.parts?.find(({ shape }) => shapes.has(shape));
    };
    if (kind === 'shape') {
      const shape = partOf(choices.options.get(number)!)?.shape;
      return shape === undefined ? 0 : [...values.values()].find((value) => value.shape === shape)?.number;
    }
    const isSkin = optionOf(choices, 'body')?.colouredBy === number;
    const part = isSkin ? look : [...choices.options.values()].filter((option) => option.kind === 'shape' && option.colouredBy === number).map(partOf).find((each) => each);
    if (!part) return 'nowhere';
    const colour = part.dyes?.[0];
    return [...values.values()].find((value) => value.colour === colour)?.number;
  }
}
