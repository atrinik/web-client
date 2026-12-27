import type { App } from '../app.ts';
import { calm, effects } from '../calm.ts';
import { adjustable, music } from '../music.ts';
import { jagged } from '../renderer.ts';
import { change, settings, ZOOMS, type Settings } from '../settings.ts';
import { slow } from '../slow.ts';
import { News } from './news.tsx';
import { Window } from './parts.tsx';

const SIZES = [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']] as const;
const DRAWING = [['auto', 'Automatic'], ['webgpu', 'WebGPU'], ['webgl2', 'WebGL 2']] as const;
const EFFECTS = [['all', 'All'], ['few', 'Fewer'], ['still', 'Without motion'], ['off', 'Off, with the old pictures']] as const;

const WEATHER = [['auto', 'As the effects'], ['all', 'All'], ['calm', 'Calm, without flashes'], ['off', 'Off']] as const;

function Choice<K extends 'textSize' | 'drawing' | 'effects' | 'weather'>({ name, label, options }: { name: K; label: string; options: readonly (readonly [Settings[K], string])[] }) {
  return (
    <label>{label}
      <select value={settings.value[name]} onChange={(event) => change({ [name]: event.currentTarget.value })}>
        {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </label>
  );
}

/** Whoever turns it off and on again has it back after drawing was too slow or failed. */
function SmoothChoice() {
  const on = settings.value.smooth;
  const problem = jagged.value ? 'This browser cannot draw them.'
    : slow.given.value.has('smooth') ? 'Off for this visit, because drawing was too slow or failed. Untick and tick it to try again.' : '';
  return (
    <>
      <label class="check"><input type="checkbox" checked={on} onChange={(event) => { change({ smooth: event.currentTarget.checked }); slow.chosen('smooth'); }} /> Smooth edges</label>
      {on && problem && <p class="quiet" role="status">{problem}</p>}
    </>
  );
}

function EffectsChoice() {
  const wanted = settings.value.effects;
  const why = effects.value === wanted ? '' : calm.value ? 'Shown without motion, because your system asks for less of it.' : 'Fewer for this visit, because drawing was too slow or failed.';
  return (
    <>
      <Choice name="effects" label="Effects of spells and fights" options={EFFECTS} />
      {why && <p class="quiet" role="status">{why}</p>}
    </>
  );
}

/** Only where the server tells the weather. */
function WeatherChoice() {
  const { weather: wanted, sounds, loudness } = settings.value;
  const isStill = calm.value || effects.value === 'still';
  return (
    <>
      <Choice name="weather" label="Rain, snow and fog" options={WEATHER} />
      {isStill && wanted !== 'off' && <p class="quiet" role="status">{calm.value ? 'Not shown, because your system asks for less motion.' : 'Not shown while effects are without motion.'}</p>}
      <label class="check"><input type="checkbox" checked={sounds} onChange={(event) => change({ sounds: event.currentTarget.checked })} /> Sounds of the weather</label>
      {sounds && (
        <label>Weather volume
          <input type="range" min={0} max={100} step={5} value={loudness} onInput={(event) => change({ loudness: Number(event.currentTarget.value) })} />
        </label>
      )}
    </>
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
        <SmoothChoice />
        <EffectsChoice />
        {app.play.value?.outside?.today() && <WeatherChoice />}
        <MusicChoice />
        <label class="check"><input type="checkbox" checked={reconnect} onChange={(event) => change({ reconnect: event.currentTarget.checked })} /> Reconnect by itself</label>
        {/* Leaving may take a while, and on a phone this window would cover the way back. */}
        {app.lists && <button onClick={() => { close(); void app.changeCharacter(); }}>Change character</button>}
        <button onClick={() => app.leave()}>Log out</button>
        <News />
      </div>
    </Window>
  );
}
