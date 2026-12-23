import { signal } from '@preact/signals';

/** What a player chose on this device. Never holds a password. */
export interface Settings {
  /** Screen pixels per art pixel. */
  readonly zoom: 1 | 2 | 3 | 4;
  readonly textSize: 'small' | 'medium' | 'large';
  readonly drawing: 'auto' | 'webgpu' | 'webgl2';
  /** Log in again by itself when the connection is lost. */
  readonly reconnect: boolean;
  /** Whether to play the music of places, and how loud, 0 to 100. */
  readonly music: boolean;
  readonly volume: number;
  /** The account name used last. */
  readonly account: string;
}

export const DEFAULTS: Settings = { zoom: 2, textSize: 'medium', drawing: 'auto', reconnect: true, music: false, volume: 50, account: '' };
const KEY = 'atrinik.settings.v1';

/** Reads stored settings; whatever is missing or invalid is the default. */
export function parseSettings(stored: string | null): Settings {
  let data: Partial<Record<keyof Settings, unknown>> = {};
  try {
    const parsed: unknown = JSON.parse(stored ?? '{}');
    if (typeof parsed === 'object' && parsed !== null) data = parsed;
  } catch { /* Damaged settings are as good as none. */ }
  const one = <T>(value: unknown, allowed: readonly T[], otherwise: T): T => (allowed.includes(value as T) ? value as T : otherwise);
  return {
    zoom: one(data.zoom, [1, 2, 3, 4], DEFAULTS.zoom),
    textSize: one(data.textSize, ['small', 'medium', 'large'], DEFAULTS.textSize),
    drawing: one(data.drawing, ['auto', 'webgpu', 'webgl2'], DEFAULTS.drawing),
    reconnect: one(data.reconnect, [true, false], DEFAULTS.reconnect),
    music: one(data.music, [true, false], DEFAULTS.music),
    volume: typeof data.volume === 'number' && data.volume >= 0 && data.volume <= 100 ? data.volume : DEFAULTS.volume,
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
