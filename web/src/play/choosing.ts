import { batch, computed, signal, type ReadonlySignal } from '@preact/signals';
import { bodyFor, chosenLook, coloursOf, deciding, FREE_COLOUR, hairOf, isColour, layersOf, optionOf, shapesOf, sourceOf, valueOf, withValues, type Choices, type Chosen, type Option } from '../assets/choices.ts';
import { lookOf, picturesOf, placesOf, type FigureFiles, type Look } from '../assets/figures.ts';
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
  /** The player has chosen it, now or before, or there is nothing that the name could say. */
  readonly isChosen: boolean;
  /** The option with the only piece that has this colour, if that piece has several of its own, as a tail does. */
  readonly piece?: number | undefined;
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

/** What it is called to have none of something. */
const NONE: Readonly<Record<string, string>> = { hair_style: 'Bald', beard: 'Clean-shaven' };

/** Whether the page has pictures of a shape for a body, near and far. */
const hasShape = ({ bodies }: FigureFiles, body: Look['body'], shape: string): boolean => {
  const file = bodies.use(body);
  return file !== undefined && Object.values(file).every((size) => placesOf(size).has(shape));
};

/** For each body, what shapes are called that have the same pictures: a man's own hair is that of a style. */
const TWINS = new WeakMap<Choices, Map<Look['body'], ReadonlyMap<string, string>>>();
/** What the layer with shadows is called. Unlike the others it shows in the colour of the hair, too. */
const SHADE = '_shade';
/** A look with the names of the styles, so that two that look the same are the same. */
function named({ bodies, choices }: FigureFiles, look: Look | undefined): Look | undefined {
  const file = look && bodies.use(look.body);
  if (!file || !choices) return look;
  let known = TWINS.get(choices);
  if (!known) TWINS.set(choices, (known = new Map()));
  let names = known.get(look.body);
  if (!names) {
    const [first, all] = [new Map<string, string>(), new Map<string, string>()];
    for (const shape of shapesOf(choices)) {
      const pictures = JSON.stringify(Object.values(file).map((size) => picturesOf(size, shape)));
      if (!first.has(pictures)) first.set(pictures, shape);
      all.set(shape, first.get(pictures)!);
    }
    known.set(look.body, (names = all));
  }
  const parts = look.parts ?? [];
  // Nobody can see streaks in the colour of the hair, unless they hide another layer.
  const unseen = new Set([...choices.options.values()].flatMap(({ layers }) => parts.flatMap(({ shape, dyes }) => {
    const over = layers.flatMap(({ ending }) => parts.filter((part) => part.shape === shape + ending).map((part) => ({ part, shows: ending === SHADE || part.dyes?.[0] !== dyes?.[0] })));
    const first = over.findIndex(({ shows }) => shows);
    return (first < 0 ? over : over.slice(0, first)).map(({ part }) => part);
  })));
  return { ...look, parts: parts.filter((part) => !unseen.has(part)).map((part) => ({ ...part, shape: names.get(part.shape) ?? part.shape })) };
}

/** What has layers with the colour of this option: hair for streaks. */
const stylesWith = ({ options }: Choices, number: number): readonly Option[] => [...options.values()].filter(({ layers }) => layers.some(({ colouredBy }) => colouredBy === number));

/** The option with the only piece that has a colour, if all the colours of that piece are its own and there are several. */
function pieceWith({ options }: Choices, number: number): number | undefined {
  const usersOf = (colour: number) => [...options.values()].filter(({ colouredBy, alsoColouredBy, layers }) => [colouredBy, ...alsoColouredBy, ...layers.map((layer) => layer.colouredBy)].includes(colour));
  const [piece] = usersOf(number);
  if (!piece || piece.colouredBy === undefined || piece.alsoColouredBy.length === 0) return undefined;
  return [piece.colouredBy, ...piece.alsoColouredBy].every((colour) => usersOf(colour).length === 1) ? piece.number : undefined;
}

/** How bright a colour is to the eye, 0 to 255. */
const brightness = (colour: number): number => 0.299 * (colour >> 16) + 0.587 * ((colour >> 8) & 0xff) + 0.114 * (colour & 0xff);

/** The colours to choose from, whether one can do without or not. */
const palette = ({ kind, values }: Choice): string => (kind === 'colour' ? values.filter(({ number }) => number > 0).map(({ color }) => color).sort().join() : '');
/** Puts together what has the same colours, where the first of it is. The several colours of one piece stay together beside it. */
export function grouped(choices: readonly Choice[]): readonly (readonly Choice[])[] {
  const groups = new Map<string, Choice[]>();
  for (const choice of choices) {
    const key = `${palette(choice) || choice.option} ${choice.piece ?? ''}`;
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
  /** Which pieces of which body a figure has shown, or had to leave out since they could not be loaded. */
  readonly #shown = signal<ReadonlyMap<string, boolean>>(new Map());
  readonly #before = computed(() => this.#named(this.#sitter().gear?.chosen?.pairs ?? []));
  /** Everything as it would be, with what was chosen before. */
  readonly #all = computed(() => withValues(this.#sitter().gear?.chosen?.pairs ?? [], this.#mine.value));
  readonly #after = computed(() => this.#named(this.#all.value));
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

  pick(option: number, value: number): void {
    const picked = new Map(this.#picked.value).set(option, value);
    // Streaks lie over a style. Whoever has hair like one by themselves gets that one with them, which looks the same.
    const choices = this.#files()?.choices;
    for (const { number } of (value > 0 && choices && stylesWith(choices, option)) || []) {
      const style = this.#styled(this.#all.value).get(number);
      if (style !== undefined && style !== valueOf({ pairs: this.#all.value }, number)) picked.set(number, style);
    }
    this.#picked.value = picked;
  }
  /** Takes back all that was picked here. */
  reset(): void { batch(() => { this.#picked.value = NOTHING; }); }

  /** What to tell the server: only what is different from before. */
  get pairs(): readonly number[] {
    const before = this.#sitter().gear?.chosen ?? { pairs: [] };
    return withValues([], new Map([...this.#mine.value].filter(([option, value]) => valueOf(before, option) !== value)));
  }
  /** Hears what a figure of `then` shows by now, so that nobody pays for hair that cannot be drawn. */
  readonly seen = (model: Model, { body, parts = [] }: Look): void => {
    const known = new Map(this.#shown.peek());
    for (const { shape } of this.#shapes(body, model.gear.chosen?.pairs ?? [])) {
      const isThere = parts.some((part) => part.shape === shape);
      const [key, hasHat] = [`${body} ${shape}`, model.gear.parts.some(({ slot }) => slot === 'head')];
      // Under a hat only a part of the hair shows, or none. But then its picture is there after all.
      if (!isThere || !hasHat) known.set(key, isThere);
      else if (known.get(key) === false) known.delete(key);
    }
    const before = this.#shown.peek();
    if (known.size !== before.size || [...known].some(([key, isThere]) => before.get(key) !== isThere)) this.#shown.value = known;
  };
  /** What is offered and cannot be on this hair: it has no place for it, or it is of no style yet. */
  get lacking(): { /** The option with the styles. */ readonly style: number; readonly why: 'no style' | 'not here'; readonly what: readonly string[] } | undefined {
    const [files, offer, look] = [this.#files(), this.#offer(), this.#after.value];
    if (!files?.choices || !offer || !look || this.choices.length === 0) return undefined;
    const { choices } = files;
    const pairs = this.#styled(this.#all.value);
    for (const { option: style } of offer.options) {
      const what = offer.options.flatMap(({ option: number }) => {
        const option = choices.options.get(number);
        const isOver = option && stylesWith(choices, number).some((each) => each.number === style);
        return isOver && this.#has(choices, option, look, this.#all.value) === 'nowhere' ? [signed(option.name).toLowerCase()] : [];
      });
      const value = pairs.get(style);
      // Nobody misses streaks on a bald head.
      if (what.length > 0 && value !== 0) return { style, why: value === undefined ? 'no style' : 'not here', what };
    }
    return undefined;
  }
  /** Why the player cannot have what they have picked, or not yet; nothing if they can. */
  get hindrance(): { readonly why: 'coming' | 'lost' | 'hidden'; readonly what: string } | undefined {
    const [{ pairs }, look] = [this, this.#after.value];
    const choices = this.#files()?.choices;
    const isBody = choices !== undefined && valueOf({ pairs }, optionOf(choices, 'body')?.number ?? 0) !== undefined;
    for (const { by, shape, name } of look ? this.#shapes(look.body, this.#all.value) : []) {
      if (!isBody && by.every((option) => valueOf({ pairs }, option) === undefined)) continue;
      const isThere = this.#shown.value.get(`${look!.body} ${shape}`);
      if (!isThere) return { why: isThere === false ? 'lost' : this.hat.value ? 'hidden' : 'coming', what: name };
    }
    return undefined;
  }
  /** Whether the figure would look different, clothes and hats aside. Nobody is to pay for what cannot be seen. */
  get isDifferent(): boolean { return this.pairs.length > 0 && JSON.stringify(this.#before.value) !== JSON.stringify(this.#after.value); }

  /** The pieces that were chosen, such as hair and the streaks in it, and by which options. */
  #shapes(body: Look['body'], pairs: readonly number[]): readonly { readonly by: readonly number[]; readonly shape: string; readonly name: string }[] {
    const files = this.#files();
    return [...files?.choices?.options.values() ?? []].flatMap((option) => {
      const value = option.values.get(valueOf({ pairs }, option.number) ?? 0);
      if (value?.shape === undefined) return [];
      const over = layersOf(files!.choices!, option, { pairs }, (shape) => hasShape(files!, body, shape)).filter(({ option: its }) => isColour(its, valueOf({ pairs }, its.number)));
      return [{ by: [option.number], shape: value.shape, name: signed(value.name) }, ...over.map((layer) => ({ by: [option.number, layer.option.number], shape: layer.shape, name: signed(layer.option.name) }))];
    });
  }

  /** The values of all that has layers: what was chosen, or else the style on offer that the figure's own hair is like. */
  #styled(pairs: readonly number[]): ReadonlyMap<number, number> {
    const [choices, look] = [this.#files()?.choices, this.#named(pairs)];
    return new Map([...choices?.options.values() ?? []].filter(({ layers }) => layers.length > 0).flatMap(({ number, values }): [number, number][] => {
      const chosen = valueOf({ pairs }, number);
      const offered = this.#offer()?.options.find(({ option }) => option === number)?.values ?? [];
      // One of a newer list counts as not chosen, since the figure shows its own hair.
      const value = chosen === 0 || (chosen !== undefined && values.has(chosen)) ? chosen : [...values.values()].find((each) => offered.includes(each.number) && look?.parts?.some((part) => part.shape === each.shape))?.number;
      return value === undefined ? [] : [[number, value]];
    }));
  }

  #chosen(pairs: readonly number[]): Chosen { return { people: this.#offer()?.people ?? this.#sitter().gear?.chosen?.people ?? 0, pairs }; }

  #look(pairs: readonly number[]): Look | undefined {
    const [files, { name, animation }, chosen] = [this.#files(), this.#sitter(), this.#chosen(pairs)];
    const body = files?.choices && bodyFor(files.choices, animation, chosen)?.body;
    return body === undefined ? undefined : chosenLook(files!.choices!, lookOf(files!.outfits, body, name, files!.choices), chosen, (shape) => hasShape(files!, body, shape));
  }

  #named(pairs: readonly number[]): Look | undefined {
    const files = this.#files();
    return files && named(files, this.#look(pairs));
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
      const { name, kind, follows, usual } = option;
      const canShow = (value: number): boolean => {
        if (kind === 'body') return people!.bodies.has(value);
        const known = option.values.get(value);
        // A style has to fit whatever body is chosen next.
        return kind === 'colour' ? known !== undefined || (value === 0 && (follows !== undefined || stylesWith(choices, number).length > 0)) : value === 0 || (known !== undefined && bodies.every((body) => hasShape(files, body, known.shape!)));
      };
      const now = this.#has(choices, option, look, chosen);
      const followed = follows === undefined ? undefined : choices.options.get(follows);
      const none = followed === undefined ? NONE[name] ?? 'None' : `Like the ${followed.name.replace(/_colou?r$/, '').replaceAll('_', ' ')}`;
      const of = (value: number): Choosable => ({
        number: value, name: value === 0 ? none : signed(option.values.get(value)?.name ?? ''),
        color: css(value === 0 && follows !== undefined ? this.#colour(choices, follows, chosen) : option.values.get(value)?.colour),
      });
      const values = this.#sorted(choices, option, offered.filter(canShow), chosen).map(of);
      // What colours nothing on this figure waits until there is something.
      if (values.length === 0 || now === 'nowhere') return [];
      return [{ option: number, name: signed(name), kind, values, now: now === undefined ? undefined : of(now), isChosen: now === 0 || usual !== undefined || valueOf({ pairs: chosen }, number) !== undefined, piece: kind === 'colour' ? pieceWith(choices, number) : undefined }];
    });
  }

  /** Shadows can have every colour, but those darker than the hair look like some, so they come first. */
  #sorted(choices: Choices, { number }: Option, offered: readonly number[], pairs: readonly number[]): readonly number[] {
    const style = [...choices.options.values()].find(({ layers }) => layers.some(({ ending, colouredBy }) => ending === SHADE && colouredBy === number));
    const hair = style?.colouredBy === undefined ? undefined : this.#colour(choices, style.colouredBy, pairs);
    if (hair === undefined) return offered;
    const isDarker = (value: number) => brightness(choices.options.get(number)!.values.get(value)?.colour ?? 0xffffff) < brightness(hair);
    return [...offered.filter(isDarker), ...offered.filter((value) => !isDarker(value))];
  }

  /** The colour of an option: the one that was chosen, or else the one that the name gives. */
  #colour(choices: Choices, number: number, pairs: readonly number[]): number | undefined {
    const value = valueOf({ pairs }, number);
    if (value !== undefined && value >= FREE_COLOUR) return value - FREE_COLOUR;
    const source = choices.options.get(number)?.values.get(value ?? 0)?.colour ?? sourceOf(choices, number);
    if (typeof source === 'number') return source;
    const look = this.#look([]);
    const its = look && (source === 'skin' ? look.dyes?.[0] : hairOf(choices, look));
    return typeof its === 'number' ? its : undefined;
  }

  /** The value that the figure shows for an option, if the list has it. */
  #has(choices: Choices, { number, kind, values, follows }: Option, look: Look, pairs: readonly number[]): number | 'nowhere' | undefined {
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
    const styles = stylesWith(choices, number);
    if (styles.length > 0) {
      // What this style lacks, and what goes with no style, waits for another one.
      const files = this.#files()!;
      const isOn = (pairs: readonly number[]) => styles.some((style) => layersOf(choices, style, { pairs }, (shape) => hasShape(files, look.body, shape)).some(({ option }) => option.number === number));
      if (!isOn(withValues(pairs, this.#styled(pairs)))) return 'nowhere';
      // Hair that is only like a style has none yet.
      if (!isOn(pairs)) return 0;
      const value = valueOf({ pairs }, number) ?? 0;
      return values.has(value) ? value : value >= FREE_COLOUR ? undefined : 0;
    }
    /** The colours of all that has this one now, or would have it if it had none of its own. */
    const shown = optionOf(choices, 'body')?.colouredBy === number ? [look.dyes?.[0]] : [...choices.options.values()].filter(({ kind }) => kind === 'shape').flatMap((option) => {
      const part = partOf(option);
      return part ? coloursOf(option, part.shape).flatMap((each, area) => (each === number || deciding(choices.options, each, { pairs })?.number === number ? [part.dyes?.[area]] : [])) : [];
    });
    if (shown.length === 0) return 'nowhere';
    if (follows !== undefined && deciding(choices.options, number, { pairs })?.number !== number) return 0;
    return [...values.values()].find((value) => value.colour === shown[0])?.number;
  }
}
