import type { App } from '../app.ts';
import { change, settings, ZOOMS, type Settings } from '../settings.ts';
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
        <label class="check"><input type="checkbox" checked={reconnect} onChange={(event) => change({ reconnect: event.currentTarget.checked })} /> Reconnect by itself</label>
        <button onClick={() => void app.changeCharacter()}>Change character</button>
        <button onClick={() => app.leave()}>Log out</button>
      </div>
    </Window>
  );
}
