import { TilewrightRenderer, type World } from '@seraphinastudios/tilewright-render';
import { Art, NO_ART, parseFaces, type ArtIndex, type Pixels } from './assets/art.ts';
import { parseAnimations } from './assets/animations.ts';
import { AssetClient } from './assets/client.ts';
import { Controls } from './controls.ts';
import type { Transport } from './net/transport.ts';
import { Receive } from './protocol/commands.ts';
import type { Packet } from './protocol/framer.ts';
import { VIEW_SIZE, type Session } from './session.ts';
import { Cover, readCover, type CoverLevel } from './world/cover.ts';
import { LayerKind, MapDecoder, type MapState, type MapUpdate } from './world/map.ts';
import { Scene, TILE_HEIGHT, TILE_WIDTH, type Placed } from './world/scene.ts';

const ART = 'art/';
const CLIFF = 26;
const MAXIMUM_SIDE = 2048;
const ZOOMS = [1, 2, 3, 4];

/** Reads a PNG's exact pixels. */
async function decode(png: Blob): Promise<Pixels> {
  // The size stands in the first chunk; a small file can claim a huge picture.
  const head = new DataView(await png.slice(0, 24).arrayBuffer());
  if (head.byteLength < 24 || head.getUint32(0) !== 0x89504e47 || head.getUint32(4) !== 0x0d0a1a0a || head.getUint32(12) !== 0x49484452
    || head.getUint32(16) > MAXIMUM_SIDE || head.getUint32(20) > MAXIMUM_SIDE) throw new Error('not a picture of a sensible size');
  const image = await createImageBitmap(png, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true })!;
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  return { width: image.width, height: image.height, rgba: data };
}

async function artIndex(): Promise<ArtIndex> {
  const response = await fetch(`${ART}index.json`).catch(() => undefined);
  if (!response?.ok || !response.headers.get('content-type')?.includes('json')) return NO_ART;
  const index = await response.json() as ArtIndex;
  return index.schema === NO_ART.schema ? index : NO_ART;
}

export interface GameOptions {
  /** The fixed time of day, until the server's own cycle is shown. */
  readonly hour: number;
  readonly backend?: 'webgpu' | 'webgl2';
}

export interface GameEvents {
  /** What is under the pointer, or nothing. */
  hover(text: string): void;
  place(state: MapState): void;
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
export class Game {
  readonly canvas: HTMLCanvasElement;
  readonly controls: Controls;
  readonly #events: GameEvents;
  readonly #options: GameOptions;
  readonly #decoder = new MapDecoder(VIEW_SIZE, VIEW_SIZE);
  readonly #cover = new Cover();
  /** The roofs that belong to the next map update. */
  #structure: readonly CoverLevel[] | undefined;
  #renderer: TilewrightRenderer | undefined;
  #world: World | undefined;
  #scene: Scene | undefined;
  #running = true;
  #artReady = false;
  /** Something was drawn, so there is something to point at. */
  #drawn = false;
  #zoom = 2;
  readonly #abort = new AbortController();

  constructor(canvas: HTMLCanvasElement, session: Session, options: GameOptions, events: GameEvents) {
    this.canvas = canvas;
    this.#events = events;
    this.#options = options;
    this.controls = new Controls(canvas, session, () => this.#decoder.state, (x, y) => this.#pick(x, y), this.#abort.signal);
    canvas.addEventListener('pointermove', (event) => events.hover(this.#hover(event)), { signal: this.#abort.signal });
    canvas.addEventListener('pointerleave', () => events.hover(''), { signal: this.#abort.signal });
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      const at = ZOOMS.indexOf(this.#zoom) + (event.deltaY < 0 ? 1 : -1);
      this.#zoom = ZOOMS[at] ?? this.#zoom;
    }, { signal: this.#abort.signal, passive: false });
  }

  get scene(): Scene | undefined { return this.#scene; }
  get renderer(): TilewrightRenderer | undefined { return this.#renderer; }
  get world(): World | undefined { return this.#world; }
  get state(): MapState | undefined { return this.#decoder.state; }
  set zoom(zoom: number) { this.#zoom = zoom; }

  /** Loads the server's art lists and starts drawing. Assets are open once the login is done. */
  async start(transport: Transport): Promise<void> {
    const assets = new AssetClient(transport);
    const { backend } = this.#options;
    const creating = TilewrightRenderer.create(this.canvas, backend ? { backend } : {});
    const [renderer, faces, animations, index] = await Promise.all([
      creating,
      assets.text('bmaps').then(parseFaces), assets.text('anims').then(parseAnimations), artIndex(),
    ]).catch((error: unknown) => {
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
      face: (number) => assets.face(number),
      decode: (png) => decode(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' })),
      upload: (id, pixels) => renderer.uploadTexture({ id, ...pixels }),
    }, () => (this.#artReady = true));
    this.#scene = new Scene(this.#world, art, animations, this.#cover, this.#options.hour);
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
    if (packet.command !== Receive.MAP) return false;
    const update = this.#decoder.read(packet.body);
    if (update === undefined) return true;
    const covered = this.#cover.apply(this.#structure, update.state);
    this.#structure = undefined;
    this.#show(update, covered);
    this.#events.place(update.state);
    this.controls.moved(update.state);
    return true;
  }

  #show(update: MapUpdate, covered: ReadonlySet<number>): void {
    this.#scene?.apply(update, covered, performance.now());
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
      world.setCamera({ center: scene.frame(performance.now()), zoom: this.#zoom, sampling: 'nearest' });
      renderer.submitWorld(world, { clockMillis: Math.floor(now) });
      renderer.render();
      this.#drawn = true;
    } catch (error) {
      this.stop();
      this.#events.failed(error instanceof Error ? error.message : 'drawing failed');
      console.error(error);
    }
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
