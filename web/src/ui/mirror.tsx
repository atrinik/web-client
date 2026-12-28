import { useSignal, type Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { Look } from '../assets/figures.ts';
import type { Area, Dyeing, Model, Somebody, Tint } from '../play/dyeing.ts';
import type { WorldView } from '../play/play.ts';

/** What draws the figures. */
export interface Drawn { readonly view?: Pick<WorldView, 'pose'> | undefined }

/** Hears what a figure really looks like once it is drawn. */
export type Seen = (model: Model, look: Look) => void;

/** People face the viewer first. */
export const FRONT = 4;
const SIDES = 8;
/** How long an area shows that was chosen by a finger, which cannot rest on it. */
const SHOW_MS = 3000;

/** A spot of colour. Its name stands beside it, or above all of them. */
export const Spot = ({ color }: Pick<Tint, 'color'>) => <i class={color ? 'spot' : 'spot none'} style={color && `background:${color}`} aria-hidden="true" />;

/** Somebody as the world draws them, larger. */
export function Portrait({ play: { view }, model, facing, kind = '', seen }: { play: Drawn; model: Model; facing: number; kind?: string; /** Always the same function. */ seen?: Seen | undefined }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => view?.pose?.(canvas.current!, model, facing, seen && ((look) => seen(model, look))), [view, model, facing, seen]);
  return <canvas ref={canvas} class={kind} width={80} height={104} aria-hidden="true" />;
}

/** Anybody as the world shows them, over what is there until their picture is. */
export function Likeness({ view, who, facing }: { view: NonNullable<Drawn['view']>; who: Somebody; facing: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => view.pose?.(canvas.current!, who, facing), [view, who, facing]);
  return <canvas ref={canvas} width={80} height={104} aria-hidden="true" />;
}

/** Turns the figures. */
export function Turn({ facing, children }: { facing: Signal<number>; children?: ComponentChildren }) {
  const turn = (by: number) => (facing.value = ((facing.value - 1 + by + SIDES) % SIDES) + 1);
  return (
    <div class="row turn">
      <button type="button" aria-label="Turn left" title="Turn left" onClick={() => turn(1)}>↺</button>
      <span class="quiet">Turn</span>
      <button type="button" aria-label="Turn right" title="Turn right" onClick={() => turn(-1)}>↻</button>
      {children}
    </div>
  );
}

/** The player now and with something else, side by side. A frame stays empty while its figure is not known. `lit` is the same as now, but with an area that stands out while the player points at it. */
export function Mirror({ play, now, then, caption, lit, facing, seen, children }: { play: Drawn; now: Model | undefined; then: Model | undefined; caption: string; lit?: { readonly area: number; readonly model: Model } | undefined; facing: Signal<number>; seen?: Seen; children?: ComponentChildren }) {
  return (
    <div class="mirror">
      <figure>
        <div>
          {now && <Portrait play={play} model={now} facing={facing.value} />}
          {lit && <Portrait key={lit.area} play={play} model={lit.model} facing={facing.value} kind="lit" />}
        </div>
        <figcaption>Now</figcaption>
      </figure>
      <figure>
        <div>{then && <Portrait play={play} model={then} facing={facing.value} seen={seen} />}</div>
        <figcaption>{caption}</figcaption>
      </figure>
      <Turn facing={facing}>{children}</Turn>
    </div>
  );
}

/** Which area stands out on the figure, and what sets it, for a moment only after a finger. */
export function useShown() {
  const shown = useSignal<number | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = (number: number | undefined, moment = false) => {
    clearTimeout(timer.current);
    shown.value = number;
    if (moment) timer.current = setTimeout(() => (shown.value = undefined), SHOW_MS);
  };
  return [shown.value, show] as const;
}

/** The parts of the thing. The one under the pointer or in focus stands out on the figure. */
export function Areas({ dyeing, areas, show }: { dyeing: Pick<Dyeing, 'area' | 'useArea'>; areas: readonly Area[]; show: (number: number | undefined, moment?: boolean) => void }) {
  const byFinger = useRef(false);
  return (
    <ul class="areas" role="group" aria-label="Which part">
      {areas.map(({ number, tint, why }) => (
        <li key={number}>
          <button aria-pressed={dyeing.area?.number === number} aria-disabled={why !== ''}
            onPointerEnter={(event) => { if (event.pointerType !== 'touch') show(number); }} onPointerLeave={(event) => { if (event.pointerType !== 'touch') show(undefined); }}
            onFocus={() => show(number)} onBlur={() => show(undefined)}
            onPointerDown={({ pointerType }) => (byFinger.current = pointerType === 'touch')} onKeyDown={() => (byFinger.current = false)}
            onClick={() => {
              show(number, byFinger.current);
              if (why === '') dyeing.useArea(number);
            }}>
            <Spot color={tint.color} /><span>Part {number}<small>{tint.name}{why && `, ${why}`}</small></span>
          </button>
        </li>
      ))}
    </ul>
  );
}
