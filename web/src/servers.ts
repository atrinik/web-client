import type { Part } from './server.ts';

/** The kinds of servers this client can play on. Only here may code for one of them be named, and only so that it loads by itself. */
const PARTS = {
  classic: () => import('./classic/index.ts').then(({ classic }) => classic()),
  atrinik: () => import('./atrinik/index.ts').then(({ atrinik }) => atrinik()),
} as const satisfies Record<string, () => Promise<Part>>;
export type Protocol = keyof typeof PARTS;

/** How players make an account. */
export interface SignUp {
  /** It takes a code from whoever runs the server. */
  readonly invite: boolean;
  readonly hint: string;
}
const SIGN_UP: Readonly<Record<Protocol, SignUp>> = {
  classic: { invite: false, hint: 'Account names have 4 to 16 letters and digits, passwords 6 to 20 characters.' },
  atrinik: {
    invite: true,
    hint: 'You get an invite code from whoever runs the server. The account name is only for logging in, and no other player sees it. A password has at least 8 characters.',
  },
};
export const signUp = (protocol: Protocol | undefined): SignUp | undefined => protocol && SIGN_UP[protocol];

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
