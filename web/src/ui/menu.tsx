import type { ComponentChildren } from 'preact';
import { has, type Ability, type Play } from '../play/play.ts';
import { phone } from './phone.ts';

/** Every window with its key, and with what a server must be able to do for it. */
const WINDOWS = [
  ['inventory', 'Inventory', 'i', 'inventory'], ['skills', 'Skills', 'k', 'items', 'firing', 'stats'], ['character', 'Character', 'v', 'condition'], ['map', 'Map', 'm'], ['party', 'Party', 'p', 'party'],
  ['quests', 'Quests', 'q', 'reading'], ['journal', 'Journal', 'q', 'journal'], ['help', 'Help', 'h'], ['settings', 'Settings', ''],
] as const satisfies readonly (readonly [name: string, label: string, key: string, ...needs: Ability[]])[];
export type WindowName = (typeof WINDOWS)[number][0];
/** The windows that there are in this game. */
export const windowsOf = (play: Play) => WINDOWS.filter(([, , , ...needs]) => has(play, ...needs));
/** What a phone shows over the world besides: the messages and the rest of the menu. */
export type Shown = WindowName | 'chat' | 'more' | '';

/** What a phone always offers, with the lines of its picture on a square of 24. */
const FIRST = {
  inventory: ['Inventory', 'M8 8V6a4 4 0 0 1 8 0v2M5 8h14l1 12H4zM9 13h6'],
  skills: ['Skills', 'M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z'],
  journal: ['Journal', 'M6 4h11a1 1 0 0 1 1 1v15H7a2 2 0 0 1-2-2V5a1 1 0 0 1 1-1zM5 18a2 2 0 0 1 2-2h11M9 8h5M9 11h5'],
  map: ['Map', 'M9 5L3 7v13l6-2 6 2 6-2V5l-6 2zM9 5v13M15 7v13'],
  chat: ['Chat', 'M4 5h16v11h-9l-5 4v-4H4z'],
  more: ['More', 'M4 7h16M4 12h16M4 17h16'],
} as const;
const isFirst = (name: Shown): boolean => Object.hasOwn(FIRST, name);

/** The buttons for the windows. A phone shows a few and the others behind the last one. */
export function Menu({ play, shown, toggle }: { play: Play; shown: Shown; toggle: (name: Exclude<Shown, ''>) => void }) {
  const windows = windowsOf(play);
  /** Whether a window has something that the player has not seen yet. */
  const news = (name: Shown) => (name === 'journal' && (play.journal?.news.value.size ?? 0) > 0 ? <i class="dot" role="img" aria-label="new" /> : null);
  if (!phone.value) return (
    <nav class="menu panel" aria-label="Windows">
      {windows.map(([name, label]) => <button key={name} aria-pressed={shown === name} onClick={() => toggle(name)}>{label}{news(name)}</button>)}
    </nav>
  );
  const others: ComponentChildren = windows.filter(([name]) => !isFirst(name)).map(([name, label]) => <button key={name} onClick={() => toggle(name)}>{label}</button>);
  return (
    <nav class="menu panel" aria-label="Windows">
      {shown === 'more' && <div class="more" id="more">{others}</div>}
      {(Object.keys(FIRST) as (keyof typeof FIRST)[]).filter((name) => name === 'chat' || name === 'more' || windows.some(([its]) => its === name)).map((name) => {
        const pressed = shown === name || (name === 'more' && shown !== '' && !isFirst(shown));
        return (
          <button key={name} {...(name === 'more' ? { 'aria-expanded': shown === 'more', class: pressed ? 'on' : '' } : { 'aria-pressed': pressed })} onClick={() => toggle(name)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={FIRST[name][1]} /></svg>{FIRST[name][0]}{news(name)}
          </button>
        );
      })}
    </nav>
  );
}
