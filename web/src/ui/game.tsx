import { useSignal } from '@preact/signals';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import type { App } from '../app.ts';
import { letter, takesKeys } from '../controls.ts';
import { pressBeside } from '../fingers.ts';
import { tellTo } from '../classic/play/chat.ts';
import type { Version } from '../net/version.ts';
import type { Play } from '../classic/play/play.ts';
import { Stat } from '../play/stats.ts';
import { CharacterWindow, Companions, Me } from './character.tsx';
import { Cooling, EffectsBar } from './effects.tsx';
import { QUICK_ROWS, QUICK_SLOTS } from '../play/items.ts';
import { InventoryWindow, Nearby, QuickSlots, SkillsWindow } from './items.tsx';
import { Fresh, Log } from './log.tsx';
import { MapWindow, MiniMap } from './map.tsx';
import { Menu, WINDOWS, type Shown } from './menu.tsx';
import { Bar, keyOf } from './parts.tsx';
import { PartyWindow } from './party.tsx';
import { phone } from './phone.ts';
import type { RichContext } from './rich.tsx';
import { DialogueWindow, HelpWindow, Notice, PageWindow } from './talk.tsx';
import { SettingsWindow } from './settings.tsx';
import { reload } from './version.tsx';

/** How long large words stay. */
const ANNOUNCE_MS = 4000;

/** Holds the canvas, which belongs to the game and not to the page. */
function World({ play }: { play: Play }) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (play.world) place.current!.replaceChildren(play.world.view);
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

const KINDS = { enemy: 'enemy', neutral: 'neutral', friend: 'friendly' } as const;

function TargetPanel({ play }: { play: Play }) {
  const target = play.combat.target.value;
  if (!target) return null;
  return (
    <section class="centre panel" aria-label="Target">
      <strong style={`color:#${target.color}`}>{target.name}</strong>
      <small>Level {target.level} · {KINDS[target.kind]}</small>
      <Bar label="Target health" value={play.stats.value.get(Stat.TARGET_HEALTH) ?? 100} maximum={100} fill="health" thin />
    </section>
  );
}

function Announcement({ play }: { play: Play }) {
  const announcement = play.announcement.value;
  useEffect(() => {
    if (!announcement) return;
    const timer = setTimeout(() => (play.announcement.value = undefined), ANNOUNCE_MS);
    return () => clearTimeout(timer);
  }, [announcement]);
  return announcement ? <p class="announcement" role="status" style={`color:#${announcement.color}`}>{announcement.text}</p> : null;
}

function Actions({ play }: { play: Play }) {
  const { combat } = play;
  const [fighting, target, stats] = [combat.fighting.value, combat.target.value, play.stats.value];
  const waits = play.firing.waiting.value !== undefined && play.firing.waiting.value === play.ranged;
  const ranged = (stats.get(Stat.RANGED_WEAPON) ?? 0) !== 0 || (stats.get(Stat.AMMUNITION) ?? 0) !== 0;
  return (
    <div class="actions panel" role="toolbar" aria-label="Actions">
      <button aria-pressed={fighting} title="Strike enemies beside you (C)" onClick={() => combat.fight(!fighting)}>{fighting ? 'Fighting' : 'Peaceful'}</button>
      <button title="Target the nearest enemy (X)" onClick={() => combat.next(false)}>Next enemy</button>
      {target && target.kind !== 'enemy' && <button title="Walk there and talk (T)" onClick={() => play.greet()}>Talk</button>}
      {target && target.kind !== 'friend' && <button onClick={() => combat.attackTarget()}>Attack</button>}
      {ranged && <button class={waits ? 'waiting' : ''} title={waits ? 'Shoots as soon as you can. Press again to take it back' : 'Shoot at the target (R)'} onClick={() => play.shoot()}>Shoot<Cooling play={play} /></button>}
      <button title="Use what you stand on (F)" onClick={() => play.say('/apply')}>Use</button>
    </div>
  );
}

export function GameView({ app, play, version }: { app: App; play: Play; version: Version }) {
  const open = useSignal<Shown>('');
  const draft = useSignal('');
  const input = useRef<HTMLInputElement>(null);
  const { page, dialogue } = play.talk;
  const close = () => (open.value = '');
  const closeChat = () => { if (open.value === 'chat') close(); };
  /** The line for typing is to have the focus as soon as it shows. */
  const typing = useRef(false);
  /** A book read from the inventory leaves that open. */
  const closePage = () => {
    play.talk.closePage();
    if (open.value === 'quests' || open.value === 'help') close();
  };
  const toggle = (name: Exclude<Shown, ''>) => {
    play.talk.closePage();
    open.value = open.value === name ? '' : name;
    // The answer is a page to read, which takes the place of the window.
    if (open.value === 'quests') play.talk.quests();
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
  useEffect(() => { if (page.value) closeChat(); }, [page.value]);
  useEffect(() => { if (dialogue.value) closeChat(); }, [dialogue.value]);
  useLayoutEffect(() => {
    if (typing.current) input.current?.focus();
    typing.current = false;
  });
  // The list went with the game that it came from.
  useEffect(() => { if (open.value === 'quests') close(); }, [play]);
  // A list or a password was asked for by a command.
  useEffect(() => {
    const before = play.party.called.peek();
    return play.party.called.subscribe((now) => {
      if (now === before) return;
      play.talk.closePage();
      open.value = 'party';
    });
  }, [play]);
  const type = (text: string) => {
    draft.value = text;
    if (!phone.value || open.value === 'chat') return input.current?.focus();
    // It opens before the browser forgets the touch, without which it would show no keyboard.
    play.talk.closePage();
    typing.current = true;
    open.value = 'chat';
  };
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || takesKeys(event.target)) return;
      const key = letter(event);
      // Enter presses a button or a link in focus.
      if (event.code === 'Enter' && !(event.target as Element).closest?.('a, button, summary')) type(draft.value);
      else if (event.key === '/') type('/');
      else if (key === 'c') play.combat.fight(!play.combat.fighting.value);
      else if (key === 'x') play.combat.next(false);
      else if (key === 'y') play.combat.next(true);
      else if (key === 'r') play.shoot();
      else if (key === 'f') play.say('/apply');
      else if (key === 't') play.greet();
      else if (key === 'g') play.say('/take all');
      else if (/^Digit[1-8]$/.test(event.code)) {
        const number = Number(event.code.slice(5)) - 1;
        const item = play.items.inSlot(play.items.row.value * QUICK_SLOTS + number);
        if (!event.shiftKey) { if (item) play.quick(item); }
        else if (number < QUICK_ROWS) play.items.row.value = number;
      }
      else if (event.code === 'Escape') {
        if (play.firing.waiting.value !== undefined) play.firing.cancel();
        else if (dialogue.value) play.talk.close();
        else if (page.value || open.value === 'quests') closePage();
        else if (open.value) close();
        else if (play.combat.target.value || play.combat.chasing) play.combat.clear();
      } else {
        const name = WINDOWS.find(([, , its]) => its !== '' && its === key)?.[0];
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
    object: (id) => play.items.get(id)?.face,
    follows: (link) => link.kind === 'player' || link.kind === 'help',
    follow(link) {
      if (link.kind === 'player') type(tellTo(link.name));
      else {
        const command = play.talk.follow(link);
        if (command !== undefined) type(command);
      }
    },
  }), [play, library]);
  const spoken = useMemo<RichContext>(() => ({ ...context, follows: () => true }), [context]);
  return (
    // Clicking a button leaves the keys with the game.
    <div class="game" onMouseDown={(event) => { if ((event.target as Element).closest('button, summary')) event.preventDefault(); }}
      onPointerDown={(event) => {
        pressBeside(event);
        if (open.value === 'more' && (event.target as Element).closest('.world')) close();
      }}>
      <World play={play} />
      <div class="corner">
        <Me play={play} rules={app.rules.value} />
        <Companions play={play} type={type} />
      </div>
      <TargetPanel play={play} />
      <EffectsBar key={keyOf(play)} play={play} library={library} />
      <p class="tip" id="hover">{play.hover}</p>
      <Announcement play={play} />
      {play.loading.value && <p class="loading" role="status">{play.loading}</p>}
      <Log play={play} context={context} draft={draft} input={input} open={open.value === 'chat'} close={closeChat} />
      <div class="bottom">
        {phone.value && <Fresh play={play} context={context} open={() => toggle('chat')} />}
        <Actions play={play} />
        <QuickSlots play={play} library={library} />
      </div>
      {open.value === 'map' && <MapWindow key={keyOf(play)} play={play} library={library} close={close} />}
      <DialogueWindow play={play} library={library} context={spoken} />
      <Notice play={play} context={context} />
      <div class={open.value === 'inventory' ? 'windows with-ground' : 'windows'}>
        {open.value === 'inventory' && <InventoryWindow key={keyOf(play)} play={play} library={library} close={close} />}
        {open.value === 'skills' && <SkillsWindow key={keyOf(play)} play={play} library={library} rules={app.rules.value} close={close} />}
        {open.value === 'character' && <CharacterWindow play={play} rules={app.rules.value} close={close} />}
        {open.value === 'party' && <PartyWindow key={keyOf(play)} play={play} type={type} close={close} />}
        {open.value === 'settings' && <SettingsWindow app={app} close={close} />}
        {page.value ? <PageWindow key={keyOf(page.value)} page={page.value} context={context} close={closePage} />
          : open.value === 'help' && <HelpWindow more={() => void play.talk.help()} close={close} />}
        {open.value === '' && !page.value && <MiniMap play={play} library={library} open={() => toggle('map')} />}
        <Nearby key={keyOf(play)} play={play} library={library} />
      </div>
      <Menu shown={open.value} toggle={toggle} />
      <Lost app={app} version={version} />
    </div>
  );
}
