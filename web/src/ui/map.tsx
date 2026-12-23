import { batch, effect, useComputed, useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { framesOf } from '../assets/animations.ts';
import { Missing } from '../assets/client.ts';
import type { Library, RegionMap } from '../assets/library.ts';
import { Uncovered, type Spot } from '../assets/region.ts';
import { around } from '../play/combat.ts';
import { Type } from '../play/items.ts';
import type { Play } from '../play/play.ts';
import type { MapObject } from '../world/map.ts';
import { paint, RADIUS, SIDE } from '../world/minimap.ts';
import { Window } from './parts.tsx';

const FRIEND = '#8fc88a';
const OTHER = '#ff7a70';
const SELF = '#ffffff';

/** Makes a canvas as sharp as the screen, and gives its size in the page's pixels. */
function sharpen(canvas: HTMLCanvasElement): { context: CanvasRenderingContext2D; width: number; height: number } | undefined {
  const [width, height] = [canvas.clientWidth, canvas.clientHeight];
  if (width === 0 || height === 0) return undefined;
  const [across, down] = [Math.round(width * devicePixelRatio), Math.round(height * devicePixelRatio)];
  if (canvas.width !== across || canvas.height !== down) [canvas.width, canvas.height] = [across, down];
  const context = canvas.getContext('2d')!;
  context.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  context.clearRect(0, 0, width, height);
  return { context, width, height };
}

function dot(context: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string): void {
  context.beginPath();
  context.arc(x, y, radius, 0, 2 * Math.PI);
  context.fillStyle = color;
  context.fill();
  context.lineWidth = 1.5;
  context.strokeStyle = 'rgb(0 0 0 / 75%)';
  context.stroke();
}

/** What is around the player, turned like the game's own view: north is up and to the right. */
export function MiniMap({ play, library, open }: { play: Play; library: Library | undefined; open: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!library) return;
    const { colors, animations } = library;
    const color = ({ face, animated }: MapObject) => colors.get(animated ? framesOf(animations[face], animated.direction, animated.flags)[0] ?? 0 : face);
    const ground = document.createElement('canvas');
    ground.width = ground.height = SIDE;
    const draw = () => {
      void colors.changed.value;
      const state = play.map.value;
      const sheet = state && canvas.current && sharpen(canvas.current);
      if (!sheet) return;
      const { context, width } = sheet;
      ground.getContext('2d')!.putImageData(new ImageData(paint(state, color), SIDE, SIDE), 0, 0);
      // The corners of the turned square lie outside the round frame.
      const tile = (width / 2) / RADIUS;
      context.save();
      context.translate(width / 2, width / 2);
      context.rotate(Math.PI / 4);
      context.scale(tile, tile);
      context.imageSmoothingEnabled = false;
      context.drawImage(ground, -SIDE / 2, -SIDE / 2);
      context.restore();
      const place = (x: number, y: number) => [width / 2 + (x - y) * tile * Math.SQRT1_2, width / 2 + (x + y) * tile * Math.SQRT1_2] as const;
      for (const { friend, x, y } of around(state)) dot(context, ...place(x - state.player.x, y - state.player.y), 3, friend ? FRIEND : OTHER);
      dot(context, width / 2, width / 2, 4, SELF);
      context.font = `600 11px ${getComputedStyle(canvas.current!).fontFamily}`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.lineWidth = 3;
      const north = place(0, -RADIUS + 2);
      context.strokeText('N', ...north);
      context.fillStyle = SELF;
      context.fillText('N', ...north);
    };
    const stop = effect(draw);
    // The size follows that of the text.
    const resized = new ResizeObserver(draw);
    resized.observe(canvas.current!);
    return () => { stop(); resized.disconnect(); };
  }, [play, library]);
  return <button class="minimap" aria-label="Around you. Open the map" title="Open the map (M)" onClick={open}><canvas ref={canvas} aria-hidden="true" /></button>;
}

/** Screen pixels per pixel of the picture. */
const ZOOMS = [0.5, 1, 2, 3, 4, 6] as const;
/** Pixels to scroll for a step of these; a notch of a mouse wheel is 50 to 100, a trackpad sends a few at a time. */
const SCROLL = 40;
const LINE = 33;
/** Tiles to the middle of a map. */
const HALF_MAP = 12;

/** The map of the region that the player is in. */
export function MapWindow({ play, library, close }: { play: Play; library: Library | undefined; close: () => void }) {
  const id = useComputed(() => play.map.value?.info.regionId ?? '');
  const name = useComputed(() => play.map.value?.info.region ?? '');
  return (
    <div class="region">
      <Window title={name.value || 'Map'} close={close}>
        {/* Another region starts afresh, so that nothing of one shows by the rules of the other. */}
        <RegionSheet key={id.value} id={id.value} name={name.value} play={play} library={library} />
      </Window>
    </div>
  );
}

/** One region, north up: what the account has seen of it, or all with the item that shows it. */
function RegionSheet({ id, name, play, library }: { id: string; name: string; play: Play; library: Library | undefined }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const whole = useComputed(() => play.items.own.some(({ type, name: its }) => type === Type.REGION_MAP && its === id));
  const region = useSignal<RegionMap | undefined>(undefined);
  const problem = useSignal('');
  const zoom = useSignal(2);
  /** Where the player has moved the map to; undefined while it follows the character. */
  const center = useSignal<Spot | undefined>(undefined);
  const held = useRef<Spot>({ x: 0, y: 0 });
  const pointed = useSignal('');
  const seen = useSignal<Uncovered | undefined>(undefined);
  /** Where the character is on the picture. */
  const self = useComputed<Spot | undefined>(() => {
    const [map, state] = [region.value, play.map.value];
    const corner = state && map?.maps.get(state.info.path);
    return corner && { x: corner.x + (state.position[0] + 0.5) * map!.pixel, y: corner.y + (state.position[1] + 0.5) * map!.pixel };
  });
  /** The middle of what is shown. It stays near what is uncovered. */
  const middle = useComputed<Spot>(() => {
    const box = seen.value?.box;
    const { x, y } = center.value ?? self.value ?? (box ? { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 } : { x: 0, y: 0 });
    if (!box || !center.value) return { x, y };
    return { x: Math.max(box.left, Math.min(box.right, x)), y: Math.max(box.top, Math.min(box.bottom, y)) };
  });

  useEffect(() => {
    let gone = false;
    batch(() => {
      region.value = seen.value = center.value = undefined;
      problem.value = pointed.value = '';
    });
    if (id === '') problem.value = 'There is no map of this place.';
    else library?.region(id).then((loaded) => { if (!gone) region.value = loaded; }, (error: unknown) => {
      if (gone) return;
      problem.value = error instanceof Missing ? `This server has no map of ${name}.` : 'The map could not be loaded. Open it again to try once more.';
      console.warn('no region map:', error);
    });
    return () => { gone = true; };
  }, [library]);

  // Asks for what was seen in earlier games, the nearest first.
  useEffect(() => {
    const map = region.value;
    if (!map || whole.value) return;
    const from = self.peek() ?? { x: 0, y: 0 };
    const far = (path: string) => {
      const { x, y } = map.maps.get(path)!;
      return Math.hypot(x + HALF_MAP * map.pixel - from.x, y + HALF_MAP * map.pixel - from.y);
    };
    play.exploration.want([...map.ground].sort((a, b) => far(a) - far(b)));
    return () => play.exploration.stop();
  }, [region.value, whole.value]);

  useEffect(() => {
    const map = region.value;
    if (!map) return;
    const { picture } = map;
    const shown = document.createElement('canvas');
    [shown.width, shown.height] = [picture.width, picture.height];
    const mask = document.createElement('canvas');
    let frame = 0;
    const uncover = () => {
      const now = new Uncovered(map, picture.width, picture.height, whole.value ? undefined : (path) => play.exploration.get(path));
      [mask.width, mask.height] = [now.columns, now.rows];
      const alpha = new ImageData(now.columns, now.rows);
      now.cells.forEach((value, at) => (alpha.data[at * 4 + 3] = value));
      mask.getContext('2d')!.putImageData(alpha, 0, 0);
      const context = shown.getContext('2d')!;
      context.globalCompositeOperation = 'copy';
      context.imageSmoothingEnabled = false;
      context.drawImage(mask, 0, 0, now.columns * map.pixel, now.rows * map.pixel);
      context.globalCompositeOperation = 'source-in';
      context.drawImage(picture, 0, 0);
      seen.value = now; // Last, since it draws the sheet.
    };
    const draw = () => {
      const sheet = canvas.current && sharpen(canvas.current);
      if (!sheet || !seen.value) return;
      const { context, width, height } = sheet;
      const scale = zoom.value;
      const at = ({ x, y }: Spot) => [width / 2 + (x - middle.value.x) * scale, height / 2 + (y - middle.value.y) * scale] as const;
      context.imageSmoothingEnabled = scale < 1;
      context.drawImage(shown, ...at({ x: 0, y: 0 }), picture.width * scale, picture.height * scale);
      context.font = `600 13px ${getComputedStyle(canvas.current!).fontFamily}`;
      context.textBaseline = 'top';
      context.lineWidth = 3;
      context.strokeStyle = 'rgb(0 0 0 / 80%)';
      context.fillStyle = SELF;
      for (const label of seen.value.labels) label.text.split('\n').forEach((line, row) => {
        const [x, y] = at(label);
        context.strokeText(line, x, y + row * 16);
        context.fillText(line, x, y + row * 16);
      });
      if (self.value) dot(context, ...at(self.value), 5, SELF);
    };
    const stopDrawing = effect(draw);
    // News come many at a time while the history arrives.
    const stopUncovering = effect(() => {
      void [play.exploration.changed.value, whole.value];
      frame ||= requestAnimationFrame(() => { frame = 0; uncover(); });
    });
    const resized = new ResizeObserver(draw);
    resized.observe(canvas.current!);
    return () => { stopDrawing(); stopUncovering(); cancelAnimationFrame(frame); resized.disconnect(); };
  }, [region.value]);

  const nearer = (steps: number) => (zoom.value = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom.value as (typeof ZOOMS)[number]) + steps))]!);
  const point = (event: PointerEvent) => {
    const { left, top, width, height } = canvas.current!.getBoundingClientRect();
    const x = middle.value.x + (event.clientX - left - width / 2) / zoom.value;
    const y = middle.value.y + (event.clientY - top - height / 2) / zoom.value;
    pointed.value = seen.value?.places.find((place) => x >= place.x && y >= place.y && x < place.x + place.width && y < place.y + place.height)?.text ?? '';
  };
  const drag = (event: PointerEvent) => {
    if (!canvas.current!.hasPointerCapture(event.pointerId)) return point(event);
    const [across, down] = [event.clientX - held.current.x, event.clientY - held.current.y];
    if (across === 0 && down === 0) return;
    held.current = { x: event.clientX, y: event.clientY };
    center.value = { x: middle.value.x - across / zoom.value, y: middle.value.y - down / zoom.value };
  };
  const scrolled = useRef(0);
  const scroll = (event: WheelEvent) => {
    event.preventDefault();
    const by = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : LINE);
    scrolled.current = Math.sign(by) === -Math.sign(scrolled.current) ? by : scrolled.current + by;
    if (Math.abs(scrolled.current) < SCROLL) return;
    nearer(-Math.sign(scrolled.current));
    scrolled.current = 0;
  };
  const names = [...new Set([...seen.value?.labels ?? [], ...seen.value?.places ?? []].map(({ text }) => text.replaceAll('\n', ' ')))];
  const said = problem.value || (!region.value ? 'Loading the map…' : !seen.value || seen.value.box ? '' : play.exploration.asking.value ? 'Loading what you have seen…' : 'You have not seen any of it yet.');
  return (
    <>
      <div class="sheet">
        <canvas ref={canvas} role="img" aria-label={`Map of ${name || 'this place'}. ${names.length > 0 ? `Places seen: ${names.join(', ')}` : ''}`}
          onPointerDown={(event) => { point(event); held.current = { x: event.clientX, y: event.clientY }; canvas.current!.setPointerCapture(event.pointerId); }} onPointerMove={drag} onPointerLeave={({ pointerType }) => { if (pointerType !== 'touch') pointed.value = ''; }}
          onWheel={scroll} />
        <p role="status">{said}</p>
      </div>
      <div class="row">
        <p>{pointed.value || <span class="quiet">{region.value && !self.value ? 'You are at a place that this map does not show.' : 'Point at a building, or touch it, for its name.'}</span>}</p>
        {/* Not truly disabled, which would take the focus away. */}
        <button aria-label="Smaller" title="Smaller" aria-disabled={zoom.value === ZOOMS[0]} onClick={() => nearer(-1)}>−</button>
        <button aria-label="Larger" title="Larger" aria-disabled={zoom.value === ZOOMS.at(-1)} onClick={() => nearer(1)}>+</button>
        <button aria-disabled={!self.value || !center.value} onClick={() => (center.value = undefined)}>Find me</button>
      </div>
    </>
  );
}
