import { useSignal } from '@preact/signals';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import type { App } from '../app.ts';
import { letter, takesKeys } from '../controls.ts';
import { pressBeside } from '../fingers.ts';
import type { Version } from '../net/version.ts';
import { has, type Having, type Play } from '../play/play.ts';
import { DyeingWindow } from './dyeing.tsx';
import { CharacterWindow, Companions, Me } from './character.tsx';
import { Cooling, EffectsBar } from './effects.tsx';
import { QUICK_ROWS, QUICK_SLOTS } from '../play/quick.ts';
import { InventoryWindow, Nearby, Refused } from './inventory.tsx';
import { JournalWindow } from './journal.tsx';
import { Fresh, Log } from './log.tsx';
import { MapWindow, MiniMap } from './map.tsx';
import { Menu, windowsOf, type Shown } from './menu.tsx';
import { Bar, keyOf } from './parts.tsx';
import { PartyWindow } from './party.tsx';
import { phone } from './phone.ts';
import { CraftsWindow, QuickBar } from './quick.tsx';
import type { RichContext } from './rich.tsx';
import { DialogueWindow, HelpWindow, Notice, PageWindow } from './talk.tsx';
import { SettingsWindow } from './settings.tsx';
import { reload } from './version.tsx';
import { TradeWindow } from './trade.tsx';
import { Failing, Waiting } from './waiting.tsx';

/** How long large words stay. */
const ANNOUNCE_MS = 4000;
/** And how long the dark, as in the style sheet. */
const DARK_MS = 2400;

/** What is said as a trade opens comes so soon after it. */
const TOGETHER_MS = 500;
/** Two presses of a number so soon after another mean the same. */
const TWICE_MS = 400;

/** Holds the canvas, which belongs to the game and not to the page. */
function World({ play }: { play: Play }) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (play.view) place.current!.replaceChildren(play.view.view);
  }, [play]);
  return <div ref={place} />;
}

function Lost({ app, version }: { app: App; version: Version }) {
  const lost = app.lost.value;
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), [lost === undefined]);
  if (!lost) return null;
  return (
    <div class="notice" role="alertdialog" aria-label="Connection lost">
      <strong>Connection lost</strong>
      <p>{lost.reason}</p>
      {lost.retrying && <p class="quiet" role="status">{app.busy.value || 'Trying again soon…'}</p>}
      {version.outdated.value && <p>A new version of the game is ready. <button onClick={reload}>Reload</button></p>}
      <div class="row">
        <button onClick={() => app.leave()}>Log out</button>
        <button ref={button} class="primary" disabled={app.busy.value !== ''} onClick={() => void app.comeBack()}>Reconnect now</button>
      </div>
    </div>
  );
}

function TargetPanel({ play }: { play: Having<'combat'> }) {
  const target = play.combat.target.value;
  if (!target) return null;
  return (
    <section class="centre panel" aria-label="Target">
      <strong style={`color:#${target.color}`}>{target.name}</strong>
      <small>{target.about}</small>
      <Bar label="Target health" value={play.combat.health} maximum={100} fill="health" thin />
    </section>
  );
}

function Announcement({ play }: { play: Play }) {
  const announcement = play.announcement.value;
  useEffect(() => {
    if (!announcement) return;
    const timer = setTimeout(() => (play.announcement.value = undefined), announcement.dark === undefined ? ANNOUNCE_MS : DARK_MS);
    return () => clearTimeout(timer);
  }, [announcement]);
  if (announcement?.dark !== undefined) return <div class="dark" role="status"><strong style={`color:#${announcement.color}`}>{announcement.text}</strong>{announcement.dark}</div>;
  return announcement ? <p class="announcement" role="status" style={`color:#${announcement.color}`}>{announcement.text}</p> : null;
}

function Actions({ play }: { play: Play }) {
  const { combat, shooting, resting } = play;
  const target = combat?.target.value;
  const waits = shooting?.waits ?? false;
  if (!combat && !play.use) return null;
  return (
    <div class="actions panel" role="toolbar" aria-label="Actions">
      {combat && <button aria-pressed={combat.fighting.value} title="Strike enemies beside you (C)" onClick={() => combat.fight(!combat.fighting.value)}>{combat.fighting.value ? 'Fighting' : 'Peaceful'}</button>}
      {combat && <button title="Target the nearest enemy (X)" onClick={() => combat.next(false)}>Next enemy</button>}
      {play.greet && target && target.kind !== 'enemy' && target.canTalk !== false && <button title="Walk there and talk (T)" onClick={() => play.greet?.()}>Talk</button>}
      {combat && target && target.kind !== 'friend' && <button onClick={() => combat.attackTarget()}>Attack</button>}
      {shooting?.isReady && <button class={waits ? 'waiting' : ''} title={waits ? `Shoots as soon as you can${shooting.cancel ? '. Press again to take it back' : ''}` : 'Shoot at the target (R)'} onClick={() => shooting.shoot()}>Shoot<Cooling play={play} /></button>}
      {play.use && <button title="Use what you stand on (F)" onClick={() => play.use?.()}>Use</button>}
      {resting && <button title={resting.sits.value ? 'Walking does the same (Z)' : 'Sit down, so that health and mana come back faster (Z)'} onClick={() => resting.toggle()}>{resting.sits.value ? 'Stand up' : 'Rest'}</button>}
    </div>
  );
}

export function GameView({ app, play, version }: { app: App; play: Play; version: Version }) {
  const open = useSignal<Shown>('');
  const draft = useSignal('');
  const input = useRef<HTMLInputElement>(null);
  const { talk, reading, items, combat, resting, shooting, slots, party, inventory } = play;
  const [page, dialogue, stall] = [reading?.page.value ?? inventory?.page?.value, talk?.dialogue.value, play.trade?.stall.value];
  /** The window for dyeing waits in the same way, and takes the place of a trade. */
  const dyes = play.dyeing?.open.value;
  /** The trade waits behind another window in its place. */
  const isFree = !page && ['', 'map', 'chat', 'more'].includes(open.value);
  const trades = stall !== undefined && dyes === undefined && isFree;
  const putAway = () => {
    reading?.closePage();
    if (inventory?.page) inventory.page.value = undefined;
  };
  /** On a phone, where both take the same place, a window that was opened after the last words lies over them. In Classic it lies behind. */
  const raised = useSignal(false);
  const close = () => (open.value = '');
  const before = useRef({ dialogue, key: stall?.key, since: 0 });
  useEffect(() => {
    const { dialogue: said, key, since } = before.current;
    const opens = stall !== undefined && stall.key !== key;
    before.current = { dialogue, key: stall?.key, since: opens ? performance.now() : since };
    if (opens) {
      play.dyeing?.close();
      putAway();
      close();
      raised.value = true;
    }
    // What is said as a trade opens belongs to it, and lies behind it. It comes with the next message.
    else if (dialogue !== said && (stall === undefined || performance.now() - since > TOGETHER_MS)) raised.value = false;
  }, [dialogue, stall?.key]);
  useEffect(() => {
    if (dyes === undefined) return;
    putAway();
    close();
    raised.value = true;
  }, [dyes]);
  const closeChat = () => { if (open.value === 'chat') close(); };
  /** The line for typing is to have the focus as soon as it shows. */
  const typing = useRef(false);
  /** A book read from the inventory leaves that open. */
  const closePage = () => {
    putAway();
    if (open.value === 'quests' || open.value === 'help') close();
  };
  const toggle = (name: Exclude<Shown, ''>) => {
    putAway();
    open.value = open.value === name ? '' : name;
    raised.value = play.journal !== undefined;
    // The answer is a page to read, which takes the place of the window.
    if (open.value === 'quests') reading?.quests();
  };
  const wasPhone = useRef(phone.value);
  useLayoutEffect(() => {
    const focus = document.activeElement;
    const [turned, inUse] = [phone.value !== wasPhone.current, focus !== null && input.current?.closest('.log')?.contains(focus)];
    wasPhone.current = phone.value;
    // Only a phone has these.
    if (!phone.value) { if (open.value === 'chat' || open.value === 'more') close(); }
    // The keyboard of a tablet can leave so little room that it becomes a phone; the line, in use, stays.
    else if (turned && inUse) open.value = 'chat';
    // The style sheet shows the messages as long as something there has the focus.
    else if (inUse && open.value !== 'chat') (focus as HTMLElement).blur();
  }, [phone.value, open.value]);
  // What the player asked for in the messages, or is told, is not to come up behind them.
  useEffect(() => { if (page) closeChat(); }, [page]);
  useEffect(() => { if (dialogue) closeChat(); }, [dialogue]);
  useLayoutEffect(() => {
    if (typing.current) input.current?.focus();
    typing.current = false;
  });
  // The list went with the game that it came from.
  useEffect(() => { if (open.value === 'quests') close(); }, [play]);
  // A list or a password was asked for by a command.
  useEffect(() => {
    if (!party) return;
    const before = party.called.peek();
    return party.called.subscribe((now) => {
      if (now === before) return;
      reading?.closePage();
      open.value = 'party';
    });
  }, [play]);
  const type = (text: string) => {
    draft.value = text;
    if (!phone.value || open.value === 'chat') return input.current?.focus();
    // It opens before the browser forgets the touch, without which it would show no keyboard.
    putAway();
    typing.current = true;
    open.value = 'chat';
  };
  useEffect(() => {
    let answered = -Infinity;
    const keys = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || takesKeys(event.target)) return;
      const key = letter(event);
      const digit = /^Digit([1-8])$/.exec(event.code)?.[1];
      // Numbers are for the answers of a talk while it has some, and the second of two quick presses is as well, though the first has ended it.
      const number = event.shiftKey ? undefined : /^Digit([1-9])$/.exec(event.code)?.[1];
      const answers = talk?.dialogue.value?.answers.flatMap(({ give }) => give ?? []) ?? [];
      const isAnswer = number !== undefined && (answers.length > 0 || performance.now() - answered < TWICE_MS);
      // Enter presses a button or a link in focus.
      if (play.typing && event.code === 'Enter' && !(event.target as Element).closest?.('a, button, summary')) type(draft.value);
      else if (play.typing && event.key === '/') type('/');
      else if (isAnswer) {
        if (answers.length > 0) answered = performance.now();
        answers[Number(number) - 1]?.();
      }
      else if (combat && key === 'c') combat.fight(!combat.fighting.value);
      else if (combat && key === 'x') combat.next(false);
      else if (combat && key === 'y') combat.next(true);
      else if (resting && key === 'z') resting.toggle();
      else if (shooting && key === 'r') shooting.shoot();
      else if (play.use && key === 'f') play.use();
      else if (play.greet && key === 't') play.greet();
      else if (play.takeAll && key === 'g') play.takeAll();
      else if (slots && digit !== undefined) {
        const number = Number(digit) - 1;
        if (!event.shiftKey) slots.press(slots.row.value * QUICK_SLOTS + number);
        else if (number < QUICK_ROWS) slots.row.value = number;
      }
      else if (event.code === 'Escape') {
        if (shooting?.cancel?.()) { /* That was all. */ }
        else if (talk?.dialogue.value) talk.close();
        else if (reading?.page.value || inventory?.page?.value || open.value === 'quests') closePage();
        else if (open.value) close();
        else if (play.dyeing?.open.value !== undefined) play.dyeing.close();
        else if (play.trade?.stall.value) play.trade.close();
        else if (combat && (combat.target.value || combat.chasing)) combat.clear();
      } else {
        const name = windowsOf(play).find(([, , its]) => its !== '' && its === key)?.[0];
        if (name === undefined) return;
        toggle(name);
      }
      event.preventDefault();
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  }, [play]);

  const library = app.library.value;
  // One object while nothing changes, so that messages are not drawn again.
  const context = useMemo<RichContext>(() => ({
    library,
    object: (id) => items?.get(id)?.face,
    follows: (link) => link.kind === 'player' || link.kind === 'help',
    follow(link) {
      const command = link.kind === 'player' ? play.typing?.to(link.name) : reading?.follow(link);
      if (command !== undefined) type(command);
    },
  }), [play, library]);
  const spoken = useMemo<RichContext>(() => ({ ...context, follows: () => reading !== undefined }), [context]);
  return (
    // Clicking a button leaves the keys with the game.
    <div class="game" onMouseDown={(event) => { if ((event.target as Element).closest('button, summary')) event.preventDefault(); }}
      onPointerDown={(event) => {
        pressBeside(event);
        if (open.value === 'more' && (event.target as Element).closest('.world')) close();
      }}>
      <World play={play} />
      <div class="corner">
        <Me play={play} />
        <Failing app={app} />
        {has(play, 'party') && <Companions play={play} type={type} />}
      </div>
      {has(play, 'combat') && <TargetPanel play={play} />}
      {has(play, 'effects') && <EffectsBar key={keyOf(play)} play={play} library={library} />}
      <p class="tip" id="hover">{play.hover}</p>
      <Announcement play={play} />
      {has(play, 'inventory') && <Refused play={play} />}
      {play.loading.value && <p class="loading" role="status">{play.loading}</p>}
      <Log play={play} context={context} draft={draft} input={input} open={open.value === 'chat'} close={closeChat} />
      <div class="bottom">
        {phone.value && <Fresh play={play} context={context} open={() => toggle('chat')} />}
        <Actions play={play} />
        {has(play, 'slots') && <QuickBar play={play} library={library} />}
      </div>
      {open.value === 'map' && <MapWindow key={keyOf(play)} play={play} library={library} close={close} />}
      {has(play, 'talk') && <DialogueWindow play={play} library={library} context={spoken} />}
      {has(play, 'notice') && <Notice play={play} context={context} />}
      <div class={`windows${open.value === 'inventory' ? ' with-ground' : ''}${raised.value ? ' raised' : ''}`}>
        {open.value === 'inventory' && has(play, 'inventory') && <InventoryWindow key={keyOf(play)} play={play} library={library} close={close} />}
        {open.value === 'skills' && has(play, 'crafts') && <CraftsWindow key={keyOf(play)} play={play} library={library} close={close} />}
        {open.value === 'character' && has(play, 'condition') && <CharacterWindow play={play} close={close} />}
        {open.value === 'party' && has(play, 'party') && <PartyWindow key={keyOf(play)} play={play} type={type} close={close} />}
        {open.value === 'journal' && has(play, 'journal') && <JournalWindow key={keyOf(play)} play={play} library={library} context={context} close={close} />}
        {open.value === 'settings' && <SettingsWindow app={app} close={close} />}
        {page ? <PageWindow key={keyOf(page)} page={page} context={context} close={closePage} />
          : open.value === 'help' && <HelpWindow play={play} more={reading && (() => void reading.help())} close={close} />}
        {trades && has(play, 'trade') && <TradeWindow key={stall.key} play={play} library={library} stall={stall} />}
        {dyes !== undefined && isFree && has(play, 'dyeing') && <DyeingWindow key={dyes} play={play} library={library} />}
        {open.value === '' && !page && !trades && dyes === undefined && <MiniMap play={play} library={library} open={() => toggle('map')} />}
        {has(play, 'inventory') && <Nearby key={keyOf(play)} play={play} library={library} all={open.value === 'inventory'} />}
      </div>
      <Waiting app={app} />
      <Menu play={play} shown={open.value} toggle={toggle} />
      <Lost app={app} version={version} />
    </div>
  );
}
