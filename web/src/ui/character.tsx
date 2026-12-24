import type { Rules } from '../assets/rules.ts';
import type { Having, Play } from '../play/play.ts';
import { progress, PROTECTIONS, Stat } from '../play/stats.ts';
import { Bar, Window } from './parts.tsx';

const ABILITIES = [['Strength', Stat.STRENGTH], ['Dexterity', Stat.DEXTERITY], ['Constitution', Stat.CONSTITUTION], ['Intelligence', Stat.INTELLIGENCE], ['Power', Stat.POWER]] as const;
const FIGHTING = [['Weapon class', Stat.WEAPON_CLASS], ['Damage', Stat.DAMAGE], ['Armour class', Stat.ARMOUR_CLASS], ['Ranged class', Stat.RANGED_CLASS], ['Ranged damage', Stat.RANGED_DAMAGE]] as const;

/** Who the player is and how they are, always in view. */
export function Me({ play, rules }: { play: Play; rules: Rules | undefined }) {
  const stats = play.stats?.value;
  const stat = (id: number) => stats?.get(id) ?? 0;
  const level = stat(Stat.LEVEL);
  const { gained, needed } = progress(level, stat(Stat.EXPERIENCE), rules?.levels ?? []);
  return (
    <section class="me panel" aria-label="Character">
      <strong>{play.self.value?.name ?? play.character}</strong>
      <small>{stats && <>Level {level} · </>}<span id="place">{play.place}</span></small>
      {stats && (
        <>
          <Bar label="Health" value={stat(Stat.HEALTH)} maximum={stat(Stat.MAX_HEALTH)} fill="health" />
          <Bar label="Mana" value={stat(Stat.MANA)} maximum={stat(Stat.MAX_MANA)} fill="mana" />
          <Bar label="Experience" value={gained} maximum={needed} fill="food" text={!level ? '' : needed ? `${Math.floor((gained / needed) * 100)} %` : 'Highest level'} />
        </>
      )}
    </section>
  );
}

/** How the others in the party are, always in view. */
export function Companions({ play, type }: { play: Having<'party'>; type: (text: string) => void }) {
  const { party: { others }, typing } = play;
  if (others.length === 0) return null;
  return (
    <section class="companions panel" aria-label="Your party">
      <ul>{others.map(({ name, health, mana }) => (
        <li key={name}>
          {typing ? <button class="link" title={`Write to ${name}`} onClick={() => type(typing.to(name))}>{name}</button> : name}
          <Bar label={`Health of ${name}`} value={health} maximum={100} fill="health" thin />
          <Bar label={`Mana of ${name}`} value={mana} maximum={100} fill="mana" thin />
        </li>
      ))}</ul>
    </section>
  );
}

export function CharacterWindow({ play, rules, close }: { play: Having<'stats'>; rules: Rules | undefined; close: () => void }) {
  const stats = play.stats.value;
  const rows = (all: readonly (readonly [string, number])[]) => all.map(([name, id]) => <div key={name}><dt>{name}</dt><dd>{stats.get(id) ?? '–'}</dd></div>);
  const speed = stats.get(Stat.WEAPON_SPEED);
  return (
    <Window title="Character" close={close}>
      <dl class="facts">{rows(ABILITIES)}</dl>
      <h3>Fighting</h3>
      <dl class="facts">
        {rows(FIGHTING)}
        {speed !== undefined && <div><dt>Time per swing</dt><dd>{speed.toFixed(2)} s</dd></div>}
      </dl>
      <h3>Protections</h3>
      <dl class="facts">
        {Array.from({ length: PROTECTIONS }, (_, at) => <div key={at}><dt>{rules?.protections[at] ?? at}</dt><dd>{stats.get(Stat.PROTECTION + at) ?? 0} %</dd></div>)}
      </dl>
      <h3>Experience</h3>
      <p>{(stats.get(Stat.EXPERIENCE) ?? 0).toLocaleString()} in all</p>
    </Window>
  );
}
