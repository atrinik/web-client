/** One of the server's animations: its frames, in blocks of one per facing. */
export interface AnimationEntry { readonly name: string; readonly facings: number; readonly faces: readonly number[] }

const EMPTY: AnimationEntry = { name: '', facings: 1, faces: [] };
export const Flag = { MOVING: 1, ATTACKING: 2 } as const;

/** Reads the server's `anims`. An animation's number is its place, from 1. */
export function parseAnimations(text: string): AnimationEntry[] {
  const all: AnimationEntry[] = [EMPTY];
  let name: string | undefined;
  let facings = 1;
  let faces: number[] = [];
  for (const line of text.split('\n')) {
    if (line === '') continue;
    if (name === undefined) {
      if (!line.startsWith('anim ')) throw new Error('invalid animation list');
      name = line.slice(5);
      facings = 1;
      faces = [];
    } else if (line === 'mina') {
      if (faces.length === 0 || faces.length % facings !== 0) throw new Error(`invalid animation ${name}`);
      all.push({ name, facings, faces });
      name = undefined;
    } else if (/^facings \d{1,2}$/.test(line)) {
      facings = Number(line.slice(8));
      if (![1, 9, 25].includes(facings)) throw new Error(`invalid facings of animation ${name}`);
    } else if (/^\d{1,5}$/.test(line)) faces.push(Number(line));
    else throw new Error(`invalid animation ${name}`);
  }
  if (name !== undefined) throw new Error('the animation list ends early');
  return all;
}

/**
 * The faces that play for a direction (1 to 9 on the wire: 1 is none, 2 is
 * north, then clockwise) and what the object is doing.
 */
export function framesOf(entry: AnimationEntry | undefined, facing: number, flags: number): readonly number[] {
  if (entry === undefined) return [];
  const length = entry.faces.length / entry.facings;
  const direction = Math.max(0, Math.min(8, facing - 1));
  let block = 0;
  if (entry.facings === 9) block = direction;
  // The first of 25 blocks is empty for creatures, so they face the viewer without a direction.
  else if (entry.facings === 25) block = (direction || 4) + (flags & Flag.ATTACKING ? 16 : flags & Flag.MOVING ? 8 : 0);
  return entry.faces.slice(block * length, (block + 1) * length);
}
