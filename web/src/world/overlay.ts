import type { Hit, MapUpdate } from './map.ts';
import type { Scene } from './scene.ts';

/** A place in the world: a tile, with fractions, and the height above the flat ground in art pixels. */
export interface Spot { readonly x: number; readonly y: number; readonly height: number }

const LIFE_MS = 1100;
const RISE = 34;
const MOST = 40;

/** Marks and numbers over the world, as elements of the page. */
export class Overlay {
  readonly element: HTMLElement;
  readonly #mark: HTMLElement;
  readonly #name: HTMLElement;
  readonly #health: HTMLElement;
  readonly #numbers: { readonly element: HTMLElement; readonly spot: Spot; readonly start: number }[] = [];

  constructor() {
    this.element = document.createElement('div');
    this.element.className = 'overlay';
    this.element.ariaHidden = 'true';
    this.#mark = document.createElement('div');
    this.#mark.className = 'mark';
    this.#name = document.createElement('span');
    this.#health = document.createElement('i');
    this.#mark.append(this.#name, this.#health);
    this.#mark.hidden = true;
    this.element.append(this.#mark);
  }

  /** Shows the numbers of an update where those stand who were hurt, which may be below a deck. */
  hits({ hits, state: { player } }: MapUpdate, scene: Pick<Scene, 'shows' | 'spot'>, now: number): void {
    for (const hit of hits) if (scene.shows(hit.level)) {
      const { x, y, level } = hit;
      // Whoever is between two tiles stands on the ground of the nearer one.
      const { height } = scene.spot(Math.round(x), Math.round(y), level, hit.subLayer);
      this.hit(hit, { x, y, height }, hit.isOwn ?? (x === player.x && y === player.y && level === player.level), now);
    }
  }

  /** Shows a number where something was hurt. */
  hit(hit: Hit, spot: Spot, own: boolean, now: number): void {
    if (this.#numbers.length >= MOST) this.#numbers.shift()!.element.remove();
    const element = document.createElement('b');
    element.textContent = hit.kind === 'miss' ? 'miss' : hit.kind === 'heal' ? `+${hit.value}` : String(hit.value);
    element.className = hit.kind === 'damage' ? (own ? 'own' : '') : hit.kind;
    this.#numbers.push({ element, spot, start: now });
    this.element.append(element);
  }

  /** Puts everything in its place. `place` turns a spot into page pixels. */
  draw(now: number, place: (spot: Spot) => readonly [number, number], target: { spot: Spot; name: string; color: string; health: number | undefined } | undefined): void {
    this.#mark.hidden = target === undefined;
    if (target) {
      const [x, y] = place(target.spot);
      this.#mark.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      this.#mark.style.setProperty('--color', `#${target.color}`);
      if (this.#name.textContent !== target.name) this.#name.textContent = target.name;
      this.#health.style.setProperty('--part', `${target.health ?? 100}%`);
    }
    while (this.#numbers[0] && now - this.#numbers[0].start > LIFE_MS) this.#numbers.shift()!.element.remove();
    for (const { element, spot, start } of this.#numbers) {
      const age = (now - start) / LIFE_MS;
      const [x, y] = place({ ...spot, height: spot.height + 40 + RISE * age });
      element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      element.style.opacity = String(Math.min(1, 2 - 2 * age));
    }
  }

  clear(): void {
    for (const { element } of this.#numbers.splice(0)) element.remove();
  }
}
