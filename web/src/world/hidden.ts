import type { HiddenLineInput, World, WorldObjectInput } from '@seraphinastudios/tilewright-render';

/** Who somebody is to the player, which their outline tells. */
export type Side = 'own' | 'enemy' | 'other';

/** A thin line with a thin dark one inside it. It gets darker with its place, but never so dark that nobody sees it. */
const line = (...color: readonly [number, number, number]): HiddenLineInput => ({ color: [...color, 1], inner: [0, 0, 0, 0.75], width: 0.5, light: 0.6 });
/** What shows of people and creatures behind something. */
export const LINES: Readonly<Record<Side, HiddenLineInput>> = { own: line(0.68, 1, 0.6), enemy: line(1, 0.52, 0.43), other: line(1, 1, 1) };
/** Whose line counts first. */
const ORDER: readonly Side[] = ['own', 'enemy', 'other'];

/**
 * Tilewright counts an object with such a line for 26 times its art, wherever it is and even if nothing covers it. Where a
 * floor above cuts the art, it counts the box around each piece several times: up to 7 times as much. Only Tilewright
 * knows whom a floor cuts, so everybody counts as if one did.
 */
const TIMES = 26 * 7;
/**
 * What the lines may take of `MOST_SAMPLES`, which is all that Tilewright draws; if it is asked for more, it stops. The other half is for everything else.
 * At the largest zoom, where a screen of 1920 by 1080 pixels shows about 100 tiles, about 230 people fit, or 60 creatures if half of
 * them are of the largest kinds. Of more, only the nearest have a line.
 */
export const MOST_LINES = 2 ** 31;

function samplesOf({ frame, animation, scale: [wide, high] = [1, 1] }: WorldObjectInput, zoom: number): number {
  let most = 0;
  for (const { width, height } of frame ? [frame] : animation?.frames.map((each) => each.frame!) ?? []) most = Math.max(most, (width * wide * zoom + 1) * (height * high * zoom + 1));
  return TIMES * most;
}

/** Shows people and creatures as an outline where something hides them. The renderer finds out where that is. */
export class Hidden {
  readonly #world: World;
  readonly #all = new Map<number, Side>();
  readonly #most: number;

  constructor(world: World, most = MOST_LINES) {
    this.#world = world;
    this.#most = most;
  }

  /** Somebody is drawn with this ID, until it is gone from the world. */
  add(id: number, side: Side): void { this.#all.set(id, side); }

  clear(): void { this.#all.clear(); }

  /** Gives everybody their line. Call it in each frame, after they are put in their places and have their pictures. */
  frame(zoom: number, [x, y]: readonly [number, number]): void {
    let all: { readonly id: number; readonly side: Side; readonly object: WorldObjectInput; readonly samples: number }[] = [];
    let left = this.#most;
    for (const [id, side] of this.#all) {
      const object = this.#world.get(id);
      if (!object) {
        this.#all.delete(id);
        continue;
      }
      const samples = samplesOf(object, zoom);
      all.push({ id, side, object, samples });
      left -= samples;
    }
    if (left < 0) {
      const far = ({ tile }: WorldObjectInput) => Math.max(Math.abs(tile[0] - x), Math.abs(tile[1] - y));
      all = all.sort((a, b) => ORDER.indexOf(a.side) - ORDER.indexOf(b.side) || far(a.object) - far(b.object));
      left = this.#most;
      for (const one of all) this.#give(one.id, one.object, (left -= one.samples) >= 0 ? LINES[one.side] : undefined);
    } else for (const { id, side, object } of all) this.#give(id, object, LINES[side]);
  }

  #give(id: number, object: WorldObjectInput, hiddenLine: HiddenLineInput | undefined): void {
    if (object.hiddenLine !== hiddenLine) this.#world.update(id, { hiddenLine });
  }
}
