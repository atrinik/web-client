import type { Pointed } from '../../controls.ts';
import { Aim, Type, type Item } from '../../play/items.ts';
import { isEarly, type Cooldown } from '../../play/play.ts';
import type { Someone } from '../../world/around.ts';

/** What this needs to know and do. */
export interface Field {
  /** Uses something in a direction, 1 to 8; 0 is towards the target, or else ahead. The server prefers a target to any direction. */
  fire(id: number, direction: number): void;
  get(id: number): Item | undefined;
  /** Who and which direction the player points at. */
  means(at: Pointed): { readonly someone: Someone | undefined; readonly direction: number };
  /** Ends the striking, whose next blow would always come first. */
  rest(): void;
  /** Makes somebody the target. */
  select(someone: Someone): void;
  readonly target: () => number | undefined;
  /** Does something while there is no target. */
  aside(run: () => void): void;
  readonly cooldown: () => Cooldown | undefined;
  readonly now: () => number;
}

/** Casting, shooting and using skills, at what the player points at. Nothing waits: a press that comes too early only ends the striking. */
export class Firing {
  readonly #field: Field;
  constructor(field: Field) { this.#field = field; }

  /** Uses something; 0 is the readied weapon. */
  press(id: number, at?: Pointed): void {
    const field = this.#field;
    field.rest();
    if (isEarly(field.cooldown(), field.now())) return;
    const { type, aims = 0 } = field.get(id) ?? {};
    const { someone, direction } = at ? field.means(at) : { someone: undefined, direction: 0 };
    if (type === Type.SKILL) return field.fire(id, direction);
    const isSpell = type === Type.SPELL;
    // Whoever cannot be helped or harmed by it stays out of it.
    const isMeant = someone !== undefined && (isSpell && (aims & Aim.FRIEND) !== 0 ? someone.friend : !someone.friend && (!isSpell || (aims & (Aim.ENEMY | Aim.DIRECTION)) !== 0));
    if (isMeant) field.select(someone);
    // A rod may heal, which is not told; so a friend who is the target already stays that.
    else if (!isSpell && someone && someone.id === field.target()) { /* Goes to them. */ }
    else if (direction !== 0 && (!isSpell || aims === Aim.DIRECTION)) return field.aside(() => field.fire(id, direction));
    field.fire(id, 0);
  }
}
