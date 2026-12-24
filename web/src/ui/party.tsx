import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef } from 'preact/hooks';
import { LOOT, type Loot, type Party } from '../play/party.ts';
import type { Having, Play } from '../play/play.ts';
import { Bar, Window } from './parts.tsx';

/** A field and its button. */
function Ask({ label, button, maximum, empty = false, focus = false, send, children }: {
  label: string; button: string; maximum: number; empty?: boolean; focus?: boolean; send: (text: string) => void; children?: ComponentChildren;
}) {
  const typed = useSignal('');
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => { if (focus) field.current?.focus(); }, []);
  return (
    <form onSubmit={(event) => { event.preventDefault(); if (typed.value.trim() === '' && !empty) return; send(typed.value); typed.value = ''; field.current?.blur(); }}>
      <label for={id}>{label}</label>
      <div class="row">
        <input ref={field} id={id} value={typed.value} maxLength={maximum} autocomplete="off" onInput={(event) => (typed.value = event.currentTarget.value)}
          onKeyDown={(event) => { if (event.key === 'Escape') field.current?.blur(); }} />
        <button>{button}</button>
      </div>
      {children}
    </form>
  );
}

function Alone({ party }: { party: Party }) {
  const [all, locked, refused] = [party.all.value, party.locked.value, party.refused.value];
  return (
    <div class="party">
      <p>In a party you see how the others are, talk among yourselves, share the experience of a kill and cannot hurt each other.</p>
      {locked !== undefined && (
        <Ask key={locked} label={`Password of ${locked}`} button="Join" maximum={64} focus={party.asked} send={(password) => party.join(locked, password)}>
          {refused && <small role="alert">That was not the password.</small>}
          <button type="button" class="link" onClick={() => (party.locked.value = undefined)}>Do not join</button>
        </Ask>
      )}
      {/* Above the list, which would push it away when it comes. */}
      <Ask label="Name of a new party" button="Form" maximum={40} send={(name) => party.form(name)} />
      <div>
        <h3>Parties to join</h3>
        {all === undefined ? <p class="quiet">Asking the server…</p> : all.length === 0 ? <p class="quiet">There are none at the moment.</p> : (
          <ul>{all.map(({ name, leader }) => (
            <li key={name} class="row"><span>{name}<small>led by {leader}</small></span><button aria-label={`Join ${name}`} onClick={() => party.join(name)}>Join</button></li>
          ))}</ul>
        )}
      </div>
      <button onClick={() => party.look()}>Look again</button>
    </div>
  );
}

function Together({ party, self, typing, type }: { party: Party; self: string; typing: Play['typing']; type: (text: string) => void }) {
  const { leads } = party;
  const [leader, loot] = [party.leader.value, party.loot.value];
  /** Asks once more before somebody is removed. */
  const doubted = useSignal('');
  return (
    <div class="party">
      <ul>{party.members.value.map(({ name, health, mana }) => (
        <li key={name}>
          <div class="row">
            <span>{name}{name === leader && <small>leads the party</small>}</span>
            {name !== self && <span class="row">
              {typing && <button aria-label={`Write to ${name}`} onClick={() => type(typing.to(name))}>Write</button>}
              {leads && <button aria-label={`Let ${name} lead`} onClick={() => party.promote(name)}>Let lead</button>}
              {leads && <button aria-label={doubted.value === name ? `Really remove ${name}` : `Remove ${name}`} onBlur={() => (doubted.value = '')}
                onClick={() => { if (doubted.value === name) party.remove(name); doubted.value = doubted.value === name ? '' : name; }}>{doubted.value === name ? 'Really?' : 'Remove'}</button>}
            </span>}
          </div>
          <Bar label={`Health of ${name}`} value={health} maximum={100} fill="health" thin />
          <Bar label={`Mana of ${name}`} value={mana} maximum={100} fill="mana" thin />
        </li>
      ))}</ul>
      {leads ? (
        <label>What the party kills
          <select value={loot ?? ''} onChange={(event) => party.share(event.currentTarget.value as Loot)}>
            {!loot && <option value="" disabled>Not known</option>}
            {Object.entries(LOOT).map(([mode, words]) => <option key={mode} value={mode}>{words}</option>)}
          </select>
        </label>
      ) : loot && <p>What the party kills: {LOOT[loot].toLowerCase()}.</p>}
      {leads && (
        <Ask label="New password; empty for none" button="Set" maximum={8} empty send={(password) => party.lock(password)}>
          <small>Everybody in the party is told it.</small>
        </Ask>
      )}
      <div class="row">{typing && <button onClick={() => type(typing.party)}>Write to the party</button>}<button onClick={() => party.leave()}>Leave the party</button></div>
    </div>
  );
}

export function PartyWindow({ play, type, close }: { play: Having<'party'>; type: (text: string) => void; close: () => void }) {
  const { party } = play;
  const name = party.name.value;
  // Also after a lost connection, once the character is back.
  const playing = play.self.value !== undefined;
  useEffect(() => party.look(), [playing]);
  return (
    <Window title={name ?? 'Party'} close={close}>
      {name === undefined ? <Alone party={party} /> : <Together party={party} self={play.self.value?.name ?? play.character} typing={play.typing} type={type} />}
    </Window>
  );
}
