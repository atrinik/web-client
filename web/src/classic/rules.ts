import type { Limits, Race, Rules } from '../assets/rules.ts';

/** Text lines before the three pairs of limits: groups, short names, names, spell paths. */
const NAMES = 2;
const PATHS = 3;
const LIMITS = 4;
/** The server reads no longer strings. */
const MAXIMUM = 255;

function limits(allowed: string | undefined, range: string | undefined): Limits {
  const match = /^(\d{1,4})-(\d{1,4})$/.exec(range ?? '');
  if (!allowed || !match) throw new Error('invalid limits in the server settings');
  return { allowed, minimum: Number(match[1]), maximum: Math.min(MAXIMUM, Number(match[2])) };
}

export function parseRules(text: string): Rules {
  const races: Race[] = [];
  const texts: string[] = [];
  let levels: number[] = [];
  const lines = text.split(/\r?\n/);
  for (let at = 0; at < lines.length; at += 1) {
    const [, word, rest] = /^(\S*) ?(.*)$/s.exec(lines[at]!)!;
    if (word === 'char') {
      const forms: { gender: string; archetype: string; face: string }[] = [];
      let description = '';
      for (at += 1; at < lines.length && lines[at] !== 'end'; at += 1) {
        const form = /^gender (\S+) (\S+) (\S+)$/.exec(lines[at]!);
        if (form) forms.push({ gender: form[1]!, archetype: form[2]!, face: form[3]! });
        else if (lines[at]!.startsWith('desc ')) description = lines[at]!.slice(5);
      }
      if (forms.length > 0) races.push({ name: rest!, description, forms });
    } else if (word === 'text') {
      texts.push(rest!);
    } else if (word === 'level') {
      const count = Number(rest);
      levels = lines.slice(at + 1, at + 2 + count).map((line) => parseInt(line, 16));
      if (!Number.isInteger(count) || count > 10_000 || levels.length !== count + 1 || levels.some(Number.isNaN)) throw new Error('invalid levels in the server settings');
      at += count + 1;
    }
  }
  return {
    races, levels,
    protections: (texts[NAMES] ?? '').split(' '),
    paths: (texts[PATHS] ?? '').split(' '),
    account: limits(texts[LIMITS], texts[LIMITS + 1]),
    character: limits(texts[LIMITS + 2], texts[LIMITS + 3]),
    password: limits(texts[LIMITS + 4], texts[LIMITS + 5]),
  };
}
