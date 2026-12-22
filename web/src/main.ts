import './style.css';
import { Game, type GameOptions } from './game.ts';
import { connectGateway } from './net/transport.ts';
import { Send } from './protocol/commands.ts';
import { PacketWriter } from './protocol/packet.ts';
import { Session } from './session.ts';

function find<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (element === null) throw new Error(`missing ${selector}`);
  return element;
}

const status = find<HTMLElement>('#status');
const login = find<HTMLFormElement>('#login');
const characters = find<HTMLElement>('#characters');
const list = find<HTMLUListElement>('#characters ul');
const create = find<HTMLFormElement>('#create');
const entrance = find<HTMLElement>('#entrance');
const place = find<HTMLElement>('#place');
const hover = find<HTMLElement>('#hover');
const loading = find<HTMLElement>('#loading');
const view = find<HTMLElement>('#game');
const log = find<HTMLOListElement>('#log');
/** Messages kept on the screen. */
const MESSAGES = 6;
let session: Session | undefined;
let game: Game | undefined;
let attempt = 0;

const field = (form: HTMLFormElement, name: string) => form.elements.namedItem(name) as HTMLInputElement;
field(login, 'gateway').value = 'ws://127.0.0.1:8730/v1/connect';

function note(text: string): void {
  const item = document.createElement('li');
  item.textContent = text;
  log.append(item);
  while (log.children.length > MESSAGES) log.firstElementChild?.remove();
}

/** `?hour=22` sets the time of day and `?backend=webgl2` how to draw, for development. */
function options(): GameOptions {
  const query = new URLSearchParams(location.search);
  const hour = Number(query.get('hour') ?? 12);
  const backend = query.get('backend');
  return {
    hour: Number.isFinite(hour) ? ((hour % 24) + 24) % 24 : 12,
    ...((backend === 'webgpu' || backend === 'webgl2') && { backend }),
  };
}

/** The names of maps carry the game's own markup. */
const plain = (text: string) => text.replace(/\[[^\]]*\]/g, '');

function leave(): void {
  game?.stop();
  game = undefined;
  view.hidden = true;
  entrance.hidden = false;
}

login.addEventListener('submit', async (event) => {
  event.preventDefault();
  // A newer attempt owns the page; whatever an older one still reports is ignored.
  const mine = ++attempt;
  const stale = () => mine !== attempt;
  /** Ends the session, so that the character does not stand in the game unseen. */
  const abandon = (reason: string) => {
    if (stale()) return;
    attempt += 1;
    session?.close();
    leave();
    status.textContent = reason;
  };
  session?.close();
  session = undefined;
  leave();
  const account = field(login, 'account').value;
  const password = field(login, 'password').value;
  const register = field(login, 'register').checked;
  field(login, 'password').value = '';
  log.replaceChildren();
  characters.hidden = true;
  status.textContent = 'Connecting…';
  try {
    const transport = await connectGateway(field(login, 'gateway').value);
    if (stale()) return transport.close();
    let lost = false;
    void transport.closed.then(() => (lost = true));
    const current: Session = new Session(transport, {
      phase(phase) {
        if (stale()) return;
        if (phase === 'account') {
          status.textContent = 'Logging in…';
          if (register) current.register(account, password);
          else current.login(account, password);
        } else if (phase === 'access') {
          status.textContent = 'This server needs an access code';
        }
      },
      characters(name, all) {
        if (stale()) return;
        status.textContent = `Logged in as ${name}`;
        characters.hidden = false;
        list.replaceChildren(
          ...all.map((character) => {
            const item = document.createElement('li');
            const button = document.createElement('button');
            button.textContent = `Play ${character.name} (level ${character.level})`;
            button.addEventListener('click', () => {
              // Refuses a second click. The map comes before the server says that the game has begun.
              current.play(character.name);
              // Each game has its own canvas: one that lost its context stays lost.
              const old = find<HTMLCanvasElement>('#world');
              const canvas = old.cloneNode() as HTMLCanvasElement;
              old.replaceWith(canvas);
              game?.stop();
              game = new Game(canvas, current, options(), {
                hover: (text) => (hover.textContent = text),
                place: ({ info }) => (place.textContent = plain(info.name)),
                failed: (reason) => abandon(`Cannot draw the world: ${reason}`),
              });
            });
            item.append(button);
            return item;
          }),
        );
      },
      loginFailed() {
        if (!stale()) status.textContent = 'The server refused the login';
      },
      playing(name) {
        if (stale()) return;
        characters.hidden = true;
        status.textContent = `In the game as ${name}`;
        entrance.hidden = true;
        view.hidden = false;
        loading.hidden = false;
        loading.textContent = 'Loading the art…';
        const mine = game;
        mine?.canvas.focus();
        mine?.start(transport).then(
          () => {
            if (mine === game) loading.hidden = true;
          },
          (error: unknown) => {
            // The session tells why the connection was lost.
            if (mine !== game || lost) return;
            abandon(`Cannot show the world: ${error instanceof Error ? error.message : 'unknown error'}`);
            console.error(error);
          },
        );
      },
      message(text) {
        if (!stale() && text.trim() !== '') note(text);
      },
      packet(packet) {
        if (!stale()) game?.receive(packet);
      },
      closed(reason) {
        if (stale()) return;
        leave();
        characters.hidden = true;
        status.textContent = `Disconnected: ${reason}`;
      },
    });
    session = current;
  } catch (error) {
    if (stale()) return;
    status.textContent = `Could not connect: ${error instanceof Error ? error.message : 'unknown error'}`;
  }
});

create.addEventListener('submit', (event) => {
  event.preventDefault();
  session?.createCharacter(field(create, 'name').value, 'half_elf_male');
});

// Lets a development page and its tests look inside.
if (import.meta.env.DEV) Object.defineProperty(window, 'atrinik', {
  get: () => ({
    game, session,
    command: (text: string) => session?.command(new PacketWriter(Send.PLAYER_CMD).string(text)),
  }),
});
