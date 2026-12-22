import './style.css';
import { connectGateway } from './net/transport.ts';
import { Receive } from './protocol/commands.ts';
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
const counts = find<HTMLElement>('#counts');
const log = find<HTMLOListElement>('#log');
const names = new Map<number, string>(Object.entries(Receive).map(([name, id]) => [id, name]));
let session: Session | undefined;
let attempt = 0;

const field = (form: HTMLFormElement, name: string) => form.elements.namedItem(name) as HTMLInputElement;
field(login, 'gateway').value = 'ws://127.0.0.1:8730/v1/connect';

function note(text: string): void {
  const item = document.createElement('li');
  item.textContent = text;
  log.append(item);
  while (log.children.length > 100) log.firstElementChild?.remove();
}

login.addEventListener('submit', async (event) => {
  event.preventDefault();
  // A newer attempt owns the page; whatever an older one still reports is ignored.
  const mine = ++attempt;
  const stale = () => mine !== attempt;
  session?.close();
  session = undefined;
  const account = field(login, 'account').value;
  const password = field(login, 'password').value;
  const register = field(login, 'register').checked;
  field(login, 'password').value = '';
  const seen = new Map<string, number>();
  log.replaceChildren();
  characters.hidden = true;
  status.textContent = 'Connecting…';
  try {
    const transport = await connectGateway(field(login, 'gateway').value);
    if (stale()) return transport.close();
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
            button.addEventListener('click', () => current.play(character.name));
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
      },
      message(text) {
        if (!stale() && text.trim() !== '') note(text);
      },
      packet(packet) {
        if (stale()) return;
        const name = names.get(packet.command) ?? `unknown ${packet.command}`;
        seen.set(name, (seen.get(name) ?? 0) + 1);
        counts.textContent = [...seen].map(([key, count]) => `${key} ×${count}`).join(', ');
      },
      closed(reason) {
        if (stale()) return;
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
