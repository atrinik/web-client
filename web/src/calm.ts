import { computed, signal } from '@preact/signals';
import { settings } from './settings.ts';
import { slow } from './slow.ts';
import type { Amount } from './world/magic/stage.ts';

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
