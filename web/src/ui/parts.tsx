import type { ComponentChildren } from 'preact';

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

export function Window({ title, close, children }: { title: string; close?: () => void; children: ComponentChildren }) {
  return (
    <section class="window" aria-label={title}>
      <header>
        <h2>{title}</h2>
        {close && <button class="close" aria-label={`Close ${title}`} onClick={close}>×</button>}
      </header>
      <div class="body" tabIndex={0} onClick={letGo}>{children}</div>
    </section>
  );
}
