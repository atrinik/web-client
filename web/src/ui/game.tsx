import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { plain, type App } from '../app.ts';
import type { Play } from '../play/play.ts';
import { SettingsWindow } from './settings.tsx';

/** Holds the canvas, which belongs to the game and not to the page. */
function World({ play }: { play: Play }) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const canvas = play.world?.canvas;
    if (!canvas) return;
    place.current!.replaceChildren(canvas);
    canvas.focus();
  }, [play]);
  return <div class="world" ref={place} />;
}

function Log({ play }: { play: Play }) {
  const list = useRef<HTMLOListElement>(null);
  const lines = play.lines.value;
  // Follows the newest message, unless the player scrolled up to read.
  const atEnd = useRef(true);
  useEffect(() => {
    if (atEnd.current) list.current!.scrollTop = list.current!.scrollHeight;
  }, [lines]);
  return (
    <section class="log" role="log" aria-label="Messages">
      <ol ref={list} tabIndex={0} onScroll={({ currentTarget: at }) => (atEnd.current = at.scrollHeight - at.scrollTop - at.clientHeight < 24)}>
        {lines.map(({ id, color, text }) => <li key={id} style={`color:#${color}`}>{plain(text)}</li>)}
      </ol>
    </section>
  );
}

function Lost({ app }: { app: App }) {
  const lost = app.lost.value;
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), [lost === undefined]);
  if (!lost) return null;
  return (
    <div class="notice" role="alertdialog" aria-label="Connection lost">
      <strong>Connection lost</strong>
      <p>{lost.reason}</p>
      {lost.retrying && <p class="quiet" role="status">{app.busy.value || 'Trying again soon…'}</p>}
      <div class="row">
        <button onClick={() => app.leave()}>Log out</button>
        <button ref={button} class="primary" disabled={app.busy.value !== ''} onClick={() => void app.comeBack()}>Reconnect now</button>
      </div>
    </div>
  );
}

export function GameView({ app, play }: { app: App; play: Play }) {
  const open = useSignal('');
  const toggle = (name: string) => (open.value = open.value === name ? '' : name);
  return (
    <div class="game">
      <World play={play} />
      <section class="me panel" aria-label="Character">
        <strong>{play.self.value?.name ?? play.character}</strong>
        <small id="place">{play.place}</small>
      </section>
      <p class="tip" id="hover">{play.hover}</p>
      {play.loading.value && <p class="loading" role="status">{play.loading}</p>}
      <Log play={play} />
      <div class="windows">
        {open.value === 'settings' && <SettingsWindow app={app} close={() => (open.value = '')} />}
      </div>
      <nav class="menu panel" aria-label="Windows">
        <button aria-pressed={open.value === 'settings'} onClick={() => toggle('settings')}>Settings</button>
      </nav>
      <Lost app={app} />
    </div>
  );
}
