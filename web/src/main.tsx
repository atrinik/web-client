import './style.css';
import { computed, effect, signal } from '@preact/signals';
import { render } from 'preact';
import { App, type Surroundings } from './app.ts';
import { effects, weather } from './calm.ts';
import { Game, type GameOptions } from './game.ts';
import { loadDirectory, type ServerEntry } from './net/directory.ts';
import { gone, loadPage, Version } from './net/version.ts';
import { music, touched } from './music.ts';
import { jagged, NAMES, renderers, type Backend } from './renderer.ts';
import { wornBy } from './play/worn.ts';
import { rumble } from './rumble.ts';
import { partFor } from './servers.ts';
import { change, settings, type Settings } from './settings.ts';
import { slow } from './slow.ts';
import { Characters, Login, Servers } from './ui/entrance.tsx';
import { GameView } from './ui/game.tsx';
import { News } from './ui/news.tsx';
import { NewVersion } from './ui/version.tsx';

const query = new URLSearchParams(location.search);

/** `?hour=22` stops the time of day there and `?backend=webgl2` sets how to draw, for development. */
function options(): GameOptions {
  const hour = Number(query.get('hour') ?? NaN);
  const backend = query.get('backend') ?? settings.value.drawing;
  return {
    ...(Number.isFinite(hour) && { hour: ((hour % 24) + 24) % 24 }),
    ...((backend === 'webgpu' || backend === 'webgl2') && { backend }),
  };
}

/** As the player wants, unless drawing turned out to be too slow or failed. */
const smooth = computed(() => settings.value.smooth && !slow.given.value.has('smooth'));

/** A gateway on this machine, offered while developing only. */
const LOCAL: ServerEntry = {
  id: 'local', name: 'Local test server', players: 0, version: '', comment: 'A gateway on this machine', accessRequired: false,
  protocol: 'classic', address: query.get('gateway') ?? 'ws://127.0.0.1:8730/v1/connect',
};

/** A server of the new kind, only while developing and only if the address of the page names it: `?server=ws://127.0.0.1:13327/v1/play`. */
const NEW: readonly ServerEntry[] = query.has('server') ? [{
  id: 'new', name: 'New test server', players: 0, version: '', comment: 'The new server, by its address', accessRequired: false,
  protocol: 'atrinik', address: query.get('server')!,
}] : [];

/** The way to draw that the player has been told does not work. */
let told: Backend | undefined;

const surroundings: Surroundings = {
  servers: () => loadDirectory(),
  extra: import.meta.env.DEV ? [LOCAL, ...NEW] : [],
  part: partFor,
  page: location.href,
  now: () => performance.now(),
  later(run, milliseconds) {
    const timer = setTimeout(run, milliseconds);
    return () => clearTimeout(timer);
  },
  world(play, library, failed) {
    const worn = play.inventory && wornBy(play.inventory);
    const game = new Game(play.world, play.moving, options(), {
      worn: () => worn?.value,
      hover: (text) => (play.hover.value = text),
      target: () => {
        const target = play.combat?.target.value;
        return target && { ...target, health: play.combat!.health };
      },
      filled: () => (play.map.value = play.world.state),
      zoomed: (zoom) => change({ zoom: zoom as Settings['zoom'] }),
      failed,
      renewing: (isDark) => {
        play.loading.value = isDark ? 'Loading the pictures again…' : '';
        if (!isDark) tell();
      },
      framed: (frame) => slow.frame(frame),
      struck: (flash) => sounds.thunder(flash),
      drawn: () => { if (game.smooth) jagged.value = !game.renderer!.smoothEdges; },
    });
    game.zoom = settings.value.zoom;
    game.smooth = smooth.value;
    game.effects = effects.value;
    game.weather = weather.value;
    const wanted = options().backend;
    /** Says so if it is not drawn as was asked for. */
    const tell = () => {
      const used = game.renderer?.backend;
      if (!wanted || !used || used === wanted || told === wanted) return;
      told = wanted;
      const absent = wanted === 'webgpu' && !(navigator as { gpu?: unknown }).gpu;
      const text = `${absent ? 'This browser has WebGPU turned off or does not support it' : `${NAMES[wanted]} does not work right now`}. Drawing with ${NAMES[used]} instead.`;
      play.note(text);
      // The welcome of the server soon moves the messages on.
      play.announcement.value = { text, color: 'ffffff' };
    };
    game.start(library).then(() => {
      play.loading.value = '';
      tell();
    }, (error: unknown) => {
      // The connection tells why it was lost.
      if (play.closed || !game.running) return;
      failed(error instanceof Error ? error.message : 'unknown error');
      console.error(error);
    });
    return game;
  },
};

const app = new App(surroundings);
const version = new Version(document.head.innerHTML, loadPage, () => performance.now());
version.watch();
// A page that is out of date may be why.
effect(() => { if (app.error.value || app.lost.value) void version.check(); });
effect(() => { if (gone.value) version.expire(); });

effect(() => { document.documentElement.dataset['text'] = settings.value.textSize; });
effect(() => {
  const view = app.play.value?.view;
  if (view) view.zoom = settings.value.zoom;
});
effect(() => {
  const view = app.play.value?.view;
  if (view) view.smooth = smooth.value;
});
effect(() => {
  const view = app.play.value?.view;
  if (view) view.effects = effects.value;
});
effect(() => {
  const view = app.play.value?.view;
  if (view) view.weather = weather.value;
});

/** Nobody wants to look for the tab that plays. */
const hidden = signal(document.hidden);
document.addEventListener('visibilitychange', () => (hidden.value = document.hidden));
effect(() => { music.volume = settings.value.volume / 100; });
effect(() => {
  const place = app.stage.value === 'game' ? app.play.value?.music.value : undefined;
  music.want(settings.value.music && !hidden.value ? place : undefined);
});
const sounds = rumble(touched);
effect(() => { sounds.volume = settings.value.loudness / 100; });
effect(() => {
  const outside = app.stage.value === 'game' ? app.play.value?.outside : undefined;
  sounds.listen(settings.value.sounds && !hidden.value ? outside : undefined);
});

function Stage() {
  const play = app.play.value;
  if (app.stage.value === 'game' && play) return <GameView key="game" app={app} play={play} version={version} />;
  if (app.stage.value === 'characters') return <Characters app={app} />;
  if (app.stage.value === 'login') return <Login app={app} />;
  return <Servers app={app} />;
}

function Page() {
  return <><Stage />{app.stage.value !== 'game' && <footer class="entrance"><News /></footer>}<NewVersion app={app} version={version} /></>;
}

render(<Page />, document.body);
void app.loadServers();
const backend = computed(() => options().backend);
effect(() => renderers.prepare(() => document.createElement('canvas'), backend.value));

// Lets a development page and its tests look inside.
if (import.meta.env.DEV) Object.defineProperty(window, 'atrinik', {
  get: () => ({
    app, game: app.play.value?.view,
    command: (text: string) => app.connection?.command?.(text),
  }),
});
