import type { Heard, Outside } from './play/outside.ts';
import type { Flash } from './world/source.ts';

/** How loud each part of the weather is, 0 to 1, and which pitches walls let through, in hertz. */
export interface Mix { readonly rain: number; readonly drops: number; readonly wind: number; readonly through: number }
const SILENCE: Mix = { rain: 0, drops: 0, wind: 0, through: 20_000 };
const share = (strength: number, from = 0): number => Math.max(0, Math.min(1, (strength - from) / (100 - from)));

/** What the weather sounds like where the player is. Snow makes no sound, and even takes some from the wind. */
export function mixOf(heard: Heard | undefined): Mix {
  if (!heard) return SILENCE;
  const { air: { rain, snow, wind }, isInside } = heard;
  const walls = isInside ? 0.5 : 1;
  return {
    rain: rain === 0 ? 0 : (0.12 + 0.88 * share(rain) ** 1.5) * walls,
    drops: isInside ? 0 : Math.min(1, rain / 40) * 0.6,
    wind: share(wind, 12) ** 1.6 * (1 - 0.3 * share(snow)) * walls,
    through: isInside ? 650 : 20_000,
  };
}
/** How long thunder takes for each tile, much slower than the real one, or one would never tell near from far. */
const TILE_SECONDS = 0.07;
export const delayOf = (far: number): number => Math.min(5, 0.05 + far * TILE_SECONDS);

/** So long a change takes to be heard, in seconds. */
const EASE = 0.6;
/** After so many steps without anything to hear the sound rests, which spares the battery. */
const STILL = 60;
const STEP_MS = 250;
/** Loops shorter than these seconds are noticed as such. */
const LOOP = 7;

type Context = Pick<AudioContext, 'createBuffer' | 'createBufferSource' | 'createGain' | 'createBiquadFilter' | 'destination' | 'currentTime' | 'sampleRate' | 'state' | 'resume' | 'suspend'>;
interface Sounds { readonly context: Context; readonly all: GainNode; readonly walls: BiquadFilterNode; readonly rain: GainNode; readonly drops: GainNode; readonly wind: GainNode; readonly howl: BiquadFilterNode; readonly rolls: AudioBuffer }

/** A loop of so many samples, each worked out from the one before; its end is blended into its start. */
function loop(context: Context, seconds: number, next: () => number): AudioBuffer {
  const [length, blend] = [Math.floor(seconds * context.sampleRate), Math.floor(0.25 * context.sampleRate)];
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let at = 0; at < length; at += 1) samples[at] = next();
  for (let at = 0; at < blend; at += 1) {
    const part = at / blend;
    samples[at] = samples[at]! * Math.sqrt(part) + next() * Math.sqrt(1 - part);
  }
  return buffer;
}
const white = () => Math.random() * 2 - 1;
/** Noise with more of the deep pitches. */
function brown(): () => number {
  let last = 0;
  return () => (last = (last + 0.02 * white()) / 1.02) * 3.5;
}
/** Single drops that hit something: each a short click that rings out. */
function patter(rate: number): () => number {
  let ring = 0;
  return () => {
    if (Math.random() < 45 / rate) ring = 0.2 + Math.random() * 0.8;
    ring *= 1 - 700 / rate;
    return ring * white();
  };
}

/**
 * The sounds of rain, wind and thunder. They are worked out from noise in the browser, so there is nothing to load and nobody else's work in them,
 * and they get as strong as the weather is.
 */
export class Rumble {
  readonly #open: () => Context;
  readonly #touched: (run: () => void) => void;
  readonly #every: (run: () => void) => () => void;
  #sounds: Sounds | undefined;
  #outside: Outside | undefined;
  #stop: (() => void) | undefined;
  #volume = 0.5;
  /** This browser has no such sounds. */
  #isMute = false;
  #isAsked = false;
  #isWaking = false;
  #isResting = false;
  /** So many times in a row there was nothing to hear. */
  #still = 0;

  constructor(open: () => Context, touched: (run: () => void) => void, every: (run: () => void) => () => void) { [this.#open, this.#touched, this.#every] = [open, touched, every]; }

  set volume(volume: number) {
    this.#volume = volume;
    if (this.#sounds) this.#ease(this.#sounds.all.gain, volume);
  }

  /** What to listen to, or nothing for silence at once. */
  listen(outside: Outside | undefined): void {
    if (outside === this.#outside) return;
    this.#outside = outside;
    this.#stop?.();
    this.#stop = undefined;
    [this.#isWaking, this.#isResting, this.#still] = [false, false, 0];
    if (outside) {
      this.#stop = this.#every(() => this.#hear());
      this.#hear();
    } else void this.#sounds?.context.suspend().catch(() => {});
  }

  #hear(): void {
    const mix = mixOf(this.#outside?.heard());
    // Nothing is made before there is something to hear.
    const isStill = mix.rain === 0 && mix.wind === 0;
    if (!this.#sounds && isStill) return;
    // The last thunder rolls out first.
    this.#still = isStill ? this.#still + 1 : 0;
    if (this.#still > STILL) {
      if (!this.#isResting) void this.#sounds!.context.suspend().catch(() => {});
      this.#isResting = true;
      return;
    }
    this.#isResting = false;
    const sounds = this.#ready();
    if (!sounds) return;
    this.#ease(sounds.rain.gain, mix.rain * 0.5);
    this.#ease(sounds.drops.gain, mix.drops * 0.5);
    this.#ease(sounds.wind.gain, mix.wind);
    this.#ease(sounds.walls.frequency, mix.through);
    // Gusts: two slow waves that never meet again.
    const { currentTime: now } = sounds.context;
    this.#ease(sounds.howl.frequency, 260 + mix.wind * 260 + 110 * Math.sin(now * 0.53) + 70 * Math.sin(now * 0.21 + 1));
  }

  /** The thunder of a flash, later and duller the further away it is. */
  thunder(flash: Flash): void {
    const outside = this.#outside;
    if (!outside) return;
    this.#still = 0;
    const sounds = this.#sounds;
    if (!sounds || !this.#isResting) return this.#roll(flash);
    // Rain far away has thunder too. The sound was on before, so the browser lets it go on.
    this.#isResting = false;
    void sounds.context.resume().then(() => { if (this.#outside === outside) this.#roll(flash); }).catch(() => {});
  }

  #roll({ far, light }: Flash): void {
    const sounds = this.#ready();
    if (!sounds || sounds.context.state !== 'running') return;
    const { context, walls, rolls } = sounds;
    const near = Math.max(0, 1 - far / 45);
    const start = context.currentTime + delayOf(far);
    const [source, tone, gain] = [context.createBufferSource(), context.createBiquadFilter(), context.createGain()];
    source.buffer = rolls;
    source.playbackRate.value = 0.8 + Math.random() * 0.4;
    tone.type = 'lowpass';
    tone.frequency.setValueAtTime(180 + near * 2600, start);
    tone.frequency.exponentialRampToValueAtTime(120, start + 1.4);
    const loud = (0.5 + 0.9 * near) * Math.min(1, 0.4 + light * 0.6);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(loud, start + 0.03 + (1 - near) * 0.5);
    // It rolls on, each time weaker.
    let [at, left] = [start + 0.6, loud];
    for (let roll = 0; roll < 4; roll += 1) {
      left *= 0.62;
      gain.gain.linearRampToValueAtTime(left * 0.35, at);
      gain.gain.linearRampToValueAtTime(left, at + 0.18 + Math.random() * 0.2);
      at += 0.6 + Math.random() * 0.5;
    }
    gain.gain.linearRampToValueAtTime(0, at + 1.2);
    source.connect(tone).connect(gain).connect(walls);
    source.start(start, Math.random() * 2);
    source.stop(at + 1.3);
  }

  #ease(value: AudioParam, to: number): void { value.setTargetAtTime(to, this.#sounds!.context.currentTime, EASE / 3); }

  #ready(): Sounds | undefined {
    if (this.#isMute) return undefined;
    try { this.#sounds ??= this.#make(this.#open()); } catch (error) {
      console.warn('no sounds of the weather:', error);
      this.#isMute = true;
      return undefined;
    }
    const { context } = this.#sounds;
    if (context.state !== 'running') {
      this.#wake(context);
      // Browsers want a touch or a key before a page may be heard.
      if (!this.#isAsked) {
        this.#isAsked = true;
        this.#touched(() => {
          this.#isAsked = false;
          if (this.#outside) void context.resume().catch(() => {});
        });
      }
    }
    return this.#sounds;
  }

  /** Asks once at a time: while a page may not be heard yet, the browser does not answer. */
  #wake(context: Context): void {
    if (this.#isWaking) return;
    this.#isWaking = true;
    void context.resume().catch(() => {}).finally(() => { this.#isWaking = false; });
  }

  #make(context: Context): Sounds {
    const made = (value: number): GainNode => {
      const node = context.createGain();
      node.gain.value = value;
      return node;
    };
    const filter = (type: BiquadFilterType, frequency: number, q = 0.7): BiquadFilterNode => {
      const node = context.createBiquadFilter();
      [node.type, node.frequency.value, node.Q.value] = [type, frequency, q];
      return node;
    };
    const all = made(this.#volume);
    const walls = filter('lowpass', 20_000);
    walls.connect(all).connect(context.destination);
    const play = (buffer: AudioBuffer, ...through: AudioNode[]) => {
      const source = context.createBufferSource();
      [source.buffer, source.loop] = [buffer, true];
      through.reduce<AudioNode>((from, to) => from.connect(to), source).connect(walls);
      source.start();
    };
    const [rain, drops, wind, howl] = [made(0), made(0), made(0), filter('bandpass', 350, 1.1)];
    const rolls = loop(context, LOOP + 2, brown());
    play(loop(context, LOOP, white), filter('highpass', 700), filter('lowpass', 5200), rain);
    play(loop(context, LOOP - 1.7, patter(context.sampleRate)), filter('bandpass', 2600, 0.8), drops);
    play(rolls, howl, made(3), wind);
    return { context, all, walls, rain, drops, wind, howl, rolls };
  }
}

export const rumble = (touched: (run: () => void) => void): Rumble => new Rumble(
  () => new AudioContext({ latencyHint: 'playback' }), touched,
  (run) => {
    const timer = setInterval(run, STEP_MS);
    return () => clearInterval(timer);
  },
);
