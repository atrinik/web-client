// The credits of all art on the site stand in one file, a part for each tool that gets some of it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** What a part begins with, on a line of its own; no licence has such a line. */
const RULE = '########';

/** Puts the credits of `what` into a file, in the place of those of an earlier run. The other parts stay, in whatever order the tools run. */
export function credit(file, what, text) {
  const head = `${RULE} ${what} ${RULE}`;
  const parts = existsSync(file) ? readFileSync(file, 'utf8').split(new RegExp(`^(?=${RULE} .* ${RULE}$)`, 'm')).filter((part) => part.startsWith(RULE)) : [];
  const own = `${head}\n\n${text.trim()}\n\n`;
  const at = parts.findIndex((part) => part.startsWith(`${head}\n`));
  if (at < 0) parts.push(own);
  else parts[at] = own;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, parts.join(''));
}
