import { useSignal } from '@preact/signals';
import type { App } from '../app.ts';
import type { Version } from '../net/version.ts';

export const reload = () => location.reload();

/** Says that there is a new version. Whoever plays decides when to load it. */
export function NewVersion({ app, version }: { app: App; version: Version }) {
  const later = useSignal(false);
  const playing = app.stage.value === 'game';
  // The notice of a lost connection says it too.
  const shows = version.outdated.value && !app.lost.value && !(playing && later.value);
  return (
    // Always there, so that what appears inside is read out.
    <div role="status">
      {shows && (
        <div class={playing ? 'update panel playing' : 'update panel'}>
          <span>A new version of the game is ready.{playing && ' After reloading you log in again.'}</span>
          <button onClick={reload}>Reload</button>
          {playing && <button onClick={() => (later.value = true)}>Later</button>}
        </div>
      )}
    </div>
  );
}
