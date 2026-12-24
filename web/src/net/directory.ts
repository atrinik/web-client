import type { Protocol } from '../servers.ts';

/** The public list of Classic servers. */
export const DIRECTORY = 'https://classic.meta.atrinik.org/index.json';
const SCHEMA = 'atrinik-classic-directory-v6';
const MAXIMUM_BYTES = 1024 * 1024;
const MAXIMUM_SERVERS = 1000;

export interface ServerEntry {
  readonly id: string;
  readonly name: string;
  readonly players: number;
  readonly version: string;
  readonly comment: string;
  readonly accessRequired: boolean;
  /** Which part of this client can play there. */
  readonly protocol: Protocol;
  /** Where this client reaches it; servers without one need the desktop client. */
  readonly address?: string;
}

/**
 * Web gateways by server ID, until servers can publish their own address.
 * Relative ones belong to the site that serves this page.
 */
export const GATEWAYS: Readonly<Record<string, { readonly name: string; readonly gateway: string }>> = {
  '1dd2b7c95abab3dd1a906bbeac502d5466f194b6a79ff6f097dbe831e236a83d': { name: 'Atrinik Official Server', gateway: '/v1/connect' },
};

const text = (value: unknown, maximum: number): string => (typeof value === 'string' ? value.slice(0, maximum) : '');

/** Reads the list. Entries that make no sense are left out; another format is an error. */
export function parseDirectory(data: unknown, now: number, gateways = GATEWAYS): ServerEntry[] {
  const list = data as { schema?: unknown; expiresAt?: unknown; servers?: unknown } | null;
  if (list?.schema !== SCHEMA || !Array.isArray(list.servers) || typeof list.expiresAt !== 'number') throw new Error('unknown server list format');
  if (list.expiresAt * 1000 < now) throw new Error('the server list is out of date');
  const servers = new Map<string, ServerEntry>();
  for (const entry of list.servers.slice(0, MAXIMUM_SERVERS) as (Record<string, unknown> | null)[]) {
    const id = entry?.['serverId'];
    const name = text(entry?.['name'], 100).trim();
    if (!entry || typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id) || name === '') continue;
    const players = entry['playersCount'];
    const gateway = Object.hasOwn(gateways, id) ? gateways[id]!.gateway : undefined;
    servers.set(id, {
      id, name,
      players: typeof players === 'number' && Number.isInteger(players) && players >= 0 ? players : 0,
      version: text(entry['version'], 40),
      comment: text(entry['textComment'], 500),
      accessRequired: entry['accessRequired'] === true,
      protocol: 'classic',
      ...(gateway !== undefined && { address: gateway }),
    });
  }
  // Those that can be played here come first.
  return [...servers.values()].sort((a, b) => Number(b.address !== undefined) - Number(a.address !== undefined) || b.players - a.players || a.name.localeCompare(b.name));
}

export async function loadDirectory(get: typeof fetch = fetch): Promise<ServerEntry[]> {
  const response = await get(DIRECTORY, { signal: AbortSignal.timeout(10_000), credentials: 'omit' });
  if (!response.ok) throw new Error(`the server list answered ${response.status}`);
  const body = await response.text();
  if (body.length > MAXIMUM_BYTES) throw new Error('the server list is too long');
  return parseDirectory(JSON.parse(body), Date.now());
}
