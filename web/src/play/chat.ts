/** The most bytes the server reads of a command. */
const MAXIMUM = 255;
/** Names of commands that players know and the server does not. */
const OTHERS: Readonly<Record<string, string>> = { shout: 'chat', s: 'say', t: 'tell', r: 'reply', p: 'gsay', g: 'guild', get: 'take' };

/** What typed text becomes: a command for the server, or why it cannot be sent. */
export function commandOf(typed: string): { readonly send: string } | { readonly refuse: string } | undefined {
  const text = typed.trim().replace(/\s+/g, ' ');
  if (text === '' || text === '/') return undefined;
  const [, name, rest] = /^\/(\S+)(.*)$/.exec(text) ?? [];
  const send = name === undefined ? `/say ${text}` : `/${Object.hasOwn(OTHERS, name) ? OTHERS[name] : name}${rest}`;
  return new TextEncoder().encode(send).length > MAXIMUM ? { refuse: 'That is too long to send.' } : { send };
}

/** The start of a private message to a player. */
export const tellTo = (name: string): string => `/tell ${/\s/.test(name) ? `"${name}"` : name} `;

export type Tab = 'all' | 'chat' | 'game';
/** Whether a kind of message belongs to a tab. This client's own notes, 0, and those for everyone, 1, belong to all. */
export const shows = (tab: Tab, kind: number): boolean => tab === 'all' || kind < 2 || (tab === 'chat') === (kind >= 3);
