import type { App } from '../app.ts';
import type { ServerEntry } from '../net/directory.ts';
import { settings } from '../settings.ts';
import { useSignal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { isOpen } from '../servers.ts';
import { Icon } from './icon.tsx';

/** Puts the keyboard where the screen begins, before anyone can type: later it could take a password away from its field. */
function useFirst<T extends HTMLElement>() {
  const first = useRef<T>(null);
  useLayoutEffect(() => first.current?.focus(), []);
  return first;
}

function Problem({ app }: { app: App }) {
  return (
    <>
      {app.error.value && <p class="error" role="alert">{app.error}</p>}
      <p class="quiet" role="status">{app.busy}</p>
    </>
  );
}

function Server({ app, server }: { app: App; server: ServerEntry }) {
  const about = <><strong>{server.name}</strong><span>{server.players === 1 ? '1 player' : `${server.players} players`}</span><small>{server.comment}</small></>;
  if (server.address === undefined) return <li class="off">{about}<small>Desktop client only</small></li>;
  return <li><button onClick={() => app.choose(server)}>{about}</button></li>;
}

export function Servers({ app }: { app: App }) {
  return (
    <main class="entrance">
      <h1>Atrinik</h1>
      <h2>Choose a server</h2>
      {app.listError.value && <p class="error" role="alert">{app.listError}</p>}
      <ul class="choices">{app.servers.value.map((server) => <Server key={server.id} app={app} server={server} />)}</ul>
      <div><button onClick={() => void app.loadServers()}>Refresh the list</button></div>
      {import.meta.env.MODE === 'site' && <p class="quiet">Credits and licences of the <a href="/art/credits.txt">art</a> and the <a href="/music/credits.txt">music</a></p>}
    </main>
  );
}

export function Login({ app }: { app: App }) {
  const first = useFirst<HTMLInputElement>();
  const register = useSignal(false);
  const mismatch = useSignal(false);
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget as HTMLFormElement);
    const read = (name: string) => String(data.get(name) ?? '');
    mismatch.value = register.value && read('password') !== read('again');
    if (!mismatch.value) void app.logIn(read('account').trim(), read('password'), register.value, read('code'));
  };
  const busy = app.busy.value !== '';
  return (
    <main class="entrance">
      <h1>{app.server.value?.name}</h1>
      {isOpen(app.server.value?.protocol) && (
        <div class="row" role="group" aria-label="Account">
          <button aria-pressed={!register.value} onClick={() => (register.value = false)}>Log in</button>
          <button aria-pressed={register.value} onClick={() => (register.value = true)}>New account</button>
        </div>
      )}
      <form onSubmit={submit}>
        <label>Account name <input name="account" ref={first} defaultValue={app.account.value || settings.value.account} autocomplete="username" autocapitalize="none" spellcheck={false} required /></label>
        <label>Password <input name="password" type="password" autocomplete={register.value ? 'new-password' : 'current-password'} required /></label>
        {register.value && <label>Password again <input name="again" type="password" autocomplete="new-password" required /></label>}
        {(app.needsCode.value || app.server.value?.accessRequired) && <label>Access code <input name="code" autocomplete="off" spellcheck={false} required /></label>}
        {register.value && <p class="quiet">Account names have 4 to 16 letters and digits, passwords 6 to 20 characters.</p>}
        {mismatch.value && <p class="error" role="alert">The two passwords differ.</p>}
        <Problem app={app} />
        <div class="row spread">
          <button type="button" onClick={() => app.backToServers()}>Back</button>
          <button class="primary" disabled={busy}>{register.value ? 'Create account' : 'Log in'}</button>
        </div>
      </form>
    </main>
  );
}

function Create({ app, done }: { app: App; done?: () => void }) {
  const first = useFirst<HTMLInputElement>();
  const races = app.rules.value?.races ?? [];
  const chosen = useSignal({ race: 0, form: 0 });
  const race = races[chosen.value.race];
  const form = race?.forms[chosen.value.form] ?? race?.forms[0];
  const library = app.library.value;
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (form) app.create(String(new FormData(event.currentTarget as HTMLFormElement).get('name') ?? '').trim(), form.archetype);
  };
  return (
    <form onSubmit={submit}>
      <h2>New character</h2>
      <div class="row" role="group" aria-label="Race">
        {races.map(({ name }, at) => (
          <button type="button" key={name} aria-pressed={at === chosen.value.race} onClick={() => (chosen.value = { ...chosen.value, race: at })}>{name}</button>
        ))}
      </div>
      {race && (
        <div class="about">
          <Icon library={library} face={form && library?.number(form.face)} size={96} />
          <p class="quiet">{race.description}</p>
        </div>
      )}
      <div class="row" role="group" aria-label="Gender">
        {race?.forms.map(({ gender }, at) => (
          <button type="button" key={gender} aria-pressed={at === chosen.value.form} onClick={() => (chosen.value = { ...chosen.value, form: at })}>
            {gender.charAt(0).toUpperCase() + gender.slice(1)}
          </button>
        ))}
      </div>
      <label>Character name <input name="name" ref={first} autocomplete="off" spellcheck={false} required /></label>
      <Problem app={app} />
      <div class="row spread">
        {done ? <button type="button" onClick={done}>Back</button> : <button type="button" onClick={() => app.leave()}>Log out</button>}
        <button class="primary" disabled={app.busy.value !== '' || !form}>Create character</button>
      </div>
    </form>
  );
}

export function Characters({ app }: { app: App }) {
  /** How many there were when the player asked for a new one; once there are more, it exists. */
  const creating = useSignal(-1);
  const first = useRef<HTMLHeadingElement>(null);
  const choosing = app.characters.value.length > 0 && creating.value !== app.characters.value.length;
  useEffect(() => { if (choosing) first.current?.focus(); }, [choosing]);
  const characters = app.characters.value;
  if (!app.connection?.ready && characters.length === 0) {
    return <main class="entrance"><h1>{app.server.value?.name}</h1><Problem app={app} /><div><button onClick={() => app.leave()}>Log out</button></div></main>;
  }
  if (characters.length === 0 || creating.value === characters.length) {
    return <main class="entrance"><h1>{app.account}</h1><Create app={app} {...(characters.length > 0 && { done: () => (creating.value = -1) })} /></main>;
  }
  const library = app.library.value;
  return (
    <main class="entrance">
      <h1>{app.account}</h1>
      <h2 ref={first} tabIndex={-1}>Choose a character</h2>
      <ul class="choices">
        {characters.map(({ name, level, region, animation }) => (
          <li key={name}>
            <button class="character" disabled={app.busy.value !== ''} onClick={() => app.enter(name)}>
              <Icon library={library} face={library?.still(animation)} size={64} />
              <strong>{name}</strong>
              <small>Level {level}{region && region !== '???' ? `, ${region}` : ''}</small>
            </button>
          </li>
        ))}
      </ul>
      <Problem app={app} />
      <div class="row spread">
        <button onClick={() => app.leave()}>Log out</button>
        <button onClick={() => (creating.value = characters.length)}>New character</button>
      </div>
    </main>
  );
}
