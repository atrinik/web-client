import { signal } from '@preact/signals';

/** Where the page is laid out for a phone, upright or on its side. The style sheet says the same. */
const PHONE = '(max-width: 700px), (max-width: 1000px) and (max-height: 560px)';
const matching = matchMedia(PHONE);
export const phone = signal(matching.matches);
matching.addEventListener('change', () => (phone.value = matching.matches));
/** Whether fingers are the way to point here. */
export const byTouch = (): boolean => matchMedia('(pointer: coarse)').matches;
