import type { ComponentChildren } from 'preact';
import { phone } from './phone.ts';

/** Every window with its key. */
export const WINDOWS = [
  ['inventory', 'Inventory', 'i'], ['skills', 'Skills', 'k'], ['character', 'Character', 'v'], ['map', 'Map', 'm'], ['party', 'Party', 'p'],
  ['quests', 'Quests', 'q'], ['help', 'Help', 'h'], ['settings', 'Settings', ''],
] as const;
export type WindowName = (typeof WINDOWS)[number][0];
/** What a phone shows over the world besides: the messages and the rest of the menu. */
export type Shown = WindowName | 'chat' | 'more' | '';

/** What a phone always offers, with the lines of its picture on a square of 24. */
const FIRST = {
  inventory: ['Inventory', 'M8 8V6a4 4 0 0 1 8 0v2M5 8h14l1 12H4zM9 13h6'],
  skills: ['Skills', 'M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z'],
  map: ['Map', 'M9 5L3 7v13l6-2 6 2 6-2V5l-6 2zM9 5v13M15 7v13'],
  chat: ['Chat', 'M4 5h16v11h-9l-5 4v-4H4z'],
  more: ['More', 'M4 7h16M4 12h16M4 17h16'],
} as const;
const isFirst = (name: Shown): boolean => Object.hasOwn(FIRST, name);

/** The buttons for the windows. A phone shows four and the others behind the last one. */
export function Menu({ shown, toggle }: { shown: Shown; toggle: (name: Exclude<Shown, ''>) => void }) {
  if (!phone.value) return (
    <nav class="menu panel" aria-label="Windows">
      {WINDOWS.map(([name, label]) => <button key={name} aria-pressed={shown === name} onClick={() => toggle(name)}>{label}</button>)}
    </nav>
  );
  const others: ComponentChildren = WINDOWS.filter(([name]) => !isFirst(name)).map(([name, label]) => <button key={name} onClick={() => toggle(name)}>{label}</button>);
  return (
    <nav class="menu panel" aria-label="Windows">
      {shown === 'more' && <div class="more" id="more">{others}</div>}
      {(Object.keys(FIRST) as (keyof typeof FIRST)[]).map((name) => {
        const pressed = shown === name || (name === 'more' && shown !== '' && !isFirst(shown));
        return (
          <button key={name} {...(name === 'more' ? { 'aria-expanded': shown === 'more', class: pressed ? 'on' : '' } : { 'aria-pressed': pressed })} onClick={() => toggle(name)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={FIRST[name][1]} /></svg>{FIRST[name][0]}
          </button>
        );
      })}
    </nav>
  );
}
