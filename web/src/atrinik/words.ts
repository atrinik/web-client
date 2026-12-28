/** What the page says for the reasons that the server gives, and of whoever has called the weather. */
import { LoginRefused_Reason as Login, Refused_Reason as Reason, WeatherCalled_Call as Call } from '@atrinik/play-protocol';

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
  [Reason.LOOK_NOT_OFFERED]: 'Something of this look cannot be chosen any more. Choose again, or go by the name.',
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

/** What the player wanted with an item. */
export type Errand = 'take' | 'takeAll' | 'drop' | 'put' | 'wear' | 'takeOff' | 'bag' | 'use' | 'read' | 'examine' | 'open' | 'close' | 'dye';
const DID_NOT: Readonly<Record<Errand, string>> = {
  take: 'You cannot take that.', takeAll: 'You cannot take any of that.', drop: 'You cannot drop that here.', put: 'You cannot put that there.', wear: 'You cannot put that on.',
  takeOff: 'You cannot take that off.', bag: 'This bag cannot go there.', use: 'You cannot use that.', read: 'You cannot read that.', examine: 'There is nothing to learn about that.',
  open: 'You cannot open that.', close: '', dye: 'You cannot dye that now.',
};

/** Why somebody cannot be the target. */
export const targetRefusal = (reason: Reason): string => (reason === Reason.WRONG_TARGET ? 'You cannot attack them.' : reason === Reason.NO_TARGET ? 'There is nobody to attack.' : 'That is not possible right now.');

/** Why nothing was shot, or a spell not cast; nothing if the player has done something else instead. `spell` is its name. */
export function shotRefusal(reason: Reason, spell: string | undefined): string {
  switch (reason) {
    case Reason.INTERRUPTED: return '';
    case Reason.GONE: return spell === undefined ? 'They are not here any more.' : `You cannot cast ${spell} at them any more.`;
    case Reason.NO_TARGET: return 'You have no target.';
    case Reason.WRONG_TARGET: return spell === undefined ? 'You cannot shoot at them.' : `You cannot cast ${spell} at them.`;
    case Reason.OUT_OF_REACH: return 'They are too far away.';
    case Reason.TOO_LITTLE_MANA: return `You do not have enough mana for ${spell ?? 'that'}.`;
    case Reason.NOTHING_TO_SHOOT: return 'You have nothing ready to shoot or throw. Get a bow, a wand or something to throw ready first.';
    // The server does not tell which: a wand can be empty, too.
    case Reason.NO_AMMUNITION: return 'There is nothing left to shoot with it.';
    default: return spell === undefined ? 'You cannot shoot here.' : `You cannot cast ${spell} here.`;
  }
}

/** Why somebody does not talk. */
export function talkRefusal(reason: Reason, name: string): string {
  switch (reason) {
    case Reason.OUT_OF_REACH: return `You are too far away from ${name} to talk.`;
    case Reason.GONE: return `${name} is not here any more.`;
    case Reason.NOTHING_TO_SAY: return `${name} has nothing to say to you.`;
    default: return `${name} cannot talk to you now.`;
  }
}
/** Why an answer does not count. The server does not say what is missing. */
export const answerRefusal = (reason: Reason): string => (reason === Reason.GONE ? '' : 'That is not possible right now. Perhaps you lack something for it.');

/** What the player wants from a trader. */
export type Bargain = 'buy' | 'learn' | 'serve' | 'sell';
/** Why nothing came of it. `what` names what it was about. */
export function dealRefusal(bargain: Bargain, reason: Reason, what: string): string {
  switch (reason) {
    case Reason.LOOK_NOT_OFFERED: return 'Something of this look is not to be had any more, so nothing has happened.';
    case Reason.SAME_LOOK: return 'You look like that already, so it costs you nothing.';
    case Reason.PRICE_CHANGED: return 'The price has just changed, so nothing has happened. Look at the new one first.';
    case Reason.SOLD_OUT: return 'There are not so many left.';
    case Reason.TOO_LITTLE_MONEY: return 'You do not have enough money.';
    case Reason.MISSING_ITEMS: return 'You do not have everything that this costs.';
    case Reason.TOO_HEAVY: return `That would be too heavy for you: ${what}.`;
    case Reason.TOO_MANY_ITEMS: return 'You carry too many different things. Sell or drop some first.';
    case Reason.ALREADY_KNOWN: return `You know ${what} already.`;
    case Reason.LEVEL_TOO_LOW: return `Your level is too low for ${what}.`;
    case Reason.GONE: return bargain === 'sell' ? 'You do not have that any more.' : 'That is not to be had any more.';
    // No more than that: a reason could tell what the player does not know about it.
    case Reason.NOT_TAKEN: return bargain === 'sell' ? `You cannot sell ${what} here.` : `That cannot be done with ${what}.`;
    default: return bargain === 'learn' ? `You cannot learn ${what} now.` : bargain === 'serve' ? 'You do not need that now, so it costs you nothing.' : 'That is not possible right now.';
  }
}

/** Rounded up, so that nobody who waits as long as it says is too early again. */
const skyRests = (seconds: number): string => {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return `The sky needs rest. Try again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`;
};
/** Who has called the weather; nothing for a call that this page does not know. */
export function callOf(by: string, call: Call): string {
  switch (call) {
    case Call.RAIN: return `${by} has called the rain.`;
    case Call.SNOW: return `${by} has called the snow.`;
    case Call.CLEAR: return `${by} has cleared the sky.`;
    default: return '';
  }
}

/** Why something with an item is not possible. `what` is its name, or for a bag that of the group, and `seconds` how long to wait if the server says so. */
export function itemRefusal(errand: Errand, reason: Reason, what: string, seconds = 0): string {
  if (errand === 'dye') switch (reason) {
    case Reason.GONE: return `The pot or the ${what} is not as it was any more, so nothing has happened. Look at it again first.`;
    case Reason.CANNOT_USE: return 'That is not a pot of dye.';
    case Reason.CANNOT_DYE: return `This part of the ${what} does not take this dye.`;
    case Reason.SAME_DYE: return `This part of the ${what} has this dye already.`;
    case Reason.TOO_MANY_ITEMS: return 'You carry too many different things, and a dyed one is another. Drop some first.';
    default: return DID_NOT.dye;
  }
  switch (reason) {
    case Reason.GONE: return errand === 'drop' && what === 'money' ? 'You do not have that much money.' : 'It is not there any more.';
    case Reason.OUT_OF_REACH: return `You cannot reach the ${what} from here. Go closer first.`;
    case Reason.TOO_HEAVY: return errand === 'takeAll' ? 'All of that is too heavy for you.' : `The ${what} would be too heavy for you. If there are several, take fewer at a time.`;
    case Reason.TOO_MANY_ITEMS: return 'You carry too many different things. Drop some first.';
    case Reason.CANNOT_DROP: return `The ${what} cannot be dropped here.`;
    case Reason.TOO_WET: return `The ${what} does not burn in this rain. Light it under a roof.`;
    case Reason.CANNOT_WEAR: return `The ${what} cannot be worn there.`;
    case Reason.LEVEL_TOO_LOW: return `Your level is too low for the ${what}.`;
    case Reason.NOT_PIERCED: return `The ${what} needs a hole there first. A jeweller can make one.`;
    case Reason.CURSED: return `A curse keeps you from taking off the ${what}.`;
    case Reason.NO_BAG_SLOT: return `There is no free place for a bag with your ${what}. Take the one there out first.`;
    case Reason.NOT_FOR_GROUP: return `This bag is not made for ${what}.`;
    // Of a scroll whose spell flies.
    case Reason.NO_TARGET: return `The ${what} cannot be used without a target. Choose an enemy first.`;
    case Reason.WRONG_TARGET: return `The ${what} cannot be used on them. Choose an enemy first.`;
    case Reason.WEATHER_CALLED: return skyRests(seconds);
    case Reason.NO_WEATHER_HERE: return 'Nothing happens. It only works under the open sky, outside of towns.';
    case Reason.CANNOT_USE: return `Nothing comes of using the ${what} now.`;
    case Reason.LOCKED: return `The ${what} is locked, and you do not have the right key.`;
    case Reason.TRAPPED: return `There was a trap on the ${what}! It has gone off. You can open it now.`;
    case Reason.NOT_YOURS: return `Somebody else may take the ${what} first. Wait a little.`;
    case Reason.CANNOT_PUT: return `There is no room there for the ${what}, or it has to stay with you.`;
    // What belongs to the place says so only when somebody tries.
    case Reason.NOT_POSSIBLE: return errand === 'use' ? `You cannot use the ${what} just now.` : errand === 'take' ? `The ${what} cannot be taken from here, only looked at.` : errand === 'takeAll' ? 'Nothing here can be taken, only looked at.' : DID_NOT[errand];
    default: return DID_NOT[errand];
  }
}
