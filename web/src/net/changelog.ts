export type Kind = 'new' | 'better' | 'fixed' | 'undone';

/** Something that changed for players. */
export interface Change {
  /** The version that brought it, or '' if it has none yet. */
  readonly release: string;
  /** Such as 2026-12-23. */
  readonly date: string;
  readonly kind: Kind;
  readonly text: string;
}

/** What `tools/history.ts` puts beside the page. */
export interface Changelog {
  readonly version: string;
  /** The newest first. */
  readonly changes: readonly Change[];
}

export const KINDS: readonly (readonly [Kind, string])[] = [['new', 'New'], ['better', 'Better'], ['fixed', 'Fixed'], ['undone', 'Taken back']];

export interface Day {
  readonly date: string;
  /** The versions of that day, the newest first. */
  readonly releases: readonly string[];
  readonly parts: readonly { readonly title: string; readonly texts: readonly string[] }[];
}

/** Several versions can come on one day, most with a single change, so the list goes by day. */
export function days(changes: readonly Change[]): readonly Day[] {
  const dates = [...new Set(changes.map(({ date }) => date))];
  return dates.map((date) => ({ date, all: changes.filter((change) => change.date === date) })).map(({ date, all }) => ({
    date,
    releases: [...new Set(all.map(({ release }) => release).filter(Boolean))],
    parts: KINDS.map(([kind, title]) => ({ title, texts: all.filter((change) => change.kind === kind).map(({ text }) => text) })).filter(({ texts }) => texts.length > 0),
  }));
}

/** The list of the version that the site has now, which can be newer than this page. */
export async function loadChangelog(): Promise<Changelog> {
  const response = await fetch('/changelog.json', { cache: 'no-cache', signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`the site answered ${response.status}`);
  const { version, changes } = await response.json() as Partial<Changelog>;
  if (typeof version !== 'string' || !Array.isArray(changes)) throw new Error('not a changelog');
  return { version, changes };
}
