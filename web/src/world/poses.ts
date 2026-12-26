/**
 * Which picture somebody who rests shows at a tick of the server. It only counts, and knows nothing of pictures or libraries. All of it is
 * in whole numbers, and it begins with what every page knows, so everybody sees the same, also who comes later. Another client that
 * is to show the same has to do it in the same order; the test has values to compare with.
 */

export type Build = 'man' | 'woman';
/** Somebody who sits, by the server's ticks: since when they go down, when they are down, and what is drawn now, with its fraction. The name is as the server sent it. */
export interface Posture { readonly name: string; readonly began: number; readonly seated: number; readonly tick: number }
/** An action and which of its pictures. */
export type Shot = readonly [action: string, at: number];
/** How many pictures an action has; nothing if there is no such action. */
export type Having = (action: string) => number | undefined;

/** 20 ticks are a second: 20 to 40 seconds between two changes, 1.2 for a change, or 1.8 between 2 and 3 of the man, and 3.2 for a breath. */
const [WAIT, MORE, TURN, LONG, BREATH] = [400, 400, 24, 36, 64];
/**
 * 1 cross-legged, 2 on the heels, 3 one knee up, 4 legs to the side and a hand on the ground, 5 legs to the other side and the hands
 * in the lap, 6 knees drawn up. `next` has those that a change can lead to, for which there are pictures.
 */
const POSES: Readonly<Record<Build, { readonly first: readonly number[]; readonly next: Readonly<Record<number, readonly number[]>> }>> = {
  man: { first: [1, 2, 3], next: { 1: [3], 2: [3], 3: [1, 2] } },
  woman: { first: [2, 4, 5, 6], next: { 2: [4, 5], 4: [2, 6], 5: [2], 6: [4] } },
};
/** The way down to a pose, and backwards up again: actions with their first picture and the one after the last. */
const WAYS: Readonly<Record<Build, Readonly<Record<number, readonly (readonly [action: string, from: number, to: number])[]>>>> = {
  man: { 1: [['sit_1', 0, 8]], 2: [['sit_2', 0, 8]], 3: [['sit_1', 0, 5], ['sit_1_3', 0, 3]] },
  woman: { 2: [['sit_2', 0, 8]], 4: [['sit_2', 0, 7], ['turn_2_4', 1, 4]], 5: [['sit_2', 0, 7], ['turn_2_5', 1, 4]], 6: [['sit_2', 0, 7], ['turn_2_4', 1, 3], ['turn_4_6', 0, 4]] },
};

/** 32 bits in, 32 bits out. */
export function mix(number: number): number {
  let n = Math.imul(number ^ (number >>> 16), 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
  return (n ^ (n >>> 16)) >>> 0;
}
/** FNV-1a over the bytes of the name. */
export function numberOf(name: string): number {
  let number = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(name)) number = Math.imul(number ^ byte, 0x01000193) >>> 0;
  return number;
}

/** How far the changes of somebody have been worked out, so that a long rest is not counted from its beginning each time. An empty one is right for everybody. */
export interface Course { of?: readonly [Build, name: string, began: number, seated: number]; seed: number; change: number; is: number; from: number; since: number }
export const newCourse = (): Course => ({ seed: 0, change: 0, is: 0, from: 0, since: 0 });

/** The pose at a tick, the one before, how far the change between them is, from 0 to 1, and which quarter of a breath it is. `course` goes on from the last call for this person. */
export function poseAt(build: Build, { name, began, seated, tick }: Posture, course = newCourse()): { readonly is: number; readonly from: number; readonly turning: number | undefined; readonly breath: number } {
  const [{ first, next }, now] = [POSES[build], Math.max(seated, Math.floor(tick))];
  const draw = (at: number) => mix((course.seed + at) >>> 0);
  const { of } = course;
  if (!of || of[0] !== build || of[1] !== name || of[2] !== began || of[3] !== seated || course.since > now) {
    Object.assign(course, { of: [build, name, began, seated], seed: mix(mix(numberOf(name)) ^ (began >>> 0)), change: 1, since: seated });
    course.is = course.from = first[draw(0) % first.length]!;
  }
  for (; ; course.change += 1) {
    const then = course.since + WAIT + (draw(2 * course.change - 1) % (MORE + 1));
    if (then > now) break;
    const ways = next[course.is]!;
    [course.from, course.is, course.since] = [course.is, ways[draw(2 * course.change) % ways.length]!, then];
  }
  const { is, from, since } = course;
  const long = build === 'man' && from + is === 5 ? LONG : TURN;
  return { is, from, turning: since > seated && now - since < long ? (now - since) / long : undefined, breath: Math.floor((((now - seated) % BREATH) * 4) / BREATH) };
}

/** Every picture on the way down to a pose. Files that know only one pose have that one; nothing if they know none. */
export function wayTo(build: Build, pose: number, have: Having): readonly Shot[] | undefined {
  const way = WAYS[build][pose]!;
  if (have(`rest_${pose}`) && way.every(([action, , to]) => (have(action) ?? 0) >= to)) return way.flatMap(([action, from, to]) => Array.from({ length: to - from }, (_, at) => [action, from + at] as const));
  const count = have('rest') && have('sit');
  return count ? Array.from({ length: count }, (_, at) => ['sit', at] as const) : undefined;
}

/** What somebody shows who is down. */
export function restAt(build: Build, posture: Posture, have: Having, course?: Course): Shot {
  const { is, from, turning, breath } = poseAt(build, posture, course);
  const rest = have(`rest_${is}`) ? `rest_${is}` : 'rest';
  if (turning !== undefined && rest !== 'rest') {
    const [there, back] = [`turn_${from}_${is}`, `turn_${is}_${from}`];
    const at = (action: string) => Math.floor(turning * have(action)!);
    if (have(there)) return [there, at(there)];
    if (have(back)) return [back, have(back)! - 1 - at(back)];
  }
  return [rest, breath % (have(rest) ?? 1)];
}

/** How much of the way down is done, in pictures. */
export const doneOf = ({ began, seated, tick }: Posture, pictures: number): number => (tick >= seated ? pictures : Math.max(0, ((tick - began) * pictures) / Math.max(1, seated - began)));
