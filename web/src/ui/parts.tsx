import type { ComponentChildren } from 'preact';

const keys = new WeakMap<object, number>();
let last = 0;
/** A key for a component that belongs to one object and starts afresh with another. */
export function keyOf(object: object): number {
  const key = keys.get(object) ?? ++last;
  keys.set(object, key);
  return key;
}

/** Leaves the arrow keys with the game after a click, but not when the focus came by the keyboard. */
export const letGo = ({ currentTarget }: { currentTarget: HTMLElement }): void => currentTarget.blur();

/** A filled bar with a label. */
export function Bar({ label, value, maximum, fill, text, thin = false }: {
  label: string; value: number; maximum: number; fill: string; text?: string; thin?: boolean;
}) {
  const part = maximum > 0 ? Math.max(0, Math.min(1, value / maximum)) : 0;
  return (
    <div class={thin ? 'bar thin' : 'bar'} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={maximum} aria-valuenow={value}
      style={`--part:${(part * 100).toFixed(1)}%;--fill:var(--${fill})`}>
      {!thin && <><span>{label}</span><span>{text ?? `${value} / ${maximum}`}</span></>}
    </div>
  );
}

/** A window; `above` and `below` stay in sight while the rest scrolls. */
export function Window({ title, close, above, below, kind = '', children }: { title: string; close?: () => void; above?: ComponentChildren; below?: ComponentChildren; kind?: string; children: ComponentChildren }) {
  return (
    <section class={`window${below ? ' long' : ''}${kind && ` ${kind}`}`} aria-label={title}>
      <header>
        <h2>{title}</h2>
        {close && <button class="close" aria-label={`Close ${title}`} onClick={close}>×</button>}
      </header>
      {above}
      <div class="body" tabIndex={0} onClick={letGo}>{children}</div>
      {below}
    </section>
  );
}
