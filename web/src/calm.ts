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
  if (calm.value) return 'still';
  return wanted === 'all' && slow.given.value.has('effects') ? 'few' : wanted;
});

/**
 * How much of the weather shows: as the effects, until somebody has chosen it by itself. Where effects have no motion there is none: drops that hang in the air would look odd.
 * `thinned` is the part of their particles that all effects have, the weather too.
 */
export const weather = computed((): { readonly share: Share; readonly thinned: number } => {
  const wanted = settings.value.weather;
  const amount = effects.value;
  if (amount === 'still') return { share: 'off', thinned: 1 };
  const isFew = amount === 'few';
  return { share: wanted !== 'auto' ? wanted : isFew ? 'calm' : 'all', thinned: isFew ? FEW : 1 };
});
