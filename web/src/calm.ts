import { computed, signal } from '@preact/signals';
import { settings } from './settings.ts';
import { slow } from './slow.ts';
import type { Share } from './world/magic/skies.ts';
import { FEW, type Amount } from './world/magic/stage.ts';

const asked = matchMedia('(prefers-reduced-motion: reduce)');
/** Whether the system asks for less motion. */
export const calm = signal(asked.matches);
asked.addEventListener('change', () => (calm.value = asked.matches));

/** How much of the effects shows: as the player wants, but without motion where the system asks for that, and fewer where drawing is too slow. */
export const effects = computed((): Amount => {
  const wanted = settings.value.effects;
  if (calm.value && wanted !== 'off') return 'still';
  return wanted === 'all' && slow.given.value.has('effects') ? 'few' : wanted;
});

/** What the effects say about the weather while nobody has chosen it by itself. */
const LIKE: Readonly<Record<Amount, Share>> = { all: 'all', few: 'calm', still: 'off', off: 'off' };
/**
 * How much of the weather shows. Where effects have no motion there is none: drops that hang in the air would look odd.
 * `thinned` is the part of their particles that all effects have, the weather too.
 */
export const weather = computed((): { readonly share: Share; readonly thinned: number } => {
  const wanted = settings.value.weather;
  const amount = effects.value;
  if (calm.value || amount === 'still') return { share: 'off', thinned: 1 };
  return { share: wanted === 'auto' ? LIKE[amount] : wanted, thinned: amount === 'few' ? FEW : 1 };
});
