import type { App } from '../app.ts';
import { adjustable, music } from '../music.ts';
import { change, settings, ZOOMS, type Settings } from '../settings.ts';
import { News } from './news.tsx';
import { Window } from './parts.tsx';

const SIZES = [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']] as const;
const DRAWING = [['auto', 'Automatic'], ['webgpu', 'WebGPU'], ['webgl2', 'WebGL 2']] as const;

function Choice<K extends 'textSize' | 'drawing'>({ name, label, options }: { name: K; label: string; options: readonly (readonly [Settings[K], string])[] }) {
  return (
    <label>{label}
      <select value={settings.value[name]} onChange={(event) => change({ [name]: event.currentTarget.value })}>
        {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </label>
  );
}

/** Off until the player turns it on. */
function MusicChoice() {
  const { music: on, volume } = settings.value;
  const playing = music.playing.value;
  return (
    <>
      <label class="check"><input type="checkbox" checked={on} onChange={(event) => change({ music: event.currentTarget.checked })} /> Music</label>
      {on && (
        <>
          {adjustable() && (
            <label>Music volume
              <input type="range" min={0} max={100} step={5} value={volume} onInput={(event) => change({ volume: Number(event.currentTarget.value) })} />
            </label>
          )}
          <p class="quiet credit" role="status">{playing ? <>{playing.title}. {playing.by}</>
            : music.problem.value || 'Nothing plays in this place. Only music that may be shared is included.'}</p>
        </>
      )}
    </>
  );
}

export function SettingsWindow({ app, close }: { app: App; close: () => void }) {
  const { zoom, reconnect } = settings.value;
  return (
    <Window title="Settings" close={close}>
      <div class="settings">
        <label>World size
          <input type="range" min={1} max={ZOOMS.at(-1)} step={1} value={zoom} onInput={(event) => change({ zoom: Number(event.currentTarget.value) as Settings['zoom'] })} />
        </label>
        <Choice name="textSize" label="Text size" options={SIZES} />
        <Choice name="drawing" label="Drawing (from the next time you enter)" options={DRAWING} />
        <MusicChoice />
        <label class="check"><input type="checkbox" checked={reconnect} onChange={(event) => change({ reconnect: event.currentTarget.checked })} /> Reconnect by itself</label>
        {/* Leaving may take a while, and on a phone this window would cover the way back. */}
        {app.connection?.lists && <button onClick={() => { close(); void app.changeCharacter(); }}>Change character</button>}
        <button onClick={() => app.leave()}>Log out</button>
        <News />
      </div>
    </Window>
  );
}
