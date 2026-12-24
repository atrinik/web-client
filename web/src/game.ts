import type { TilewrightRenderer, World } from '@seraphinastudios/tilewright-render';
import { Art, type Pixels } from './assets/art.ts';
import { decode } from './assets/pixels.ts';
import { ART, type Library } from './assets/library.ts';
import { Controls, type Actions } from './controls.ts';
import { fingers } from './fingers.ts';
import type { WorldView } from './classic/play/play.ts';
import { Receive } from './classic/protocol/commands.ts';
import type { Packet } from './classic/protocol/framer.ts';
import { renderers, type Backend } from './renderer.ts';
import { VIEW_SIZE, type Session } from './classic/session.ts';
import { ZOOMS } from './settings.ts';
import { Area, canCheck } from './classic/world/area.ts';
import { Composer, REACH } from './classic/world/compose.ts';
import { Cover, type Structure } from './world/cover.ts';
import { readCover } from './classic/world/cover.ts';
import { Finds, type Screen } from './world/finds.ts';
import { LayerKind, type MapState, type MapUpdate } from './world/map.ts';
import { MapDecoder } from './classic/world/map.ts';
import { Overlay, type Spot } from './world/overlay.ts';
import { Mason } from './world/walls.ts';
import { BrowserStore } from './classic/world/store.ts';
import { fixed, type SkyTime } from './world/sky.ts';
import { Sky } from './classic/world/sky.ts';
import { Scene, type Placed } from './world/scene.ts';
import { TILE_HEIGHT, TILE_WIDTH } from './world/grid.ts';

const CLIFF = 26;
/** How much further than it shows the maps are asked for: the length of a map, since a new list comes with each. */
const AHEAD = 26;
/** Milliseconds between two takings-up of pieces, which cast the shadows anew. */
const FILL_MS = 100;
/** And between two rounds of looking at what is hidden behind the scenery. */
const LOOK_MS = 250;
/** The pieces that this browser keeps, for all characters. */
const pieces = new BrowserStore();

export interface GameOptions {
  /** A time of day to stay at, instead of the server's. */
  readonly hour?: number;
  readonly backend?: Backend;
}

export interface GameEvents extends Actions {
  /** Whom to mark. */
  target(): { readonly id: number; readonly name: string; readonly color: string; readonly health: number | undefined } | undefined;
  /** What is under the pointer, or nothing. */
  hover(text: string): void;
  place(state: MapState): void;
  /** More of the world is known, without a word from the server. */
  filled(): void;
  /** The game's time in seconds, once it is known. */
  time(): number | undefined;
  /** The player chose another size with the wheel or two fingers. */
  zoomed(zoom: number): void;
  failed(reason: string): void;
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
  canvas = document.createElement('canvas');
  /** Holds the canvas, which may have to be replaced, and takes the player's input for it. */
  readonly #surface = document.createElement('div');
  readonly overlay = new Overlay();
  readonly controls: Controls;
  readonly #events: GameEvents;
  readonly #options: GameOptions;
  readonly #decoder = new MapDecoder(VIEW_SIZE, VIEW_SIZE);
  /** The maps around the player as a whole, where the server gives them. */
  readonly #area: Area | undefined;
  readonly #composer: Composer;
  readonly #cover: Cover;
  /** A list of maps that came between the parts of a map update. */
  #list: Uint8Array | undefined;
  #filled = 0;
  /** The roofs that belong to the next map update. */
  #structure: Structure | undefined;
  readonly #sky = new Sky();
  #renderer: TilewrightRenderer | undefined;
  #world: World | undefined;
  #scene: Scene | undefined;
  #finds: Finds | undefined;
  #looked = 0;
  /** The middle of the last frame. */
  #center: readonly [number, number] = [0, 0];
  #running = true;
  #artReady = false;
  /** Something was drawn, so there is something to point at. */
  #drawn = false;
  #zoom: number = 2;
  readonly #abort = new AbortController();

  constructor(session: Session, options: GameOptions, events: GameEvents) {
    const area = new Area({
      send: (packet) => { if (session.phase === 'playing') session.command(packet); },
      store: pieces,
      ready: () => this.#composer.changed(),
    });
    this.#area = session.mapPieces && canCheck() ? area : undefined;
    this.#composer = new Composer(this.#area);
    this.#cover = new Cover(this.#composer);
    const surface = this.#surface;
    surface.className = 'surface';
    this.#fresh();
    this.view.className = 'world';
    this.view.append(surface, this.overlay.element);
    this.#events = events;
    this.#options = options;
    this.controls = new Controls(surface, session, () => this.state, (x, y) => this.#pick(x, y), events, this.#abort.signal);
    surface.addEventListener('pointermove', (event) => { if (event.pointerType !== 'touch') events.hover(this.#hover(event)); }, { signal: this.#abort.signal });
    surface.addEventListener('pointerleave', () => events.hover(''), { signal: this.#abort.signal });
    surface.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.#resize(event.deltaY < 0 ? 1 : -1);
    }, { signal: this.#abort.signal, passive: false });
    fingers(surface, {
      tap: (x, y) => this.controls.click(this.#pick(x, y)),
      steer: (right, down) => this.controls.steer(right, down),
      resize: (step) => this.#resize(step),
      middle: () => {
        const { left, top, width, height } = surface.getBoundingClientRect();
        return [left + width / 2, top + height / 2];
      },
    }, this.#abort.signal);
  }

  get scene(): Scene | undefined { return this.#scene; }
  get renderer(): TilewrightRenderer | undefined { return this.#renderer; }
  get world(): World | undefined { return this.#world; }
  get state(): MapState | undefined { return this.#composer.state; }
  get zoom(): number { return this.#zoom; }
  set zoom(zoom: number) { this.#zoom = zoom; }
  get running(): boolean { return this.#running; }

  #resize(step: 1 | -1): void {
    this.#zoom = ZOOMS[(ZOOMS as readonly number[]).indexOf(this.#zoom) + step] ?? this.#zoom;
    this.#events.zoomed(this.#zoom);
  }

  /** Puts a new canvas in the place of the one before. */
  #fresh(): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.id = 'world';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'The game world. Walk with the arrow keys or W, A, S and D.');
    this.#surface.replaceChildren(canvas);
    return (this.canvas = canvas);
  }

  /** Starts drawing with the server's art. */
  async start(loading: Promise<Library>): Promise<void> {
    const creating = renderers.create(() => this.#fresh(), this.#options.backend);
    const [renderer, { client, faces, animations, index, colors }] = await Promise.all([creating, loading]).catch((error: unknown) => {
      void creating.then((unused) => unused.destroy(), () => {});
      throw error;
    });
    if (!this.#running) return renderer.destroy();
    this.#renderer = renderer;
    this.#world = renderer.world({
      projection: { kind: 'isometric', tileWidth: TILE_WIDTH, tileHeight: TILE_HEIGHT },
      clearColor: [0, 0, 0, 1], stretch: { cliffThreshold: CLIFF },
    });
    const upload = (id: number, pixels: Pixels) => renderer.uploadTexture({ id, ...pixels });
    const art = new Art(faces, index, {
      atlas: async (file) => {
        const response = await fetch(ART + file);
        if (!response.ok) throw new Error(`no atlas ${file}`);
        return decode(await response.blob());
      },
      face: (number) => client.face(number),
      decode: (png) => decode(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' })),
      upload,
      colors,
    }, () => (this.#artReady = true));
    this.#scene = new Scene(this.#world, art, animations, this.#cover, new Mason(upload));
    this.#finds = new Finds(this.#scene, ({ level, x, y, object }) => this.#composer.fixed(level, x, y, object));
    this.#scene.time = this.time;
    while (this.#composer.fill());
    const { state } = this;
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
    if (packet.command === Receive.MAP_AREA) {
      this.#list = packet.body;
      this.#take();
      return true;
    }
    if (packet.command === Receive.MAP_PIECE) {
      void this.#area?.receivePiece(packet.body).catch(() => {}); // Too short to be for anything.
      return true;
    }
    if (packet.command !== Receive.MAP) return false;
    const read = this.#decoder.read(packet.body);
    if (read === undefined) return true;
    this.#area?.reach(REACH + AHEAD);
    const update = this.#composer.update(read);
    this.#take();
    const covered = this.#cover.apply(this.#structure, update.state);
    this.#sky.arrive(this.#structure?.skies, update.state);
    this.#structure = undefined;
    if (this.#scene) this.#scene.time = this.time;
    this.#show(update, covered);
    this.#events.place(update.state);
    this.controls.moved(update.state);
    return true;
  }

  /** Takes the last list of maps once the map it belongs to is known. */
  #take(): void {
    const state = this.#decoder.state;
    if (!this.#list || !state || this.#decoder.unfinished) return;
    this.#area?.receiveList(this.#list, state);
    this.#list = undefined;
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
    for (const hit of update.hits) if (scene.shows(hit.level)) this.overlay.hit(hit, scene.spot(hit.x, hit.y, hit.level), hit.x === player.x && hit.y === player.y && hit.level === player.level, now);
  }

  readonly #frame = (now: number): void => {
    if (!this.#running) return;
    requestAnimationFrame(this.#frame);
    if (now - this.#filled > FILL_MS) {
      const update = this.#composer.fill();
      if (update) {
        this.#filled = now;
        this.#show(update, new Set(update.state.levels.keys()));
        this.#events.filled();
      }
    }
    this.draw(now);
  };

  /** Draws one frame. */
  draw(now: number): void {
    const [renderer, world, scene] = [this.#renderer, this.#world, this.#scene];
    if (!renderer || !world || !scene || scene.state === undefined) return;
    /** Whether the renderer is at work, and not the scene or the marks. */
    let rendering = false;
    try {
      const scale = devicePixelRatio;
      const [width, height] = [this.canvas.clientWidth, this.canvas.clientHeight].map((side) => Math.max(1, Math.round(side * scale)));
      rendering = true;
      if (width !== renderer.width || height !== renderer.height) renderer.resize(width!, height!);
      this.#composer.view(width! / this.#zoom, height! / this.#zoom);
      rendering = false;
      if (this.#artReady) {
        this.#artReady = false;
        scene.refresh(performance.now());
      }
      scene.time = this.time;
      const center = scene.frame(performance.now());
      world.setCamera({ center, zoom: this.#zoom, sampling: 'nearest' });
      rendering = true;
      renderer.submitWorld(world, { clockMillis: Math.floor(now) });
      renderer.render();
      rendering = false;
      this.#drawn = true;
      this.#center = center;
      if (now - this.#looked > LOOK_MS && this.#finds!.look(this.#screen(renderer, scene))) this.#looked = now;
      const target = this.#events.target();
      const spot = target && scene.actor(target.id);
      this.overlay.draw(performance.now(), (at) => this.#place(at, center), spot && { ...target, spot });
    } catch (error) {
      if (rendering) renderers.broke(renderer.backend);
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

  /** The last frame, in the pixels it was drawn with. */
  #screen(renderer: TilewrightRenderer, scene: Scene): Screen {
    const scale = this.canvas.width / this.canvas.clientWidth;
    return {
      width: this.canvas.width, height: this.canvas.height, zoom: this.#zoom,
      place: (spot) => {
        const [x, y] = this.#place(spot, this.#center);
        return [x * scale, y * scale];
      },
      pick: (x, y) => {
        const { object } = renderer.pick(x, y);
        return object === undefined ? undefined : scene.find(object);
      },
    };
  }

  #pick(clientX: number, clientY: number): { placed?: Placed; tile?: readonly [number, number, number] } {
    const { left, top, width } = this.canvas.getBoundingClientRect();
    if (!this.#renderer || !this.#scene?.state || !this.#drawn || width === 0) return {};
    const scale = this.canvas.width / width;
    const [x, y] = [(clientX - left) * scale, (clientY - top) * scale];
    const { object, ground } = this.#renderer.pick(x, y);
    const front = object === undefined ? undefined : this.#scene.find(object);
    // What was found behind a wall can be pointed at through it.
    const behind = front && this.#finds!.at(x, y, front, this.#screen(this.#renderer, this.#scene));
    const placed = behind === undefined ? front : this.#scene.find(behind);
    return { ...(placed && { placed }), ...(ground && { tile: [ground.tile[0], ground.tile[1], ground.level] as const }) };
  }

  #hover(event: PointerEvent): string {
    const { placed } = this.#pick(event.clientX, event.clientY);
    return placed ? describe(placed) : '';
  }
}
