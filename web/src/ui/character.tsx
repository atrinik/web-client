import { partOf, type Row } from '../play/condition.ts';
import { useEffect } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { clockOf, type Outside, type Today } from '../play/outside.ts';
import { has, type Having, type Play } from '../play/play.ts';
import { Bar, Window } from './parts.tsx';

/** The time and the date of the world, where it has a calendar. */
function Now({ outside }: { outside: Outside }) {
  const now = useSignal<Today | undefined>(undefined);
  useEffect(() => {
    const look = () => {
      const today = outside.today();
      // Another one only when it reads differently.
      if (!today || !now.peek() || clockOf(today) !== clockOf(now.peek()!) || today.day !== now.peek()!.day) now.value = today;
    };
    look();
    const timer = setInterval(look, 1000);
    return () => clearInterval(timer);
  }, [outside]);
  const today = now.value;
  return today ? <small id="today" title={`${today.day} ${today.month} of the year ${today.year}, ${today.season}`}><time>{clockOf(today)}</time> · {today.day} {today.month}</small> : null;
}

/** Who the player is and how they are, always in view. */
export function Me({ play }: { play: Play }) {
  const { condition } = play;
  return (
    <section class="me panel" aria-label="Character">
      <strong>{play.self.value?.name ?? play.character}</strong>
      <small>{condition && <>Level {condition.level} · </>}<span id="place">{play.place}</span></small>
      {has(play, 'outside') && <Now outside={play.outside} />}
      {condition && (
        <>
          <Bar label="Health" value={condition.health.now} maximum={condition.health.most} fill="health" />
          <Bar label="Mana" value={condition.mana.now} maximum={condition.mana.most} fill="mana" />
          <Bar label="Experience" value={condition.growth.gained} maximum={condition.growth.needed} fill="food" text={condition.level ? partOf(condition.growth) : ''} />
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

const Line = ({ name, value, growth }: Row) => (
  <div>
    <dt>{name}</dt><dd>{value}</dd>
    {growth && <Bar label={`Experience in ${name}`} value={growth.gained} maximum={growth.needed} fill="food" thin />}
  </div>
);

export function CharacterWindow({ play, close }: { play: Having<'condition'>; close: () => void }) {
  return (
    <Window title="Character" close={close}>
      {play.condition.sections().map(({ title, rows, isWide }) => (
        <section key={title} aria-label={title || 'Abilities'}>
          {title && <h3>{title}</h3>}
          <dl class={isWide ? 'facts wide' : 'facts'}>{rows.map((row) => <Line key={row.name} {...row} />)}</dl>
        </section>
      ))}
    </Window>
  );
}
