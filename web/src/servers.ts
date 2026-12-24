import type { Part } from './server.ts';

/** The kinds of servers this client can play on. Only here may code for one of them be named, and only so that it loads by itself. */
const PARTS = {
  classic: () => import('./classic/index.ts').then(({ classic }) => classic()),
} as const satisfies Record<string, () => Promise<Part>>;
export type Protocol = keyof typeof PARTS;

const loaded = new Map<Protocol, Promise<Part>>();

/** Loads what a kind of server needs, once. */
export function partFor(protocol: Protocol): Promise<Part> {
  let part = loaded.get(protocol);
  if (!part) {
    part = PARTS[protocol]().catch((error: unknown) => {
      console.error(error);
      loaded.delete(protocol);
      // After a new version was put up, the files of this one are gone.
      throw new Error('a part of the game could not be loaded. Reload the page');
    });
    loaded.set(protocol, part);
  }
  return part;
}
