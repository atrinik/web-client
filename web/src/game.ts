import { TilewrightRenderer, type World } from '@seraphinastudios/tilewright-render';
import { Art } from './assets/art.ts';
import { decode } from './assets/pixels.ts';
import { ART, type Library } from './assets/library.ts';
import { Controls, type Actions } from './controls.ts';
import type { WorldView } from './play/play.ts';
import { Receive } from './protocol/commands.ts';
import type { Packet } from './protocol/framer.ts';
import { VIEW_SIZE, type Session } from './session.ts';
import { Cover, readCover, type Structure } from './world/cover.ts';
import { LayerKind, MapDecoder, type MapState, type MapUpdate } from './world/map.ts';
import { Overlay, type Spot } from './world/overlay.ts';
import { fixed, Sky, type SkyTime } from './world/sky.ts';
import { Scene, TILE_HEIGHT, TILE_WIDTH, type Placed } from './world/scene.ts';

const CLIFF = 26;
const ZOOMS = [1, 2, 3, 4];

export interface GameOptions {
  /** A time of day to stay at, instead of the server's. */
  readonly hour?: number;
  readonly backend?: 'webgpu' | 'webgl2';
}

export interface GameEvents extends Actions {
  /** Whom to mark. */
  target(): { readonly id: number; readonly name: string; readonly color: string; readonly health: number | undefined } | undefined;
  /** What is under the pointer, or nothing. */
  hover(text: string): void;
  place(state: MapState): void;
  /** The game's time in seconds, once it is known. */
  time(): number | undefined;
  /** The player chose another size with the wheel. */
  zoomed(zoom: number): void;
  failed(reason: string): void;
}

/** What the renderer was last prepared to draw with. */
let prepared: GameOptions['backend'];

/**
 * Loads the renderer before it is needed. It is in files of their own, which
 * are gone from the site once a new version is there.
 */
export function prepare(backend: GameOptions['backend']): void {
  TilewrightRenderer.create(document.createElement('canvas'), backend ? { backend } : {}).then((unused) => {
    prepared = unused.backend;
    unused.destroy();
  }, () => { /* Entering the game tries again, and reports it. */ });
}

async function createRenderer(canvas: HTMLCanvasElement, backend: GameOptions['backend']): Promise<TilewrightRenderer> {
  if (backend) return TilewrightRenderer.create(canvas, { backend });
  try {
    return await TilewrightRenderer.create(canvas);
  } catch (error) {
    // Chrome may offer WebGPU a moment after it did not. Its renderer is then another one than was prepared.
    if (!prepared) throw error;
    return TilewrightRenderer.create(canvas, { backend: prepared });
  }
}

/** What to call an object that has no name on the wire. */
export function describe({ object }: Placed): string {
  if (object.name) return object.name;
  if (object.door) return 'Door';
  if (object.exit) return 'Way out';
  const kind = object.layer % 7;
  return kind === LayerKind.ITEM || kind === LayerKind.ITEM2 ? 'Something on the ground' : '';
}

/** Shows the world of one game session on a canvas and lets the player act in it. */
export class Game implements WorldView {
  /** What to put on the page: the canvas and the marks over it. */
  readonly view = document.createElement('div');
  readonly canvas = document.createElement('canvas');
  readonly overlay = new Overlay();
  readonly controls: Controls;
  readonly #events: GameEvents;
  readonly #options: GameOptions;
  readonly #decoder = new MapDecoder(VIEW_SIZE, VIEW_SIZE);
  readonly #cover = new Cover();
  /** The roofs that belong to the next map update. */
  #structure: Structure | undefined;
  readonly #sky = new Sky();
  #renderer: TilewrightRenderer | undefined;
  #world: World | undefined;
  #scene: Scene | undefined;
  #running = true;
  #artReady = false;
  /** Something was drawn, so there is something to point at. */
  #drawn = false;
  #zoom = 2;
  readonly #abort = new AbortController();

  constructor(session: Session, options: GameOptions, events: GameEvents) {
    const { canvas } = this;
    canvas.id = 'world';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'The game world. Walk with the arrow keys or W, A, S and D.');
    this.view.className = 'world';
    this.view.append(canvas, this.overlay.element);
    this.#events = events;
    this.#options = options;
    this.controls = new Controls(canvas, session, () => this.#decoder.state, (x, y) => this.#pick(x, y), events, this.#abort.signal);
    canvas.addEventListener('pointermove', (event) => events.hover(this.#hover(event)), { signal: this.#abort.signal });
    canvas.addEventListener('pointerleave', () => events.hover(''), { signal: this.#abort.signal });
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      const at = ZOOMS.indexOf(this.#zoom) + (event.deltaY < 0 ? 1 : -1);
      this.#zoom = ZOOMS[at] ?? this.#zoom;
      events.zoomed(this.#zoom);
    }, { signal: this.#abort.signal, passive: false });
  }

  get scene(): Scene | undefined { return this.#scene; }
  get renderer(): TilewrightRenderer | undefined { return this.#renderer; }
  get world(): World | undefined { return this.#world; }
  get state(): MapState | undefined { return this.#decoder.state; }
  get zoom(): number { return this.#zoom; }
  set zoom(zoom: number) { this.#zoom = zoom; }
  get running(): boolean { return this.#running; }

  /** Starts drawing with the server's art. */
  async start(loading: Promise<Library>): Promise<void> {
    const creating = createRenderer(this.canvas, this.#options.backend);
    const [renderer, { client, faces, animations, index }] = await Promise.all([creating, loading]).catch((error: unknown) => {
      void creating.then((unused) => unused.destroy(), () => {});
      throw error;
    });
    if (!this.#running) return renderer.destroy();
    this.#renderer = renderer;
    this.#world = renderer.world({
      projection: { kind: 'isometric', tileWidth: TILE_WIDTH, tileHeight: TILE_HEIGHT },
      clearColor: [0, 0, 0, 1], stretch: { cliffThreshold: CLIFF },
    });
    const art = new Art(faces, index, {
      atlas: async (file) => {
        const response = await fetch(ART + file);
        if (!response.ok) throw new Error(`no atlas ${file}`);
        return decode(await response.blob());
      },
      face: (number) => client.face(number),
      decode: (png) => decode(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' })),
      upload: (id, pixels) => renderer.uploadTexture({ id, ...pixels }),
    }, () => (this.#artReady = true));
    this.#scene = new Scene(this.#world, art, animations, this.#cover);
    this.#scene.time = this.time;
    const state = this.#decoder.state;
    // Whatever arrived while loading shows at once.
    if (state) this.#show({ state, reset: true, changed: new Map(), hits: [] }, new Set());
    requestAnimationFrame(this.#frame);
  }

  stop(): void {
    this.#running = false;
    this.#abort.abort();
    this.#renderer?.destroy();
    this.#renderer = undefined;
  }

  /** Takes the packets that belong to the world; returns whether this was one. */
  receive(packet: Packet): boolean {
    if (packet.command === Receive.CELESTIAL_STRUCTURE) {
      this.#structure = readCover(packet.body);
      return true;
    }
    if (packet.command === Receive.CELESTIAL) {
      this.#sky.receive(packet.body);
      return true;
    }
    if (packet.command !== Receive.MAP) return false;
    const update = this.#decoder.read(packet.body);
    if (update === undefined) return true;
    const covered = this.#cover.apply(this.#structure, update.state);
    this.#sky.arrive(this.#structure?.skies, update.state);
    this.#structure = undefined;
    if (this.#scene) this.#scene.time = this.time;
    this.#show(update, covered);
    this.#events.place(update.state);
    this.controls.moved(update.state);
    return true;
  }

  /** Where sun and moon stand now. */
  get time(): SkyTime {
    return this.#options.hour === undefined ? this.#sky.at(this.#events.time()) : fixed(this.#options.hour);
  }

  #show(update: MapUpdate, covered: ReadonlySet<number>): void {
    const [scene, now] = [this.#scene, performance.now()];
    if (!scene) return;
    if (update.reset) this.overlay.clear();
    scene.apply(update, covered, now);
    const { player } = update.state;
    for (const hit of update.hits) this.overlay.hit(hit, scene.spot(hit.x, hit.y, hit.level), hit.x === player.x && hit.y === player.y && hit.level === player.level, now);
  }

  readonly #frame = (now: number): void => {
    if (!this.#running) return;
    requestAnimationFrame(this.#frame);
    this.draw(now);
  };

  /** Draws one frame. */
  draw(now: number): void {
    const [renderer, world, scene] = [this.#renderer, this.#world, this.#scene];
    if (!renderer || !world || !scene || scene.state === undefined) return;
    try {
      const scale = devicePixelRatio;
      const [width, height] = [this.canvas.clientWidth, this.canvas.clientHeight].map((side) => Math.max(1, Math.round(side * scale)));
      if (width !== renderer.width || height !== renderer.height) renderer.resize(width!, height!);
      if (this.#artReady) {
        this.#artReady = false;
        scene.refresh(performance.now());
      }
      scene.time = this.time;
      const center = scene.frame(performance.now());
      world.setCamera({ center, zoom: this.#zoom, sampling: 'nearest' });
      renderer.submitWorld(world, { clockMillis: Math.floor(now) });
      renderer.render();
      this.#drawn = true;
      const target = this.#events.target();
      const spot = target && scene.actor(target.id);
      this.overlay.draw(performance.now(), (at) => this.#place(at, center), spot && { ...target, spot });
    } catch (error) {
      this.stop();
      this.#events.failed(error instanceof Error ? error.message : 'drawing failed');
      console.error(error);
    }
  }

  /** Where a spot is on the page, seen from the canvas's corner. */
  #place({ x, y, height }: Spot, center: readonly [number, number]): readonly [number, number] {
    const scale = this.#zoom / devicePixelRatio;
    const [dx, dy] = [x + 0.5 - center[0], y + 0.5 - center[1]];
    return [
      this.canvas.clientWidth / 2 + (dx - dy) * (TILE_WIDTH / 2) * scale,
      this.canvas.clientHeight / 2 + ((dx + dy) * (TILE_HEIGHT / 2) - height) * scale,
    ];
  }

  #pick(clientX: number, clientY: number): { placed?: Placed; tile?: readonly [number, number, number] } {
    const { left, top, width } = this.canvas.getBoundingClientRect();
    if (!this.#renderer || !this.#scene?.state || !this.#drawn || width === 0) return {};
    const scale = this.canvas.width / width;
    const { object, ground } = this.#renderer.pick((clientX - left) * scale, (clientY - top) * scale);
    const placed = object === undefined ? undefined : this.#scene.find(object);
    return { ...(placed && { placed }), ...(ground && { tile: [ground.tile[0], ground.tile[1], ground.level] as const }) };
  }

  #hover(event: PointerEvent): string {
    const { placed } = this.#pick(event.clientX, event.clientY);
    return placed ? describe(placed) : '';
  }
}
