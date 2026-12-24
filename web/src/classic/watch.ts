import { parseAnimations } from '../assets/animations.ts';
import { NO_ART, parseFaces } from '../assets/art.ts';
import { Missing, type Files } from '../assets/files.ts';
import { Library } from '../assets/library.ts';
import type { Target } from '../controls.ts';
import { Game } from '../game.ts';
import { plain } from '../play/markup.ts';
import { TILE_HEIGHT, TILE_WIDTH } from '../world/grid.ts';
import { LayerKind, tileX, tileY, type MapState } from '../world/map.ts';
import '../world/world.css';
import './watch.css';
import { pointedAt, sizeOf, Watched, type Square } from './watched.ts';

/** Room over the last row of the view, for what is tall. */
const HEADROOM = 72;
/** One step of `resize`. */
const STEP = 1.35;
/** Names shown at once. */
const LABELS = 60;

export interface WatchOptions {
  /** The width and height of the view in tiles, as the server was asked for it. */
  readonly size: readonly [number, number];
  /** The server's list of faces and that of animations, in the form of its `bmaps` and `anims`. */
  readonly faces: string;
  readonly animations: string;
  /** The PNG of a face, by its name. */
  face(name: string): Promise<Uint8Array>;
  /** The pointer is over a square, or over none. */
  pointed(square: Square | undefined, clientX: number, clientY: number): void;
  /** A square was clicked or tapped. */
  chosen(square: Square): void;
  /** Drawing has ended for good. */
  failed(reason: string): void;
}

/**
 * Shows the game of somebody else, without playing it. Built by itself for other pages, such as
 * the dashboard of `atrinik/playtester` (docs/WATCH.md).
 */
export class Watch {
  /** What to put on the page. It fills the element that it is in, which may change. */
  readonly element: HTMLElement;
  /** Whom to mark as the target. */
  target: { readonly id: number; readonly name: string; readonly health: number | undefined } | undefined;
  /** A square to mark, in the server's coordinates of the map that the character is on. */
  marked: readonly [number, number] | undefined;
  /** Whether the names of creatures show. */
  names = false;
  readonly #watched: Watched;
  readonly #game: Game;
  readonly #size: readonly [number, number];
  readonly #marks = document.createElement('div');
  readonly #square = document.createElement('div');
  readonly #labels: HTMLElement[] = [];
  readonly #observer: ResizeObserver;
  /** How much larger than what shows the whole view. */
  #scale = 1;
  #stopped = false;

  /** Throws if one of the lists is not what it should be. */
  constructor(options: WatchOptions) {
    const [faces, animations] = [parseFaces(options.faces), parseAnimations(options.animations)];
    const failed = (reason: string) => { if (!this.#stopped) { this.stop(); options.failed(reason); } };
    this.#size = options.size;
    this.#watched = new Watched(options.size);
    this.#game = new Game(this.#watched.world, {
      push() {},
      click: (target) => {
        const square = this.#at(target);
        if (square) options.chosen(square);
      },
    }, {
      backend: 'webgl2', keys: new EventTarget(), label: 'The game world around the character.',
    }, {
      target: () => this.target && { ...this.target, color: 'ff4b3e' },
      hover() {}, filled() {}, zoomed() {},
      resize: (step) => this.resize(step),
      failed,
      drawn: () => this.#mark(),
    });
    this.element = this.#game.view;
    this.element.classList.add('watch');
    this.#marks.className = 'marks';
    this.#marks.ariaHidden = 'true';
    this.#square.className = 'square';
    this.#square.hidden = true;
    this.#marks.append(this.#square);
    this.element.append(this.#marks);
    this.element.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'touch') options.pointed(this.#at(this.#game.pick(event.clientX, event.clientY)), event.clientX, event.clientY);
    });
    this.element.addEventListener('pointerleave', (event) => options.pointed(undefined, event.clientX, event.clientY));
    this.#observer = new ResizeObserver(() => this.#fit());
    this.#observer.observe(this.element);

    const files: Files = {
      face: (number) => options.face(faces[number]!.name),
      text: (name) => Promise.reject(new Missing(name)),
      get: (path) => Promise.reject(new Missing(path)),
    };
    const library = new Library(files, faces, animations, NO_ART);
    this.#game.start(Promise.resolve(library)).catch((error: unknown) => {
      failed(error instanceof Error ? error.message : 'drawing failed');
    });
  }

  /** Takes the next packets; see `Watched`. */
  receive(records: Uint8Array): void { this.#watched.receive(records); }

  /** The world as it was last told. */
  get state(): MapState | undefined { return this.#watched.world.state; }

  /** One step larger or smaller, or 0 for the whole view. */
  resize(step: number): void {
    if (step !== 0 && !this.#shown) return;
    // From the size that shows, which may be a limit.
    this.#scale = step === 0 ? 1 : sizeOf(this.#whole(), (this.#game.zoom * STEP ** Math.sign(step)) / this.#whole()) / this.#whole();
    this.#fit();
  }

  stop(): void {
    this.#stopped = true;
    this.#observer.disconnect();
    this.#game.stop();
    this.element.remove();
  }

  #at(target: Target): Square | undefined { return this.state && pointedAt(this.state, target); }

  /** The size at which the whole view is on the canvas. */
  #whole(): number {
    const { clientWidth, clientHeight } = this.element;
    const tiles = (this.#size[0] + this.#size[1]) / 2;
    return Math.max(0.01, Math.min(clientWidth / (tiles * TILE_WIDTH), clientHeight / (tiles * TILE_HEIGHT + HEADROOM)) * devicePixelRatio);
  }

  /** Hidden or not on the page yet, it has no size, and nothing to fit. */
  get #shown(): boolean { return this.element.clientWidth > 0 && this.element.clientHeight > 0; }

  #fit(): void {
    if (this.#shown) this.#game.zoom = sizeOf(this.#whole(), this.#scale);
  }

  /** Puts the names and the marked square where the last frame has them. */
  #mark(): void {
    const { state } = this;
    const scene = this.#game.scene;
    if (!state || !scene) return;
    const { player, position } = state;
    const scale = this.#game.zoom / devicePixelRatio;
    const put = (element: HTMLElement, [x, y]: readonly [number, number], more = '') => (element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)${more}`);
    this.#square.hidden = this.marked === undefined;
    if (this.marked) {
      const [x, y] = [player.x + this.marked[0] - position[0], player.y + this.marked[1] - position[1]];
      put(this.#square, this.#game.locate(scene.spot(x, y, player.level)), ` scale(${scale.toFixed(3)})`);
    }
    let used = 0;
    if (this.names) for (const [key, tile] of state.levels.get(player.level) ?? []) {
      if (tile.fog) continue;
      for (const { layer, name, target } of tile.objects.values()) {
        if (layer % 7 !== LayerKind.LIVING || !name || used === LABELS || target?.id === this.target?.id) continue;
        const [x, y] = [tileX(key), tileY(key)];
        if (x === player.x && y === player.y) continue;
        const label = this.#labels[used] ?? this.#label();
        used += 1;
        const text = plain(name);
        if (label.textContent !== text) label.textContent = text;
        label.className = target ? target.friend ? 'friend' : 'enemy' : '';
        label.hidden = false;
        const [left, top] = this.#game.locate((target && scene.actor(target.id)) ?? scene.spot(x, y, player.level));
        put(label, [left, top - 42 * scale], ' translate(-50%, -100%)');
      }
    }
    for (const label of this.#labels.slice(used)) label.hidden = true;
  }

  #label(): HTMLElement {
    const label = document.createElement('span');
    this.#labels.push(label);
    this.#marks.append(label);
    return label;
  }
}
