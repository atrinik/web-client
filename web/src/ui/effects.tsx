import { useSignal } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import type { Library } from '../assets/library.ts';
import { brief, lasting, left } from '../play/effects.ts';
import type { Cooldown, Having, Play } from '../play/play.ts';
import { Icon } from './icon.tsx';
import { keyOf } from './parts.tsx';

/** For an effect without a picture of its own: a cracked heart. */
const Ailing = () => <svg class="ailing" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20C5 15 3 11.5 3 8.4A4.4 4.4 0 0 1 12 6.6a4.4 4.4 0 0 1 9 1.8C21 11.5 19 15 12 20zM12 6.6l-2.4 4 4 2.2-2.4 4" /></svg>;

/** A snowflake, and a boot in the snow. */
const SIGNS = {
  cold: <path d="M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17M9.5 3.8L12 6.3l2.5-2.5M9.5 20.2l2.5-2.5 2.5 2.5M3.6 10.3l3.4-.9-.9-3.4M20.4 13.7l-3.4.9.9 3.4M6.1 18l.9-3.4-3.4-.9M17.9 6l-.9 3.4 3.4.9" />,
  snow: <><path d="M8 3h6v8.5l5 2.2V17H8z" /><path d="M2 20.5c2-2.2 4-2.2 6 0s4 2.2 6 0 4-2.2 8 0" /></>,
};

/** What works on the player, with the time left. A click tells more. */
export function EffectsBar({ play, library }: { play: Having<'effects'>; library: Library | undefined }) {
  const effects = play.effects.now.value;
  const chosen = useSignal('');
  const now = useSignal(performance.now());
  const counts = effects.some(({ ends }) => ends !== undefined);
  useEffect(() => {
    if (!counts) return;
    const timer = setInterval(() => (now.value = performance.now()), 500);
    return () => clearInterval(timer);
  }, [counts]);
  const shown = effects.find(({ key }) => key === chosen.value);
  // Another of the same kind does not open by itself later.
  useEffect(() => { if (!shown) chosen.value = ''; }, [shown === undefined]);
  if (effects.length === 0) return null;
  // One that has just come is newer than the last look at the clock.
  const time = Math.max(now.value, performance.now());
  return (
    <section class="effects" aria-label="Effects">
      <div>
        {effects.map((effect) => {
          const seconds = left(effect, time);
          return (
            <button key={effect.key} class={effect.isHarmful ? 'slot bad' : 'slot'} aria-pressed={shown === effect} title={effect.text ? `${effect.name}: ${effect.text}` : effect.name}
              aria-label={effect.amount === undefined ? effect.name : `${effect.name}, ${effect.amount}`} onClick={() => (chosen.value = shown === effect ? '' : effect.key)}>
              {effect.sign ? <svg class={`sign ${effect.sign}`} viewBox="0 0 24 24" aria-hidden="true">{SIGNS[effect.sign]}</svg> : effect.face === undefined ? <Ailing /> : <Icon library={library} face={effect.face} size={32} />}
              {(effect.amount ?? seconds) !== undefined && <b aria-hidden="true">{effect.amount ?? brief(seconds!)}</b>}
            </button>
          );
        })}
      </div>
      {/* Always there, so that what appears inside is read out. */}
      <div role="status">
        {shown && (
          <div class="panel">
            <strong>{shown.name}</strong>
            {shown.text && <p>{shown.text}</p>}
            <small aria-live="off">{shown.state ?? lasting(left(shown, time))}</small>
          </div>
        )}
      </div>
    </section>
  );
}

function Shade({ since, seconds }: Cooldown) {
  const over = useSignal(false);
  // Only once: a running animation would jump if its delay changed.
  const { rest, style } = useMemo(() => {
    const gone = performance.now() - since;
    return { rest: seconds * 1000 - gone, style: `animation-duration:${seconds}s;animation-delay:${(-gone / 1000).toFixed(3)}s` };
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => (over.value = true), rest);
    return () => clearTimeout(timer);
  }, []);
  return over.value || rest <= 0 ? null : <i class="cooling" style={style} aria-hidden="true" />;
}

/** Covers a button until the player can act again. */
export function Cooling({ play }: { play: Play }) {
  const cooldown = play.cooldown?.value;
  return cooldown ? <Shade key={keyOf(cooldown)} {...cooldown} /> : null;
}
