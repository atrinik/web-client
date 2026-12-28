import { signal } from '@preact/signals';
import type { Share } from './world/magic/skies.ts';
import type { Amount } from './world/magic/stage.ts';

/** How large the world can be drawn. */
export const ZOOMS = [1, 2, 3, 4, 5, 6] as const;

/** What a player chose on this device. Never holds a password. */
export interface Settings {
  /** Screen pixels per art pixel. */
  readonly zoom: (typeof ZOOMS)[number];
  readonly textSize: 'small' | 'medium' | 'large';
  readonly drawing: 'auto' | 'webgpu' | 'webgl2';
  /** Whether walls, roofs and other shapes are drawn without steps at their edges, where the browser can. */
  readonly smooth: boolean;
  /** Moving effects for spells, hits and conditions: all, fewer sparks, or without motion. */
  readonly effects: Amount;
  /** Rain, snow, fog and flashes, where the server tells the weather: as the effects, all, less and without flashes, or none. */
  readonly weather: 'auto' | Share;
  /** Log in again by itself when the connection is lost. */
  readonly reconnect: boolean;
  /** Whether to play the music of places, and how loud, 0 to 100. */
  readonly music: boolean;
  readonly volume: number;
  /** The same for the sounds of the weather. */
  readonly sounds: boolean;
  readonly loudness: number;
  /** Whether the inventory is sorted by kind, not in the order things came. */
  readonly sorted: boolean;
  /** The account name used last. */
  readonly account: string;
}

/** The size to begin with. The pixels of phones are so small that the world would be tiny. `side` is the shorter one of the screen. */
export function firstZoom(ratio: number, side: number): Settings['zoom'] {
  return side < 600 && ratio > 1.5 ? (Math.min(5, Math.round(ratio * 1.5)) as Settings['zoom']) : 2;
}

export const DEFAULTS: Settings = {
  zoom: typeof screen === 'undefined' ? 2 : firstZoom(devicePixelRatio, Math.min(screen.width, screen.height)),
  textSize: 'medium', drawing: 'auto', smooth: true, effects: 'all', weather: 'auto', reconnect: true, music: false, volume: 50, sounds: true, loudness: 50, sorted: false, account: '',
};
const KEY = 'atrinik.settings.v1';

/** Reads stored settings; whatever is missing or invalid is the default. */
export function parseSettings(stored: string | null): Settings {
  let data: Partial<Record<keyof Settings, unknown>> = {};
  try {
    const parsed: unknown = JSON.parse(stored ?? '{}');
    if (typeof parsed === 'object' && parsed !== null) data = parsed;
  } catch { /* Damaged settings are as good as none. */ }
  const one = <T>(value: unknown, allowed: readonly T[], otherwise: T): T => (allowed.includes(value as T) ? value as T : otherwise);
  const percent = (value: unknown, otherwise: number) => (typeof value === 'number' && value >= 0 && value <= 100 ? value : otherwise);
  return {
    zoom: one(data.zoom, ZOOMS, DEFAULTS.zoom),
    textSize: one(data.textSize, ['small', 'medium', 'large'], DEFAULTS.textSize),
    drawing: one(data.drawing, ['auto', 'webgpu', 'webgl2'], DEFAULTS.drawing),
    smooth: one(data.smooth, [true, false], DEFAULTS.smooth),
    // There was an "off" once. Whoever chose it wants no motion.
    effects: data.effects === 'off' ? 'still' : one(data.effects, ['all', 'few', 'still'], DEFAULTS.effects),
    weather: one(data.weather, ['auto', 'all', 'calm', 'off'], DEFAULTS.weather),
    reconnect: one(data.reconnect, [true, false], DEFAULTS.reconnect),
    music: one(data.music, [true, false], DEFAULTS.music),
    volume: percent(data.volume, DEFAULTS.volume),
    sounds: one(data.sounds, [true, false], DEFAULTS.sounds),
    loudness: percent(data.loudness, DEFAULTS.loudness),
    sorted: one(data.sorted, [true, false], DEFAULTS.sorted),
    account: typeof data.account === 'string' ? data.account.slice(0, 64) : '',
  };
}

function load(): Settings {
  // Storage is refused in some private windows, and absent outside a browser.
  try { return parseSettings(localStorage.getItem(KEY)); } catch { return DEFAULTS; }
}

export const settings = signal(load());

export function change(values: Partial<Settings>): void {
  settings.value = { ...settings.value, ...values };
  try { localStorage.setItem(KEY, JSON.stringify(settings.value)); } catch { /* They last until the page closes. */ }
}
