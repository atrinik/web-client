import './style.css';
import { effect } from '@preact/signals';
import { render } from 'preact';
import { App, plain, type Surroundings } from './app.ts';
import { Game, type GameOptions } from './game.ts';
import { loadDirectory, type ServerEntry } from './net/directory.ts';
import { connectGateway } from './net/transport.ts';
import { Send } from './protocol/commands.ts';
import { PacketWriter } from './protocol/packet.ts';
import { change, settings, type Settings } from './settings.ts';
import { Characters, Login, Servers } from './ui/entrance.tsx';
import { GameView } from './ui/game.tsx';

const query = new URLSearchParams(location.search);

/** `?hour=22` sets the time of day and `?backend=webgl2` how to draw, for development. */
function options(): GameOptions {
  const hour = Number(query.get('hour') ?? 12);
  const backend = query.get('backend') ?? settings.value.drawing;
  return {
    hour: Number.isFinite(hour) ? ((hour % 24) + 24) % 24 : 12,
    ...((backend === 'webgpu' || backend === 'webgl2') && { backend }),
  };
}

/** A gateway on this machine, offered while developing only. */
const LOCAL: ServerEntry = {
  id: 'local', name: 'Local test server', players: 0, version: '', comment: 'A gateway on this machine', accessRequired: false,
  gateway: query.get('gateway') ?? 'ws://127.0.0.1:8730/v1/connect',
};

const surroundings: Surroundings = {
  servers: () => loadDirectory(),
  extra: import.meta.env.DEV ? [LOCAL] : [],
  connect: (url) => connectGateway(url),
  page: location.href,
  now: () => performance.now(),
  later(run, milliseconds) {
    const timer = setTimeout(run, milliseconds);
    return () => clearTimeout(timer);
  },
  world(play, library, failed) {
    const canvas = document.createElement('canvas');
    canvas.id = 'world';
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', 'The game world. Move with the arrow keys or W, A, S and D.');
    const game = new Game(canvas, play.session, options(), {
      hover: (text) => (play.hover.value = text),
      place: ({ info }) => (play.place.value = plain(info.name)),
      zoomed: (zoom) => change({ zoom: zoom as Settings['zoom'] }),
      failed,
    });
    game.zoom = settings.value.zoom;
    game.start(library).then(() => (play.loading.value = ''), (error: unknown) => {
      // The session tells why the connection was lost.
      if (play.session.phase === 'closed' || !game.running) return;
      failed(error instanceof Error ? error.message : 'unknown error');
      console.error(error);
    });
    return game;
  },
};

const app = new App(surroundings);

effect(() => { document.documentElement.dataset['text'] = settings.value.textSize; });
effect(() => {
  const world = app.play.value?.world;
  if (world) world.zoom = settings.value.zoom;
});

function Page() {
  const play = app.play.value;
  if (app.stage.value === 'game' && play) return <GameView key="game" app={app} play={play} />;
  if (app.stage.value === 'characters') return <Characters app={app} />;
  if (app.stage.value === 'login') return <Login app={app} />;
  return <Servers app={app} />;
}

render(<Page />, document.body);
void app.loadServers();

// Lets a development page and its tests look inside.
if (import.meta.env.DEV) Object.defineProperty(window, 'atrinik', {
  get: () => ({
    app, game: app.play.value?.world, session: app.session,
    command: (text: string) => app.session?.command(new PacketWriter(Send.PLAYER_CMD).string(text)),
  }),
});
