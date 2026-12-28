import type { Body } from './figures.ts';

/** How a body sits. The poses have numbers: 1 cross-legged, 2 on the heels, 3 one knee up, 4 legs to one side, 5 to the other, 6 knees drawn up. */
export interface Sits {
  /** How much lower the head is then, in art pixels. */
  readonly lower: number;
  /** The poses to begin with. */
  readonly first: readonly number[];
  /** Those that a change can lead to, for which there are pictures; none if somebody stays in it. */
  readonly next: Readonly<Record<number, readonly number[]>>;
  /** The way down to a pose, and backwards up again: actions with their first picture and the one after the last. */
  readonly ways: Readonly<Record<number, readonly (readonly [action: string, from: number, to: number])[]>>;
  /** How much lower somebody without shoes is in each picture of an action, in pixels of the large files; higher if below 0. Others are not. */
  readonly barefoot: ReadonlyMap<string, readonly number[]>;
}
/** What the pictures of a body do not say themselves. */
export interface Build {
  /** How high the head is above the feet, in art pixels, whatever is on it. */
  readonly head: number;
  /** How far its steps go, as a share of those of an adult. */
  readonly step: number;
  /** None for creatures, which never sit. */
  readonly sits?: Sits;
  /** The pieces that cover enough by themselves: with one of them on, nobody needs the plain clothes. */
  readonly whole?: ReadonlySet<string>;
}

/** The same for people, of whom all sit. */
export type Person = Build & { readonly sits: Sits };

function record(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${what} is no object`);
  return value as Record<string, unknown>;
}
function list(value: unknown, what: string, least = 1): readonly unknown[] {
  if (!Array.isArray(value) || value.length < least) throw new Error(`${what} is no list with something in it`);
  return value;
}
function count(value: unknown, what: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error(`${what} is no number that counts`);
  return value as number;
}

/** Reads `bodies.json` of the content. */
export function readBuilds(file: unknown): ReadonlyMap<Body, Person> {
  const { version, bodies } = record(file, 'the list of bodies');
  if (version !== 1) throw new Error(`bodies of version ${String(version)}`);
  return new Map(Object.entries(record(bodies, 'bodies')).map(([body, build]) => {
    const { head, step = 1, sits, pieces = {} } = record(build, body);
    if (typeof step !== 'number' || !(step > 0 && step < 10)) throw new Error(`step of ${body} is no share`);
    const { lower, first, next, ways, barefoot = {} } = record(sits, `how ${body} sits`);
    const [allNext, allWays] = [record(next, `the changes of ${body}`), record(ways, `the ways of ${body}`)];
    const known: Sits = {
      lower: count(lower, `lower of ${body}`),
      first: list(first, `first of ${body}`).map((pose) => count(pose, `a pose of ${body}`)),
      next: Object.fromEntries(Object.entries(allNext).map(([pose, others]) => [pose, list(others, `what follows ${pose} of ${body}`, 0).map((other) => count(other, `a pose of ${body}`))])),
      ways: Object.fromEntries(Object.entries(allWays).map(([pose, way]) => [pose, list(way, `the way to ${pose} of ${body}`).map((part) => {
        const [action, from, to] = list(part, `a part of the way to ${pose} of ${body}`);
        if (typeof action !== 'string') throw new Error(`the way to ${pose} of ${body} has no action`);
        const all = [action, count(from, action), count(to, action)] as const;
        if (all[1] >= all[2]) throw new Error(`${action} of ${body} has no pictures`);
        return all;
      })])),
      barefoot: new Map(Object.entries(record(barefoot, `barefoot of ${body}`)).map(([action, all]) => [action, list(all, `${action} of ${body} without shoes`).map((by) => {
        if (!Number.isSafeInteger(by)) throw new Error(`${action} of ${body} without shoes is no whole number`);
        return by as number;
      })])),
    };
    // Whoever gets into a pose has to get there and on from it.
    for (const pose of [...known.first, ...Object.values(known.next).flat()]) if (!known.next[pose] || !known.ways[pose]) throw new Error(`${body} has no way to pose ${pose}, or from it`);
    const whole = new Set(Object.entries(record(pieces, `the pieces of ${body}`)).filter(([piece, says]) => {
      const { whole = false } = record(says, `${piece} of ${body}`);
      if (typeof whole !== 'boolean') throw new Error(`whole of ${piece} of ${body} is neither true nor false`);
      return whole;
    }).map(([piece]) => piece));
    return [body, { head: count(head, `head of ${body}`), step, sits: known, whole }];
  }));
}
