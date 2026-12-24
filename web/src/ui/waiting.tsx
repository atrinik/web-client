import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { App } from '../app.ts';

/** Counts down until a character has left the world, which the player can call off. */
export function Waiting({ app }: { app: App }) {
  const waiting = app.waiting.value;
  const now = useSignal(0);
  useEffect(() => {
    if (!waiting) return;
    now.value = app.now();
    const timer = setInterval(() => (now.value = app.now()), 250);
    return () => clearInterval(timer);
  }, [waiting]);
  const seconds = waiting && Math.max(0, Math.ceil((waiting.until - Math.max(now.value, app.now())) / 1000));
  return (
    // Always there, so that what appears inside is read out. The seconds are not, or they would be all one hears.
    <div class="spoken" role="status">
      {waiting && (
        <div class="hint panel">
          <span>{waiting.entering ? 'Your other character was attacked a moment ago and cannot leave the world at once.' : 'You were attacked a moment ago, so you cannot leave at once.'}
            {' '}<span role="timer" aria-live="off">{seconds === 0 ? 'Any moment now…' : seconds === 1 ? '1 second left.' : `${seconds} seconds left.`}</span></span>
          <button onClick={() => app.stay()}>{waiting.entering ? 'Do not wait' : 'Stay'}</button>
        </div>
      )}
    </div>
  );
}

/** Tells for as long as the server cannot save. */
export function Failing({ app }: { app: App }) {
  return (
    <div class="spoken" role="status">
      {app.failing.value && <p class="failing panel">{app.stage.value === 'game' ? 'The server cannot save right now. What you do could be lost.' : 'The server cannot save right now, so nobody new can enter.'}</p>}
    </div>
  );
}
