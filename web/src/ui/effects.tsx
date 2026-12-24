import { useSignal } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import type { Library } from '../assets/library.ts';
import { brief, harmful, lasting, left } from '../play/effects.ts';
import type { Cooldown } from '../classic/play/firing.ts';
import type { Play } from '../classic/play/play.ts';
import { Icon } from './icon.tsx';
import { keyOf } from './parts.tsx';

/** What works on the player, with the time left. A click tells more. */
export function EffectsBar({ play, library }: { play: Play; library: Library | undefined }) {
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
            <button key={effect.key} class={harmful(effect) ? 'slot bad' : 'slot'} aria-pressed={shown === effect} title={effect.text ? `${effect.name}: ${effect.text}` : effect.name}
              aria-label={effect.name} onClick={() => (chosen.value = shown === effect ? '' : effect.key)}>
              <Icon library={library} face={effect.face} size={32} />
              {seconds !== undefined && <b aria-hidden="true">{brief(seconds)}</b>}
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
            <small aria-live="off">{lasting(left(shown, time))}</small>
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
  const cooldown = play.cooldown.value;
  return cooldown ? <Shade key={keyOf(cooldown)} {...cooldown} /> : null;
}
