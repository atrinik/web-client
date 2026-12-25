/** What the page says for the reasons that the server gives. */
import { LoginRefused_Reason as Login, Refused_Reason as Reason } from '@atrinik/play-protocol';

/** So many seconds, in words. */
const lasting = (seconds: number): string => {
  const [count, what] = seconds > 120 ? [Math.ceil(seconds / 60), 'minute'] : [Math.max(1, seconds), 'second'];
  return count === 1 ? `a ${what}` : `${count} ${what}s`;
};
export const tooMany = (seconds: number): string => `Too many attempts. Try again in ${lasting(seconds)}.`;

/** What the player asked for. */
export type Wish = 'make' | 'name' | 'enter' | 'leave';
const FAILED: Readonly<Record<Wish, string>> = {
  make: 'The character could not be made.', name: 'The name could not be saved.',
  enter: 'This character cannot enter right now.', leave: 'You cannot leave right now.',
};
const REFUSED: Readonly<Partial<Record<Reason, string>>> = {
  [Reason.CANNOT_SAVE]: 'The server cannot save anything right now, so it lets nobody new in. Please try again later.',
  // The player wanted it.
  [Reason.STAYED]: '',
  [Reason.NAME_TAKEN]: 'Another character already has this name. Please choose another one.',
  [Reason.NAME_NOT_ALLOWED]: 'This name cannot be used here. Please choose another one.',
  [Reason.NAME_MISSING]: 'This character needs a name before it can enter.',
  [Reason.TOO_MANY_CHARACTERS]: 'This account has as many characters as it can have.',
};
/** Why something that the player asked for is not possible; nothing if they gave it up. */
export const refusal = (wish: Wish, reason: Reason, seconds: number): string => (reason === Reason.TOO_MANY_ATTEMPTS ? tooMany(seconds) : REFUSED[reason] ?? FAILED[wish]);

const LOGIN: Readonly<Partial<Record<Login, string>>> = {
  [Login.WRONG_NAME_OR_PASSWORD]: 'The name or the password is wrong.',
  [Login.WRONG_INVITE]: 'This invite code does not work. It may be mistyped, too old or used up.',
  [Login.NAME_TAKEN]: 'Another account already has this name. Please choose another one.',
  [Login.NAME_NOT_ALLOWED]: 'An account name has up to 32 letters, digits, spaces, hyphens, underscores and apostrophes, and begins and ends with a letter or digit.',
  [Login.PASSWORD_NOT_ALLOWED]: 'This password cannot be used. It needs at least 8 characters.',
  [Login.CANNOT_SAVE]: 'The server cannot save anything right now, so it makes no accounts. Please try again later.',
};
/** Why a login, or making an account, did not work. */
export const loginRefusal = (reason: Login, seconds: number, registers: boolean): string =>
  (reason === Login.TOO_MANY_ATTEMPTS ? tooMany(seconds) : LOGIN[reason] ?? (registers ? 'The account could not be made.' : 'The server refused the login.'));

export const NAMES = '4 to 20 letters, digits, spaces, hyphens and apostrophes. Everybody who meets you sees this name.';
export const BAD_NAME = 'A name has 4 to 20 letters from A to Z, digits, spaces, hyphens and apostrophes. It begins and ends with a letter or digit, without two spaces in a row.';
