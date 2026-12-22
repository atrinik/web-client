import type { ComponentChildren } from 'preact';
import type { Library } from '../assets/library.ts';
import { parseLink, parseMarkup, type Link, type Node, type Tag } from '../play/markup.ts';
import { Icon } from './icon.tsx';

const COLORS: Readonly<Record<string, string>> = {
  green: '#7fd07a', yellow: '#ffe066', red: '#ff7a70', blue: '#8fb8ff', white: '#fff', orange: '#ffb454', purple: '#d59cff',
  gray: '#b0b6bd', brown: '#c89a6a', black: '#8a8f96', pink: '#ff9ecb', cyan: '#6fe3e8',
};
const FONTS: Readonly<Record<string, string>> = { serif: 'Georgia, "Noto Serif", serif', mono: 'ui-monospace, "Noto Sans Mono", monospace', pecita: '"Segoe Script", "Comic Sans MS", cursive' };

export interface RichContext {
  /** Whether this place can do what a link asks. */
  follows(link: Link): boolean;
  follow(link: Link): void;
  readonly library?: Library | undefined;
  /** The picture of an item that a text shows by its number. */
  object?(id: number): number | undefined;
}

/** A size from the game's own scale, kept readable. */
function sized(value: string): string | undefined {
  const size = Number(value);
  if (!/^[+-]?\d+$/.test(value) || !Number.isFinite(size)) return undefined;
  const scale = /^[+-]/.test(value) ? 1 + size / 12 : size / 12;
  return `font-size:${Math.max(0.85, Math.min(1.7, scale)).toFixed(2)}em`;
}

function render(tag: Tag, context: RichContext): ComponentChildren {
  const { name, value, children } = tag;
  const inside = nodes(children, context);
  if (Object.hasOwn(COLORS, name)) return <span style={`color:${COLORS[name]}`}>{inside}</span>;
  switch (name) {
    case 'b': return <b>{inside}</b>;
    case 'i': return <i>{inside}</i>;
    case 'u': return <u>{inside}</u>;
    case 'title': return <strong class="title">{inside}</strong>;
    case 'center': return <span class="centred">{inside}</span>;
    case 'padding': return <span class="padded">{inside}</span>;
    case 'c': return /^#[0-9a-f]{6}$/i.test(value) ? <span style={`color:${value}`}>{inside}</span> : inside;
    case 'size': return <span style={sized(value)}>{inside}</span>;
    case 'font': {
      const [family = '', size = ''] = value.split(' ');
      return <span style={`${Object.hasOwn(FONTS, family) ? `font-family:${FONTS[family]};` : ''}${sized(size) ?? ''}`}>{inside}</span>;
    }
    case 'p': return <br />;
    case 'book': return null;
    case 'icon': case 'obj': {
      const [what = ''] = value.split(' ');
      const face = name === 'icon' ? context.library?.number(what) : context.object?.(Number(what));
      return <Icon library={context.library} face={face} size={46} />;
    }
    case 'a': {
      const link = parseLink(tag);
      if (link === undefined) return inside;
      if (link.kind === 'web') return <a href={link.url} target="_blank" rel="noopener noreferrer">{inside}</a>;
      if (!context.follows(link)) return inside;
      return <button type="button" class="link" onClick={() => context.follow(link)}>{inside}</button>;
    }
    default: return inside;
  }
}

const nodes = (all: readonly Node[], context: RichContext): ComponentChildren =>
  all.map((node, at) => (typeof node === 'string' ? node : <Fragmented key={at} tag={node} context={context} />));

function Fragmented({ tag, context }: { tag: Tag; context: RichContext }) { return <>{render(tag, context)}</>; }

/** Text of the game with its markup. */
export function Rich({ text, context }: { text: string; context: RichContext }) {
  return <>{nodes(parseMarkup(text), context)}</>;
}
