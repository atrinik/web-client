import { signal } from '@preact/signals';

/** A track that this site has. */
export interface Track {
  readonly file: string;
  /** Its title, where the name of the file is not all there is. */
  readonly title?: string;
  /** Who made it, where it is from and its licence. */
  readonly by: string;
}
/** One track, ready to be heard again and again. */
export interface Sound {
  volume: number;
  /** Goes on where it was. Rejects when the browser does not allow or know it. */
  play(): Promise<void>;
  pause(): void;
  close(): void;
}
/** What the music needs from the browser, so that tests can supply it. */
export interface Speakers {
  index(): Promise<Readonly<Record<string, Track>>>;
  open(track: Track, signal: AbortSignal): Promise<Sound>;
  /** Runs something at the next touch or key, which browsers want before they let a page be heard. */
  touched(run: () => void): void;
}

/** So long the player stays in a place before its music takes over: borders are crossed back and forth. */
const SETTLE_MS = 1500;
/** A track that could not be loaded is tried again after so long. */
const AGAIN_MS = 15_000;
const FADE_MS = 1000;
const STEP_MS = 50;
/** Tracks that go on where they were when the player comes back. */
const KEPT = 3;

/** The title of a track, from the name of its file. */
export const titleOf = (name: string): string => {
  const words = name.replace(/\.\w+$/, '').replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Plays the music of the place that the player is in, as far as this site has it. */
export class Music {
  /** What is heard. */
  readonly playing = signal<{ readonly title: string; readonly by: string } | undefined>(undefined);
  /** Why nothing is heard, if there is something to say. */
  readonly problem = signal('');
  readonly #speakers: Speakers;
  #index: Promise<Readonly<Record<string, Track>>> | undefined;
  readonly #kept = new Map<string, Sound>();
  #wanted: string | undefined;
  /** Ends when another track or silence takes over, and with it what was asked for earlier. */
  #turn = new AbortController();
  /** The track on its way. */
  #loading: string | undefined;
  #volume = 0.5;
  #heard: Sound | undefined;
  #settling: ReturnType<typeof setTimeout> | undefined;
  readonly #fading = new Map<Sound, ReturnType<typeof setInterval>>();

  constructor(speakers: Speakers) { this.#speakers = speakers; }

  set volume(volume: number) {
    this.#volume = volume;
    if (this.#heard) this.#heard.volume = volume;
  }

  /** The track that belongs to the place, or nothing for silence at once. */
  want(name: string | undefined): void {
    if (name === this.#wanted) return;
    const [before, now] = [this.#wanted, name || undefined];
    this.#wanted = now;
    clearTimeout(this.#settling);
    if (now === undefined) {
      this.#turn.abort();
      this.#loading = undefined;
      this.problem.value = '';
      this.#hush();
      for (const sound of [...this.#fading.keys()]) this.#still(sound).pause();
      return;
    }
    if (before === undefined) void this.#change(now);
    else this.#later(now, SETTLE_MS);
  }

  /** There is one plan at a time. */
  #later(name: string, ms: number): void {
    clearTimeout(this.#settling);
    this.#settling = setTimeout(() => void this.#change(name), ms);
  }

  async #change(name: string): Promise<void> {
    if (this.#heard && this.#heard === this.#kept.get(name)) return;
    if (this.#loading === name || this.#wanted !== name) return;
    this.#turn.abort();
    this.#turn = new AbortController();
    const { signal: turn } = this.#turn;
    this.#loading = name;
    this.#hush();
    this.problem.value = 'The music is loading.';
    try {
      const index = await (this.#index ??= this.#speakers.index());
      const track = Object.hasOwn(index, name) ? index[name] : undefined;
      if (turn.aborted) return;
      if (!track) return void (this.problem.value = '');
      const sound = this.#kept.get(name) ?? await this.#speakers.open(track, turn);
      if (turn.aborted) {
        if (this.#kept.get(name) !== sound) sound.close();
        return;
      }
      // The last one heard goes last, and the first one is forgotten.
      this.#kept.delete(name);
      this.#kept.set(name, sound);
      for (const [old, its] of this.#kept) {
        if (this.#kept.size <= KEPT) break;
        this.#kept.delete(old);
        this.#still(its).close();
      }
      await this.#hear(name, track, sound);
    } catch {
      this.#index = undefined;
      if (turn.aborted || this.#wanted !== name) return; // Another place's turn comes by itself.
      this.problem.value = 'The music could not be loaded.';
      this.#later(name, AGAIN_MS);
    } finally {
      if (!turn.aborted) this.#loading = undefined;
    }
  }

  async #hear(name: string, track: Track, sound: Sound): Promise<void> {
    this.#still(sound);
    sound.volume = this.#volume;
    this.#heard = sound;
    this.playing.value = { title: track.title ?? titleOf(name), by: track.by };
    this.problem.value = '';
    try {
      await sound.play();
    } catch (error) {
      if (this.#heard !== sound) return; // It was stopped before it began.
      this.#heard = this.playing.value = undefined;
      if ((error as Error).name === 'NotAllowedError') {
        this.problem.value = 'The music begins when you next press or tap something.';
        const { signal: turn } = this.#turn;
        this.#speakers.touched(() => { if (!turn.aborted) void this.#hear(name, track, sound); });
      } else this.problem.value = 'This browser cannot play the music.';
    }
  }

  /** Lets what is heard fade away. */
  #hush(): void {
    const sound = this.#heard;
    this.#heard = this.playing.value = undefined;
    if (!sound) return;
    // Counted, because on iPhones the volume stays what it is.
    let left = FADE_MS / STEP_MS;
    this.#fading.set(sound, setInterval(() => {
      if (--left > 0) sound.volume = (this.#volume * left * STEP_MS) / FADE_MS;
      else this.#still(sound).pause();
    }, STEP_MS));
  }

  /** Ends its fading. */
  #still(sound: Sound): Sound {
    clearInterval(this.#fading.get(sound));
    this.#fading.delete(sound);
    return sound;
  }
}

/** Whether pages may set how loud they are; on iPhones only the phone's own buttons do. */
let settable: boolean | undefined;
export const adjustable = (): boolean => (settable ??= Object.assign(new Audio(), { volume: 0.5 }).volume === 0.5);

/** Runs something at the next touch or key. */
export function touched(run: () => void): void {
  const over = new AbortController();
  // What every browser takes for one: Safari on phones is not known to take a pointer's end.
  for (const type of ['touchend', 'click', 'keydown']) addEventListener(type, () => { over.abort(); run(); }, { signal: over.signal, capture: true });
}

const FILES = '/music/';
export const music = new Music({
  async index() {
    const response = await fetch(`${FILES}index.json`);
    // Builds without music, as for development, answer with something else.
    if (!response.ok || !response.headers.get('Content-Type')?.includes('json')) return {};
    return await response.json() as Record<string, Track>;
  },
  // As a whole: the site sends no parts of files, and Safari asks an address for parts only.
  async open({ file }, signal) {
    const response = await fetch(FILES + file, { signal });
    if (!response.ok) throw new Error(`no track ${file}`);
    const url = URL.createObjectURL(new Blob([await response.arrayBuffer()], { type: 'audio/ogg' }));
    const audio = new Audio(url);
    audio.loop = true;
    return {
      get volume() { return audio.volume; },
      set volume(volume) { audio.volume = Math.max(0, Math.min(1, volume)); },
      play: () => audio.play(),
      pause: () => audio.pause(),
      close: () => { audio.pause(); audio.removeAttribute('src'); URL.revokeObjectURL(url); },
    };
  },
  touched,
});
