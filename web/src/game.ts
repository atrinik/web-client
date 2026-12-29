import type { TilewrightRenderer, World } from '@seraphinastudios/tilewright-render';
import { Art, type Pixels } from './assets/art.ts';
import { Figures, type FigureFiles } from './assets/figures.ts';
import { Materials } from './assets/materials.ts';
import { Soils } from './assets/soils.ts';
import { Store } from './assets/store.ts';
import { decode, unpack } from './assets/pixels.ts';
import { ART, type Library } from './assets/library.ts';
import { BOW_MS, partsOf, type Gear } from './assets/looks.ts';
import { Controls, NEAR, type Moving, type Pointed, type Target } from './controls.ts';
import { fingers } from './fingers.ts';
import { Lasting } from './lasting.ts';
import { isLoss } from './losses.ts';
import type { WorldView } from './play/play.ts';
import type { Worn } from './play/worn.ts';
import { Poses } from './posing.ts';
import { renderers, type Backend } from './renderer.ts';
import { ZOOMS } from './settings.ts';
import { slow, type Frame } from './slow.ts';
import { Finds, type Screen } from './world/finds.ts';
import { STRETCH } from './world/ground.ts';
import { LayerKind, type MapState, type MapUpdate } from './world/map.ts';
import { Mist } from './world/mist.ts';
import { Names } from './world/names.ts';
import { Bars } from './world/bars.ts';
import { Signs } from './world/signs.ts';
import { Overlay, type Spot } from './world/overlay.ts';
import { Stage, type Amount } from './world/magic/stage.ts';
import { Skies } from './world/magic/skies.ts';
import { Weather } from './world/magic/weather.ts';
import { Mason } from './world/walls.ts';
import { fixed, type SkyTime } from './world/sky.ts';
import type { Flash, Live, WorldSource } from './world/source.ts';
import { Scene, type Placed } from './world/scene.ts';
import { TILE_HEIGHT, TILE_WIDTH } from './world/grid.ts';
import { Veil } from './veil.ts';

/** How long the first view waits for its pictures, and how often it looks for them. */
const [PICTURES_MS, PICTURES_LOOK_MS] = [15_000, 16];
/** Milliseconds between two takings-up of more of the world, which cast the shadows anew. */
const FILL_MS = 100;
/** And between two rounds of looking at what is hidden behind the scenery. */
const LOOK_MS = 250;

export interface GameOptions {
  /** A time of day to stay at, instead of the server's. */
  readonly hour?: number;
  readonly backend?: Backend;
  /** Where keys that walk are typed: the whole page, unless it has other uses for them. */
  readonly keys?: EventTarget;
  /** What the canvas is, for those who cannot see it. */
  readonly label?: string;
}

export interface GameEvents {
  /** Whom to mark. */
  target(): { readonly id: number; readonly name: string; readonly color: string; readonly health: number | undefined } | undefined;
  /** What the player's character wears, the same list while nothing changes. */
  worn?(): readonly Worn[] | undefined;
  /** What is under the pointer, or nothing. */
  hover(text: string): void;
  /** More of the world is known, without a word from the server. */
  filled(): void;
  /** The player chose another size with the wheel or two fingers. */
  zoomed(zoom: number): void;
  /** Takes the wheel and two fingers over: one step larger, 1, or smaller, -1. */
  resize?(step: 1 | -1): void;
  failed(reason: string): void;
  /** The graphics device was lost, and the world is dark until everything is drawn with another; or it shows again. */
  renewing?(isDark: boolean): void;
  /** Another frame begins; tells how the one before went. */
  framed?(frame: Frame): void;
  /** Lightning has struck, also while no flash shows. */
  struck?(flash: Flash): void;
  /** A frame has just been drawn, and can still be copied from the canvas. */
  drawn?(): void;
}

/** What to call an object that has no name on the wire. */
export function describe({ object }: Placed): string {
  if (object.name) return object.name;
  if (object.door) return 'Door';
  if (object.exit) return 'Way out';
  const kind = object.layer % 7;
  return kind === LayerKind.ITEM || kind === LayerKind.ITEM2 ? 'Something on the ground' : '';
}

/** So long the picture stays as it is after lightning has lit it. Areas side by side can have a storm each. */
const DARK_MS = 3000;

/** Shows the world of one game session on a canvas and lets the player act in it. */
export class Game implements WorldView {
  /** What to put on the page: the canvas and the marks over it. */
  readonly view = document.createElement('div');
  canvas = document.createElement('canvas');
  /** Holds the canvas, which may have to be replaced, and takes the player's input for it. */
  readonly #surface = document.createElement('div');
  readonly overlay = new Overlay();
  readonly #bars = new Bars();
  readonly #signs = new Signs();
  /** How often the player was taken elsewhere. */
  #jumps: number | undefined;
  readonly #names = new Names();
  readonly #mist = new Mist();
  readonly controls: Controls;
  readonly #events: GameEvents;
  readonly #options: GameOptions;
  #filled = 0;
  readonly #source: WorldSource;
  #renderer: TilewrightRenderer | undefined;
  #world: World | undefined;
  #scene: Scene | undefined;
  #finds: Finds | undefined;
  #looked = 0;
  /** The middle of the last frame. */
  #center: readonly [number, number] = [0, 0];
  #running = true;
  #artReady = false;
  readonly #veil = new Veil();
  #art: Art | undefined;
  #figures: Figures | undefined;
  #materials: Materials | undefined;
  #soils: Soils | undefined;
  /** What worn things show, by the number of their picture. */
  #partsOf: ((worn: Worn) => Gear['parts']) | undefined;
  #worn: readonly Worn[] | undefined;
  #gear: Gear | undefined;
  readonly #poses = new Poses();
  /** Whether the figures that were there last are for windows too. */
  #wears = false;
  /** Where the pointer is on the page, while it is on the world. */
  #pointer: readonly [number, number] | undefined;
  /** Something was drawn, so there is something to point at. */
  #drawn = false;
  #zoom: number = 2;
  /** Whether edges are to be smooth, and what the renderer was told last. */
  smooth = false;
  #smoothed = false;
  /** How much of the effects of magic and fights shows. */
  effects: Amount = 'still';
  weather: WorldView['weather'] = { share: 'off', thinned: 1 };
  #skies: Skies | undefined;
  /** Milliseconds that the page worked for the world since the last frame began. */
  #worked = 0;
  readonly #abort = new AbortController();
  /** Ends with the renderer. */
  #ends: AbortController | undefined;
  /** How it is drawn, or was until the device was lost. */
  #backend: Backend | undefined;
  /** The next frame. */
  #next = 0;

  constructor(source: WorldSource, moving: Moving, options: GameOptions, events: GameEvents) {
    this.#source = source;
    source.shows = (update, covered) => {
      const since = performance.now();
      // With each frame it goes on by itself, but nobody is to see a new place in the light of another time.
      if (update.reset) this.#scene?.arrive(this.time);
      this.#show(update, covered);
      this.#worked += performance.now() - since;
    };
    const surface = this.#surface;
    surface.className = 'surface';
    this.#options = options;
    this.#fresh();
    this.view.className = 'world';
    this.overlay.element.prepend(this.#names.element, this.#bars.element, this.#signs.element);
    this.view.append(surface, this.#mist.element, this.overlay.element);
    this.#events = events;
    this.controls = new Controls(surface, moving, (x, y) => this.#target(x, y), this.#abort.signal, options.keys);
    surface.addEventListener('pointermove', (event) => { if (event.pointerType !== 'touch') events.hover(this.#hover(event)); }, { signal: this.#abort.signal });
    surface.addEventListener('pointerleave', () => events.hover(''), { signal: this.#abort.signal });
    for (const type of ['pointerenter', 'pointermove', 'pointerdown', 'pointerleave'] as const) surface.addEventListener(type, ({ pointerType, clientX, clientY }) => {
      this.#pointer = type === 'pointerleave' || pointerType === 'touch' ? undefined : [clientX, clientY];
    }, { signal: this.#abort.signal });
    surface.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.#resize(event.deltaY < 0 ? 1 : -1);
    }, { signal: this.#abort.signal, passive: false });
    fingers(surface, {
      tap: (x, y) => moving.click(this.#target(x, y)),
      steer: (right, down) => this.controls.steer(right, down),
      someone: (x, y) => {
        const target = this.#target(x, y);
        return moving.isSomeone?.(target) ? () => moving.choose?.(target) : undefined;
      },
      ...(moving.aim && { aim: (right: number, down: number) => moving.aim!(right, down) }),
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
  get state(): MapState | undefined { return this.#source.state; }
  get zoom(): number { return this.#zoom; }
  set zoom(zoom: number) { this.#zoom = zoom; }
  /** How many pictures are on their way. */
  get pending(): number { return (this.#art?.pending ?? 0) + (this.#materials?.pending ?? 0) + (this.#soils?.pending ?? 0) + (this.#scene?.pending ?? 0); }
  get running(): boolean { return this.#running; }

  /** Also while everything is drawn anew after a loss: windows that open meanwhile get their pictures later. */
  get pose(): WorldView['pose'] {
    return this.#wears ? (...asked) => this.#poses.add(...asked) : undefined;
  }

  get knows(): WorldView['knows'] { return this.#figures?.wears ? ({ animation, gear }) => this.#figures?.body(animation, gear?.chosen) !== undefined : undefined; }

  #resize(step: 1 | -1): void {
    if (this.#events.resize) return this.#events.resize(step);
    this.#zoom = ZOOMS[(ZOOMS as readonly number[]).indexOf(this.#zoom) + step] ?? this.#zoom;
    this.#events.zoomed(this.#zoom);
  }

  /** Puts a new canvas in the place of the one before. */
  #fresh(): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.id = 'world';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', this.#options.label ?? 'The game world. Walk with the arrow keys or W, A, S and D.');
    canvas.style.opacity = this.#opacity;
    this.#surface.replaceChildren(canvas);
    return (this.canvas = canvas);
  }

  /** Starts drawing with the server's art, once more if the device is lost meanwhile. */
  async start(loading: Promise<Library>): Promise<void> {
    this.#loading = loading;
    await this.#lasting.start();
  }

  #loading: Promise<Library> | undefined;
  readonly #lasting = new Lasting((({ game }) => ({
    get running() { return game.#running; },
    get hasDevice() { return game.#renderer !== undefined; },
    build: () => game.#build(game.#loading!),
    clear: (error: unknown) => game.#darken(error),
    broke: () => game.#broke(game.#backend),
    wait: (milliseconds: number) => game.#wait(milliseconds),
  }))({ game: this }));

  /** That way to draw failed. */
  #broke(backend: Backend | undefined): void {
    if (backend) renderers.broke(backend);
    slow.giveUp();
  }

  /** Forgets everything that was made with a lost device. */
  #darken(error: unknown): void {
    console.warn('there is no graphics device, so everything is drawn anew:', error);
    this.#clear();
    this.overlay.clear();
    this.overlay.element.style.visibility = 'hidden';
    this.#veil.dark = 1;
    this.#shade();
  }

  async #wait(milliseconds: number): Promise<void> {
    const { signal } = this.#abort;
    /** Settles with an event, or when the game is left. */
    const until = (begin: (done: () => void) => void) => new Promise<void>((done) => {
      if (signal.aborted) return done();
      signal.addEventListener('abort', () => done(), { once: true });
      begin(done);
    });
    await until((done) => { setTimeout(done, milliseconds); });
    while (document.hidden && this.#running) await until((done) => document.addEventListener('visibilitychange', done, { signal, once: true }));
  }

  /** Draws on with another device. */
  async #renew(): Promise<void> {
    this.#events.renewing?.(true);
    try {
      await this.#lasting.renew();
      if (this.#running) this.#events.renewing?.(false);
    } catch (error) {
      if (this.#running) this.#fail(error);
    }
  }

  #fail(error: unknown): void {
    this.stop();
    this.#events.failed(error instanceof Error ? error.message : 'drawing failed');
    console.error(error);
  }

  async #build(loading: Promise<Library>): Promise<void> {
    // Nobody waits any longer for a world that was left, so that its renderer goes too.
    const { signal } = this.#abort;
    const ready = this.#source.ready && Promise.race([this.#source.ready, new Promise<void>((done) => { signal.aborted ? done() : signal.addEventListener('abort', () => done(), { once: true }); })]);
    this.#smoothed = this.smooth;
    const creating = renderers.create(() => this.#fresh(), this.#options.backend, this.smooth);
    const [renderer, { client, faces, animations, index, colors, figures, kinds, land }] = await Promise.all([creating, loading, ready]).catch((error: unknown) => {
      void creating.then((unused) => unused.destroy(), () => {});
      throw error;
    });
    if (!this.#running) return renderer.destroy();
    this.#renderer = renderer;
    this.#backend = renderer.backend;
    const ends = this.#ends = new AbortController();
    const world = this.#world = renderer.world({
      projection: { kind: 'isometric', tileWidth: TILE_WIDTH, tileHeight: TILE_HEIGHT },
      clearColor: [0, 0, 0, 1], stretch: STRETCH, cutAtFloors: true,
    });
    const arrived = () => { this.#artReady = true; };
    const store = this.#store = new Store({ upload: (id, pixels) => renderer.uploadTexture({ id, ...pixels }) }, () => {
      this.#art?.retry();
      // Walls, roofs and rock are made anew for it.
      if (this.#materials) this.#materials.version += 1;
      this.#artReady = true;
    });
    const upload = (id: number, pixels: Pixels) => store.upload(id, pixels);
    const atlas = async (file: string) => {
      const response = await fetch(ART + file);
      if (!response.ok) throw new Error(`no atlas ${file}`);
      return response.blob();
    };
    const art: Art = new Art(faces, index, {
      atlas: async (file) => unpack(await atlas(file)),
      // The browser has kept the file.
      cut: async (file, ...place) => decode(await atlas(file), place),
      face: (number) => client.face(number),
      item: async (file) => {
        const response = await fetch(file);
        if (!response.ok) throw new Error(`no picture ${file}`);
        return decode(await response.blob());
      },
      decode: (png) => decode(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' })),
      upload,
      colors,
      signal: ends.signal,
    }, arrived);
    this.#art = art;
    const materials = this.#materials = new Materials(kinds?.pictures ?? {}, async (file) => {
      const response = await fetch(file);
      if (!response.ok) throw new Error(`no picture ${file}`);
      return decode(await response.blob());
    }, arrived);
    materials.fine = this.#zoom > 1;
    const mason = new Mason(upload, kinds, materials, store.grey);
    if (figures?.looks) this.#partsOf = ({ slot, face }) => partsOf(figures.looks!, slot, faces[face]?.name ?? '');
    this.#scene = new Scene(this.#world, art, animations, this.#source.cover, mason, this.#dressing(renderer, (id, pixels) => store.clear(id, pixels), figures));
    if (land) this.#scene.soils = this.#soils = new Soils(land, {
      file: async (name) => {
        const response = await fetch(name);
        if (!response.ok) throw new Error(`no picture ${name}`);
        return response.blob();
      },
      decode, upload, remove: (texture) => { renderer.removeTexture(texture); }, set: (number, picture) => world.setGroundPicture(number, picture),
    });
    const soils = this.#soils;
    if (soils) soils.fine = this.#zoom > 1;
    store.relief = (bytes) => soils?.relieve(bytes) ?? 0;
    this.#finds = new Finds(this.#scene, ({ level, x, y, object }) => this.#source.fixed(level, x, y, object));
    this.#scene.time = this.time;
    if (this.#source.magic) this.#scene.stage = new Stage(this.#world, (file) => renderer.effect(file), this.#source.magic);
    if (this.#source.weather !== undefined) this.#scene.weather = new Weather(this.#world, (file) => renderer.effect(file));
    if (this.#source.skies) this.#skies = new Skies(this.#world, (file) => renderer.effect(file));
    this.#scene.enchant(this.effects);
    if (this.#source.ready) this.#source.view(this.canvas.clientWidth * devicePixelRatio / this.#zoom, this.canvas.clientHeight * devicePixelRatio / this.#zoom);
    while (this.#source.fill());
    const { state } = this;
    // Whatever arrived while loading shows at once.
    if (state) this.#show({ state, reset: true, changed: new Map(), hits: [] }, new Set());
    // Nobody is to begin in an old picture and change it before the player's eyes. Whoever waits for the whole place also wants its pictures to show together.
    for (const since = performance.now(); this.#running && performance.now() - since < PICTURES_MS;) {
      // They come into the world with the first frame.
      this.#scene.expect(this.#source.others?.(performance.now()) ?? [], this.#zoom);
      this.#dress(performance.now());
      this.#scene.screen = [this.canvas.clientWidth * devicePixelRatio / this.#zoom, this.canvas.clientHeight * devicePixelRatio / this.#zoom];
      this.#scene.prepare(PICTURES_LOOK_MS);
      // Without a map nobody knows yet who is there.
      if ((this.state || !this.#figures) && !this.#scene.dressing && (this.#source.ready ? this.pending : this.#scene.pending + (this.#soils?.pending ?? 0)) === 0) break;
      await new Promise((done) => setTimeout(done, PICTURES_LOOK_MS));
    }
    if (!this.#running) return;
    // Whoever is still without a picture has the old one soon.
    if (this.#figures) this.#figures.opened = true;
    materials.rest();
    this.#soils?.rest();
    this.overlay.element.style.visibility = '';
    this.#next = requestAnimationFrame(this.#frame);
  }

  /** The pictures of people, unless the page has none or this device cannot show them. */
  #dressing(renderer: TilewrightRenderer, upload: ConstructorParameters<typeof Figures>[1], files: FigureFiles | undefined): Figures | undefined {
    try {
      this.#figures = files && new Figures(renderer, upload, files);
      this.#wears = this.#figures?.wears ?? false;
      return this.#figures;
    } catch (error) {
      console.warn('people keep their old pictures:', error);
      return undefined;
    }
  }

  /** Gives the renderer the pictures of the map. */
  #store: Store | undefined;

  stop(): void {
    this.#running = false;
    this.#abort.abort();
    this.#names.stop();
    this.#clear();
  }

  /** Lets go of the renderer and everything made with it. */
  #clear(): void {
    cancelAnimationFrame(this.#next);
    this.#ends?.abort();
    this.#store?.stop();
    this.#renderer?.destroy();
    this.#figures?.destroy();
    this.#poses.renew();
    this.#renderer = this.#world = this.#scene = this.#finds = this.#skies = this.#store = this.#art = this.#materials = this.#soils = this.#figures = undefined;
    this.#drawn = this.#artReady = false;
  }

  get #opacity(): string { return this.#veil.dark === 0 ? '' : `${1 - this.#veil.dark}`; }

  /** Shows the world as dark as it is to be. */
  #shade(): void {
    this.canvas.style.opacity = this.#mist.element.style.opacity = this.#names.element.style.opacity = this.#bars.element.style.opacity = this.#signs.element.style.opacity = this.#opacity;
  }

  /** Where sun and moon stand now. */
  get time(): SkyTime {
    return this.#options.hour === undefined ? this.#source.time : fixed(this.#options.hour);
  }

  #show(update: MapUpdate, covered: ReadonlySet<number>): void {
    const [scene, now] = [this.#scene, performance.now()];
    if (!scene) return;
    if (update.reset) this.overlay.clear();
    scene.apply(update, covered, now);
    this.overlay.hits(update, scene, now);
  }

  readonly #frame = (now: number): void => {
    if (!this.#running) return;
    this.#next = requestAnimationFrame(this.#frame);
    const since = performance.now();
    const { dark } = this.#veil;
    const { pending } = this;
    this.#veil.frame(now, this.#source.hidden === true, pending);
    this.#events.framed?.({ now, own: this.#worked, away: !this.#drawn || this.#veil.dark > 0 || document.hidden, loading: pending > 0 });
    this.#worked = 0;
    if (dark !== this.#veil.dark) this.#shade();
    const all = now - this.#filled > FILL_MS;
    if ((all || this.#source.rest) && this.#veil.fills) {
      const update = this.#source.fill(all);
      if (update) {
        if (all) this.#filled = now;
        // Its roofs are those of whole maps, which tell by their version when they change.
        this.#show(update, new Set());
        this.#events.filled();
      }
      // A place that waits for its time is not there yet.
      if (all && !this.#source.hidden) this.#veil.filled(now);
    }
    this.draw(now);
    this.#worked += performance.now() - since;
  };

  /** Gives people their pictures, and the player's character what it wears. */
  #dress(now: number): void {
    const worn = this.#events.worn?.();
    if (this.#partsOf && worn !== this.#worn) [this.#worn, this.#gear] = [worn, worn && { parts: worn.flatMap(this.#partsOf), conditions: [] }];
    this.#scene!.dress(Math.floor(now), this.#zoom, this.#gear, performance.now() - (this.#source.shot ?? -Infinity) < BOW_MS, this.#source.seats?.(now));
  }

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
      if (this.smooth !== this.#smoothed) renderer.setSmoothEdges(this.#smoothed = this.smooth);
      if (width !== renderer.width || height !== renderer.height) renderer.resize(width!, height!);
      this.#source.view(width! / this.#zoom, height! / this.#zoom);
      scene.screen = [width! / this.#zoom, height! / this.#zoom];
      rendering = false;
      const { version } = this.#materials!;
      this.#materials!.fine = this.#zoom > 1;
      if (this.#soils) this.#soils.fine = this.#zoom > 1;
      if (this.#artReady || this.#materials!.version !== version) {
        this.#artReady = false;
        scene.refresh(performance.now(), this.#drawn && this.#veil.dark < 1);
      }
      const own = this.#source.own?.(now, this.#veil.dark === 1);
      // After the step that this may bring, which a new sky waits for.
      scene.time = this.time;
      // Numbers belong to where the player was.
      const jumped = own?.jump !== this.#jumps;
      if (jumped) this.overlay.clear();
      this.#jumps = own?.jump;
      scene.enchant(this.effects);
      const center = scene.frame(performance.now(), own, this.#source.others?.(now), this.#zoom);
      world.setCamera({ center, zoom: this.#zoom, sampling: 'nearest' });
      rendering = true;
      this.#dress(now);
      if (this.#poses.size > 0 && this.#figures) this.#poses.draw(renderer, this.#figures, this.canvas);
      rendering = false;
      // A burning blade goes with the picture that shows, so everybody has theirs before.
      scene.cast(Math.floor(now), performance.now());
      scene.blow(this.#source.weather ?? '', Math.floor(now));
      this.#blow(scene, now, center);
      rendering = true;
      renderer.submitWorld(world, { clockMillis: Math.floor(now) });
      renderer.render();
      rendering = false;
      scene.drawn();
      this.#drawn = true;
      this.#center = center;
      if (now - this.#looked > LOOK_MS && this.#finds!.look(this.#screen(renderer, scene))) this.#looked = now;
      const target = this.#events.target();
      const spot = target && scene.actor(target.id);
      // Asked for once: with each new name in between, the page would be laid out anew.
      const size = { width: this.canvas.clientWidth, height: this.canvas.clientHeight };
      // Only where there is weather that hides something.
      if (this.#source.sight) this.#shroud(scene, now, own, center, size, jumped);
      const [labels, on] = [[...scene.labels()], (at: Spot) => this.#place(at, center, size)];
      this.#names.draw(now, labels, on, size);
      this.#bars.draw(labels, on);
      const signs = this.#source.signs?.(now);
      if (signs) this.#signs.draw(labels, signs, on, (key) => this.#names.top(key));
      this.overlay.draw(performance.now(), (at) => this.#place(at, center), spot && { ...target, spot });
      this.#events.drawn?.();
    } catch (error) {
      if (isLoss(error)) {
        if (this.#lasting.lost(error)) return void this.#renew();
      } else if (rendering) {
        this.#broke(renderer.backend);
      }
      this.#fail(error);
    }
  }

  /** How many effects the weather is made of now, for tests. */
  get weatherCount(): number { return this.#skies?.count ?? 0; }

  /** When lightning last lit the picture. */
  #lit = -Infinity;

  /** Shows the weather of the areas around, and lightning. */
  #blow(scene: Scene, now: number, center: readonly [number, number]): void {
    const climes = this.#source.skies?.(now);
    const { share, thinned } = this.weather;
    if (scene.state) this.#skies?.frame(scene.state, (level) => scene.shows(level), climes, Math.floor(now), share, thinned, {
      center, width: this.canvas.width / this.#zoom, height: this.canvas.height / this.#zoom,
    });
    for (const flash of this.#source.flashes?.(now) ?? []) {
      this.#events.struck?.(flash);
      if (share !== 'all') continue;
      if (flash.at && scene.shows(flash.at.level)) this.#skies?.strike(flash.at, Math.floor(now));
      const bright = (part: number) => `brightness(${1 + part * flash.light})`;
      // Twice in half a second, and then not for a while, wherever else it strikes: more than three a second can harm somebody.
      if (now - this.#lit < DARK_MS) continue;
      this.#lit = now;
      this.canvas.animate([{ filter: bright(0) }, { filter: bright(0.75), offset: 0.08 }, { filter: bright(0.15), offset: 0.3 }, { filter: bright(0.4), offset: 0.4 }, { filter: bright(0) }], 550);
    }
  }

  /** Draws the fog that hides what is further away. */
  #shroud(scene: Scene, now: number, own: Live | undefined, center: readonly [number, number], size: { readonly width: number; readonly height: number }, jumped: boolean): void {
    const [x, y] = [own?.x ?? center[0], own?.y ?? center[1]];
    const middle = this.#place({ x, y, height: scene.spot(x, y, own?.level ?? 0).height }, center, size);
    // As far to the side as down along the ground, whichever way the view is turned.
    this.#mist.frame(now, this.#source.sight!(now), this.time, jumped, middle, (tiles) => {
      const [part, to] = [tiles / Math.SQRT2, ([x, y]: readonly [number, number]) => this.#place({ x: center[0] + x, y: center[1] + y, height: 0 }, center, size)];
      return [to([part, -part])[0] - to([0, 0])[0], to([part, part])[1] - to([0, 0])[1]];
    });
  }

  /** Where a spot is on the page, seen from the canvas's corner. */
  #place({ x, y, height: up }: Spot, center: readonly [number, number], { width, height } = { width: this.canvas.clientWidth, height: this.canvas.clientHeight }): readonly [number, number] {
    const scale = this.#zoom / devicePixelRatio;
    const [dx, dy] = [x + 0.5 - center[0], y + 0.5 - center[1]];
    return [
      width / 2 + (dx - dy) * (TILE_WIDTH / 2) * scale,
      height / 2 + ((dx + dy) * (TILE_HEIGHT / 2) - up) * scale,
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

  /** Where a spot was in the last frame, in the page's pixels from the canvas's corner. */
  locate(spot: Spot): readonly [number, number] { return this.#place(spot, this.#center); }

  /** What is at a point of the page. */
  pick(clientX: number, clientY: number): { placed?: Placed; tile?: readonly [number, number, number] } {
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

  /** The same for a click, which may also be on a sign above somebody. */
  #target(clientX: number, clientY: number): Target {
    const { left, top } = this.canvas.getBoundingClientRect();
    const who = this.#signs.at(clientX - left, clientY - top);
    return { ...this.pick(clientX, clientY), ...(who !== undefined && { who }) };
  }

  pointed(): Pointed | undefined {
    if (!this.#pointer) return undefined;
    const [x, y] = this.#pointer;
    const { left, top, width, height } = this.canvas.getBoundingClientRect();
    const towards = [x - left - width / 2, y - top - height / 2] as const;
    return { ...this.#target(x, y), ...(Math.hypot(...towards) >= NEAR && { towards }) };
  }

  #hover(event: PointerEvent): string {
    const { placed } = this.pick(event.clientX, event.clientY);
    return placed ? describe(placed) : '';
  }
}
