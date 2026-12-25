/** Text with the game's markup, as a tree. docs/wire/play.md section 6 lists the tags. */
export type Node = string | Tag;
export interface Tag { readonly name: string; readonly value: string; readonly children: readonly Node[] }

const COLORS: Readonly<Record<string, string>> = {
  green: '#7fd07a', yellow: '#ffe066', red: '#ff7a70', blue: '#8fb8ff', white: '#ffffff', orange: '#ffb454', purple: '#d59cff',
  gray: '#b0b6bd', brown: '#c89a6a', black: '#8a8f96', pink: '#ff9ecb', cyan: '#6fe3e8',
};
/** A colour of the game, by its name or as six digits after `#`; undefined for anything else. */
export const colorOf = (color: string): string | undefined => (Object.hasOwn(COLORS, color) ? COLORS[color] : /^#[0-9a-f]{6}$/i.test(color) ? color : undefined);

/** Tags that stand alone. */
const VOID: ReadonlySet<string> = new Set(['p', 'x', 'y', 'img', 'icon', 'obj', 'bar', 'border']);
const PAIRED: ReadonlySet<string> = new Set([
  'b', 'i', 'u', 'title', 'c', 'o', 'font', 'size', 'a', 'center', 'hcenter', 'padding', 'book',
  'green', 'yellow', 'red', 'blue', 'white', 'orange', 'purple', 'gray', 'brown', 'black', 'pink', 'cyan',
]);
/** Deeper tags are left out, though not their text. */
const DEEPEST = 32;
const NEXT = /\[\]|&lsqb;|&rsqb;|\[(\/?)([a-z_]+)(?:=([^[\]]*))?\]/g;

/** Reads markup. Wrong, unknown and unclosed tags are forgiven; text is never lost. */
export function parseMarkup(text: string): readonly Node[] {
  const root: Node[] = [];
  const open: { name: string; children: Node[] }[] = [{ name: '', children: root }];
  const add = (node: Node) => {
    const { children } = open.at(-1)!;
    const last = children.at(-1);
    if (typeof node === 'string' && typeof last === 'string') children[children.length - 1] = last + node;
    else if (node !== '') children.push(node);
  };
  let at = 0;
  for (const match of text.matchAll(NEXT)) {
    add(text.slice(at, match.index));
    at = match.index + match[0].length;
    const [whole, slash, name, value = ''] = match;
    if (whole === '[]' || whole === '&lsqb;') add('[');
    else if (whole === '&rsqb;') add(']');
    else if (slash) {
      const from = open.findLastIndex((tag) => tag.name === name);
      if (from > 0) open.length = from;
    } else if (VOID.has(name!)) add({ name: name!, value, children: [] });
    else if (PAIRED.has(name!) && open.length <= DEEPEST) {
      const children: Node[] = [];
      add({ name: name!, value, children });
      open.push({ name: name!, children });
    }
  }
  add(text.slice(at));
  return root;
}

/** The text alone. */
export function plainText(nodes: readonly Node[]): string {
  return nodes.map((node) => (typeof node === 'string' ? node : plainText(node.children))).join('');
}

export const plain = (text: string): string => plainText(parseMarkup(text)).trim();

/** What a link does. */
export type Link =
  | { readonly kind: 'say'; readonly text: string }
  | { readonly kind: 'close'; readonly text: string }
  | { readonly kind: 'help'; readonly topic: string }
  | { readonly kind: 'web'; readonly url: string }
  | { readonly kind: 'player'; readonly name: string };

/** Reads `[a=ACTION:DESTINATION]`; undefined for what this client does not know or allow. */
export function parseLink({ value, children }: Tag): Link | undefined {
  const text = plainText(children).trim();
  if (value === '#charname') return text === '' ? undefined : { kind: 'player', name: text };
  const colon = value.indexOf(':');
  const [action, destination] = colon < 0 ? [value, ''] : [value.slice(0, colon), value.slice(colon + 1)];
  if (action === '') return { kind: 'say', text: destination || text };
  if (action === 'close') return { kind: 'close', text: destination };
  if (action === 'help') return { kind: 'help', topic: destination || text };
  if (action === 'url') {
    const url = URL.parse(destination || text);
    return url && (url.protocol === 'http:' || url.protocol === 'https:') ? { kind: 'web', url: url.href } : undefined;
  }
  return undefined;
}
