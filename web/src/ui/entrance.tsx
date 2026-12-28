import type { App } from '../app.ts';
import type { ServerEntry } from '../net/directory.ts';
import { settings } from '../settings.ts';
import { useSignal } from '@preact/signals';
import { bodyOf } from '../assets/figures.ts';
import type { Library } from '../assets/library.ts';
import { Choosing } from '../play/choosing.ts';
import type { Model } from '../play/dyeing.ts';
import { Studio } from '../posing.ts';
import type { Ref } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import type { Character } from '../server.ts';
import { signUp } from '../servers.ts';
import { Icon } from './icon.tsx';
import { Choices, Hat } from './look.tsx';
import { FRONT, Portrait, Turn, type Drawn } from './mirror.tsx';
import { Failing, Waiting } from './waiting.tsx';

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
      <Waiting app={app} />
      <Failing app={app} />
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
  const way = signUp(app.server.value?.protocol);
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget as HTMLFormElement);
    const read = (name: string) => String(data.get(name) ?? '');
    mismatch.value = register.value && read('password') !== read('again');
    if (!mismatch.value) void app.logIn(read('account').trim(), read('password'), register.value, read(register.value && way?.invite ? 'invite' : 'code').trim());
  };
  const busy = app.busy.value !== '';
  return (
    <main class="entrance">
      <h1>{app.server.value?.name}</h1>
      {way && (
        <div class="row" role="group" aria-label="Account">
          <button aria-pressed={!register.value} onClick={() => (register.value = false)}>Log in</button>
          <button aria-pressed={register.value} onClick={() => (register.value = true)}>New account</button>
        </div>
      )}
      <form onSubmit={submit}>
        <label>Account name <input name="account" ref={first} defaultValue={app.account.value || settings.value.account} autocomplete="username" autocapitalize="none" spellcheck={false} required /></label>
        <label>Password <input name="password" type="password" autocomplete={register.value ? 'new-password' : 'current-password'} required /></label>
        {register.value && <label>Password again <input name="again" type="password" autocomplete="new-password" required /></label>}
        {register.value && way?.invite && <label>Invite code <input name="invite" autocomplete="off" autocapitalize="characters" spellcheck={false} required /></label>}
        {(app.needsCode.value || app.server.value?.accessRequired) && <label>Access code <input name="code" autocomplete="off" spellcheck={false} required /></label>}
        {register.value && <p class="quiet">{way?.hint}</p>}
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

function NameField({ first, hint, typed }: { first: Ref<HTMLInputElement>; hint: string | undefined; typed?: (name: string) => void }) {
  return (
    <label>Character name
      <input name="name" ref={first} autocomplete="off" spellcheck={false} required {...(typed && { onInput: (event: InputEvent) => typed((event.currentTarget as HTMLInputElement).value.trim()) })} {...(hint && { 'aria-describedby': 'about-names' })} />
      {hint && <small id="about-names">{hint}</small>}
    </label>
  );
}

/** For a character that has no name yet. */
function Name({ app, character, done }: { app: App; character: Character; done: () => void }) {
  const first = useFirst<HTMLInputElement>();
  const library = app.library.value;
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    app.name(character.id, String(new FormData(event.currentTarget as HTMLFormElement).get('name') ?? '').trim());
  };
  return (
    <form onSubmit={submit}>
      <h2>Name your character</h2>
      <div class="about">
        <Icon library={library} face={library?.still(character.animation)} size={96} />
        <p class="quiet">This character has no name yet, and needs one before it can enter.</p>
      </div>
      <NameField first={first} hint={app.making.value?.hint} />
      <Problem app={app} />
      <div class="row spread">
        <button type="button" onClick={done}>Back</button>
        <button class="primary" disabled={app.busy.value !== ''}>Save name</button>
      </div>
    </form>
  );
}

/** Where a character is, and what else there is to say. */
const about = ({ level, region, inWorld }: Character): string =>
  [level > 0 && `Level ${level}`, region !== '???' && region, inWorld && 'still in the world'].filter(Boolean).join(', ');

/** What draws people here, once it can, and whether it never will. */
interface Pictures extends Drawn { readonly isOut: boolean }

/** Draws people while there is no game yet, once `wanted`. */
function useStudio(library: Library | undefined, wanted: boolean): Pictures {
  const view = useSignal<Drawn['view']>(undefined);
  const isOut = useSignal(false);
  const files = wanted ? library?.figures : undefined;
  useEffect(() => {
    if (!files?.choices) return;
    isOut.value = false;
    const studio = new Studio({
      ready: () => (view.value = studio),
      failed: (error) => {
        console.warn('no pictures of people here:', error);
        isOut.value = true;
        view.value = undefined;
      },
    });
    void studio.open(files, settings.value.drawing === 'auto' ? undefined : settings.value.drawing);
    return () => {
      studio.close();
      view.value = undefined;
    };
  }, [files]);
  return { view: view.value, isOut: isOut.value || !files?.choices };
}

/** A character in the list, in plain clothes; its old picture if it has no new one. */
function Face({ library, character, pictures: { view, isOut } }: { library: Library | undefined; character: Character; pictures: Pictures }) {
  const { look, name } = character;
  const choices = library?.figures?.choices;
  const model = useMemo((): Model | undefined => {
    const body = look && bodyOf(look.animation, look.chosen, choices);
    return !look || body === undefined ? undefined : { body, name, gear: { parts: [], conditions: [], ...(look.chosen && { chosen: look.chosen }) }, shoots: false };
  }, [look, name, choices]);
  if (!model || isOut || library?.figures?.bodies.isMissing(model.body)) return <Icon library={library} face={library?.still(character.animation)} size={64} />;
  return <span class="likeness" aria-hidden="true">{view && <Portrait play={{ view }} model={model} facing={FRONT} />}</span>;
}

/** What there is to say of a people. Where there is little room, only the first sentence shows until the player asks for more. */
function Told({ text }: { text: string }) {
  const isOpen = useSignal(false);
  const first = /^.*?[.!?](?=\s)/s.exec(text)?.[0] ?? text;
  const rest = text.slice(first.length);
  return (
    <p class={isOpen.value ? 'quiet told open' : 'quiet told'}>
      {first}{rest && <><span>{rest}</span> <button type="button" aria-expanded={isOpen.value} onClick={() => (isOpen.value = !isOpen.value)}>{isOpen.value ? 'Less' : 'More'}</button></>}
    </p>
  );
}

function Create({ app, pictures: { view, isOut }, done }: { app: App; pictures: Pictures; done?: () => void }) {
  const first = useFirst<HTMLInputElement>();
  const { races = [], hint, offers } = app.making.value ?? {};
  const chosen = useSignal({ race: 0, form: 0 });
  const name = useSignal('');
  const facing = useSignal(FRONT);
  const race = races[chosen.value.race];
  const form = race?.forms[chosen.value.form] ?? race?.forms[0];
  const library = app.library.value;
  // Classic tells it with the race, and the new server leaves it to the list of choices.
  const description = race?.description || library?.figures?.choices?.peoples.get(race?.people ?? 0)?.description;
  const looks = useMemo(() => new Choosing(() => app.library.value?.figures, () => {
    const { races: all = [], offers: some } = app.making.value ?? {};
    const people = all[chosen.value.race]?.people;
    return some?.find((offer) => offer.people === people);
  }, () => {
    const its = app.making.value?.races[chosen.value.race];
    return { name: name.value, animation: (its?.forms[chosen.value.form] ?? its?.forms[0])?.animation ?? '' };
  }), [app]);
  const { choices, then } = looks;
  const canChoose = choices.length > 0;
  // Some have new pictures before there is anything to choose for them.
  const isNew = canChoose || (offers !== undefined && !offers.some(({ people }) => people === race?.people) && then !== undefined && !isOut && !library?.figures?.bodies.isMissing(then.body));
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (form) app.create(String(new FormData(event.currentTarget as HTMLFormElement).get('name') ?? '').trim(), form.archetype, looks.pairs);
  };
  return (
    <form onSubmit={submit} class={isNew ? 'making' : ''}>
      <h2>New character</h2>
      <div class="row" role="group" aria-label="Race">
        {races.map(({ name }, at) => (
          <button type="button" key={name} aria-pressed={at === chosen.value.race} onClick={() => (chosen.value = { ...chosen.value, race: at })}>{name}</button>
        ))}
      </div>
      {race && isNew && (
        <div class="mirror sitter">
          <figure><div>{then && view && <Portrait play={{ view }} model={then} facing={facing.value} seen={looks.seen} />}</div></figure>
          <Turn facing={facing}><Hat hat={looks.hat} /></Turn>
        </div>
      )}
      {race && !isNew && (
        <div class="about">
          <Icon library={library} face={form && library?.number(form.face)} size={96} />
          {description && <Told key={race.name} text={description} />}
        </div>
      )}
      {race && isNew && description && <Told key={race.name} text={description} />}
      <div class="row" role="group" aria-label="Gender">
        {race?.forms.map(({ gender }, at) => (
          <button type="button" key={gender} aria-pressed={at === chosen.value.form} onClick={() => (chosen.value = { ...chosen.value, form: at })}>
            {gender.charAt(0).toUpperCase() + gender.slice(1)}
          </button>
        ))}
      </div>
      {canChoose && <p class="quiet">The gender is for how people talk to your character. The body can be another one.</p>}
      <NameField first={first} hint={hint} typed={(typed) => (name.value = typed)} />
      {canChoose && (
        <div class="looks">
          <p class="quiet">What you do not choose follows from the name. A barber can change all of this later.</p>
          <Choices looks={looks} byName={({ kind }) => (kind === 'body' ? 'by gender' : 'by name')} />
          {looks.hindrance?.why === 'lost' && <p class="quiet">The picture for “{looks.hindrance.what}” cannot be loaded right now. You can choose it all the same, and it shows once it is there.</p>}
          <button type="button" aria-disabled={!looks.hasPicked} onClick={() => looks.reset()}>By name</button>
        </div>
      )}
      {race && looks.isComing && <p class="quiet">The pictures to choose a look by are on their way.</p>}
      {race && offers && !canChoose && !looks.isComing && <p class="quiet">{offers.some(({ people }) => people === race.people) ? 'The pictures to choose a look by are not there. Load the page again to choose one.' : 'You cannot choose a look for this people yet. That comes once all their new pictures are there.'}</p>}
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
  /** The one that is to get a name. */
  const naming = useSignal('');
  const first = useRef<HTMLHeadingElement>(null);
  const nameless = app.characters.value.find(({ id, name }) => id === naming.value && name === '');
  const choosing = app.characters.value.length > 0 && creating.value !== app.characters.value.length && !nameless;
  useEffect(() => { if (choosing) first.current?.focus(); }, [choosing]);
  const characters = app.characters.value;
  // One for the list and for a new character, since a browser allows only a few.
  const pictures = useStudio(app.library.value, (app.making.value?.offers?.length ?? 0) > 0 || characters.some(({ look }) => look));
  if (!app.connection?.ready && characters.length === 0) {
    return <main class="entrance"><h1>{app.server.value?.name}</h1><Problem app={app} /><div><button onClick={() => app.leave()}>Log out</button></div></main>;
  }
  if (characters.length === 0 || creating.value === characters.length) {
    return <main class="entrance"><h1>{app.account}</h1><Create app={app} pictures={pictures} {...(characters.length > 0 && { done: () => { app.error.value = ''; creating.value = -1; } })} /></main>;
  }
  if (nameless) return <main class="entrance"><h1>{app.account}</h1><Name app={app} character={nameless} done={() => { app.error.value = naming.value = ''; }} /></main>;
  const library = app.library.value;
  const most = app.making.value?.most ?? Infinity;
  return (
    <main class="entrance">
      <h1>{app.account}</h1>
      <h2 ref={first} tabIndex={-1}>Choose a character</h2>
      <ul class="choices">
        {characters.map((character) => (
          <li key={character.id}>
            <button class="character" disabled={app.busy.value !== ''} onClick={() => {
              if (character.name) return app.enter(character.id);
              app.error.value = '';
              naming.value = character.id;
            }}>
              <Face library={library} character={character} pictures={pictures} />
              <strong>{character.name || 'Needs a name'}</strong>
              <small>{about(character)}</small>
            </button>
          </li>
        ))}
      </ul>
      <Problem app={app} />
      <div class="row spread">
        <button onClick={() => app.leave()}>Log out</button>
        {characters.length < most ? <button onClick={() => { app.error.value = ''; creating.value = characters.length; }}>New character</button>
          : <small>An account can have {most} characters.</small>}
      </div>
    </main>
  );
}
