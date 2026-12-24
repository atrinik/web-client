import { PacketReader, ProtocolError } from '../classic/protocol/packet.ts';
import { tileKey } from '../classic/world/map.ts';

const HOUR = 3600;
const DAY = 24;
/** Marks maps that have no sky. */
export const NO_SKY = 255;
/** How high the sun gets in each month, as a share of midsummer's height. */
const SEASONS = [0.75, 0.78125, 0.84375, 0.9140625, 0.96875, 1, 1, 0.96875, 0.9140625, 0.84375, 0.78125, 0.75] as const;
const MONTH = 672;

/** Where sun and moon stand at the start of an hour. */
interface Phase {
  /** 0 to 23. */
  readonly hour: number;
  /** Hours since the year began. */
  readonly season: number;
  /** Hours since the new moon. */
  readonly moon: number;
}

/** The sky of a region during one hour. */
export interface Profile {
  /** Hours from one new moon to the next. */
  readonly period: number;
  readonly now: Phase;
  readonly next: Phase;
}

/** All skies in view, and the game second in which their hour began. */
export interface Celestial {
  readonly start: number;
  readonly profiles: ReadonlyMap<number, Profile>;
}

/** Reads CELESTIAL (CLIENT_CELESTIAL.md). Its colours are left out: the look has its own, and one set is all there is outside test maps. */
export function readCelestial(body: Uint8Array): Celestial {
  const reader = new PacketReader(body);
  reader.u32(); // the generation, shared with CELESTIAL_STRUCTURE
  const [start, count] = [Number(reader.u64()), reader.u8()];
  const phase = (period: number): Phase => {
    const [hour, season, moon] = [reader.u8(), reader.u16(), reader.u16()];
    if (hour >= DAY || season >= MONTH * SEASONS.length || moon >= period) throw new ProtocolError('invalid sky');
    return { hour, season, moon };
  };
  const profiles = new Map<number, Profile>();
  for (let i = 0; i < count; i += 1) {
    const slot = reader.u8();
    if (slot === NO_SKY || profiles.has(slot)) throw new ProtocolError('invalid sky slot');
    reader.bytes(30); // colours and strengths of day, night, moon and stars
    const period = reader.u16();
    profiles.set(slot, { period, now: phase(period), next: phase(period) });
  }
  reader.end();
  return { start, profiles };
}

/** Where sun and moon stand at one moment. */
export interface SkyTime {
  /** The hour of the sun, 0 to 24; it rises at 6 and sets at 18. */
  readonly hour: number;
  /** How high the sun gets, as a share of midsummer's height. */
  readonly height: number;
  /** The hour of the moon, which rises and sets like the sun. */
  readonly moon: number;
  /** How much of the moon is lit, 0 to 1. */
  readonly lit: number;
}

/** A fixed time with a full moon at night. */
export const fixed = (hour: number): SkyTime => ({ hour, height: 1, moon: (hour + DAY / 2) % DAY, lit: 1 });

/** Goes from the start of an hour to the start of the next, past midnight or the new moon if need be. */
const between = (from: number, to: number, part: number, whole: number): number => (from + ((to - from + whole) % whole) * part) % whole;

/** The sky at a game second. Outside its hour it stands still, until the server sends the next. */
export function skyAt({ period, now, next }: Profile, start: number, seconds: number): SkyTime {
  const part = Math.max(0, Math.min(1, (seconds - start) / HOUR));
  const hour = between(now.hour, next.hour, part, DAY);
  const age = between(now.moon, next.moon, part, period) / period;
  return { hour, height: SEASONS[Math.floor(now.season / MONTH)]!, moon: (hour - age * DAY + DAY) % DAY, lit: 1 - Math.abs(1 - age * 2) };
}

/** The sky above the player, from the packets that tell of it. */
export class Sky {
  /** What belongs to the next map update. */
  #next: Celestial | undefined;
  #above: { readonly profile: Profile; readonly start: number } | undefined;

  receive(body: Uint8Array): void { this.#next = readCelestial(body); }

  /** A map update is complete. `skies` came with it, by the cells of the view, whose middle is the player's. */
  arrive(skies: ReadonlyMap<number, number> | undefined, { width, height }: { readonly width: number; readonly height: number }): void {
    const slot = skies?.get(tileKey(width >> 1, height >> 1));
    const profile = slot === undefined ? undefined : this.#next?.profiles.get(slot);
    // Without one, as on maps that have no sky, time goes on where it was.
    if (profile) this.#above = { profile, start: this.#next!.start };
    this.#next = undefined;
  }

  /** At a game second, or at the start of the hour if the time is not known yet. Noon before anything is known. */
  at(seconds: number | undefined): SkyTime {
    if (!this.#above) return fixed(DAY / 2);
    const { profile, start } = this.#above;
    return skyAt(profile, start, seconds ?? start);
  }
}

/** The game's time, which goes on between the packets that tell it. */
export class Clock {
  #seconds = 0;
  #at = 0;
  /** Real milliseconds that a game minute lasts. */
  #minute = 0;

  /** The server told the time. */
  set(seconds: number, minute: number, now: number): void {
    [this.#seconds, this.#minute, this.#at] = [seconds, minute, now];
  }

  /** Game seconds, or undefined before the server has told them. */
  read(now: number): number | undefined {
    return this.#minute === 0 ? undefined : this.#seconds + (Math.max(0, now - this.#at) / this.#minute) * 60;
  }
}
