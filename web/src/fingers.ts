import { TILE_HEIGHT, TILE_WIDTH } from './world/grid.ts';

/** A finger that stays longer than this is there to walk, not to tap. */
const TAP_MS = 250;
/** On somebody it is there to choose them, but only after this. */
const CHOOSE_MS = 450;
/** One that goes further than this is, too. */
const FAR = 12;
/** So close to the character there is no direction. */
const NEAR = 22;
/** How far past the border of the next direction the finger goes before that counts, of the 45 degrees that each has. */
const OVER = 6;
/** Two fingers so many times further apart, or closer together, change the size of the world by one step. */
const SPREAD = 1.3;

/** What fingers on the world do. */
export interface Touched {
  tap(x: number, y: number): void;
  /** Walk to where this points on the screen, both -1 to 1; twice 0 stops. */
  steer(right: number, down: number): void;
  /** The same in any direction, in pixels, for a game that can. */
  readonly aim?: ((right: number, down: number) => void) | undefined;
  /** What chooses whoever is there, if anybody is. They may have walked on by the time it is called. */
  someone?(x: number, y: number): (() => void) | undefined;
  /** One size larger, 1, or smaller, -1. */
  resize(step: 1 | -1): void;
  /** Where the character stands on the page. */
  middle(): readonly [number, number];
}

/** The eighth of a circle that a finger points to, clockwise from the right, or none. `before` is the one until now. */
export function towards(right: number, down: number, before?: number): number | undefined {
  if (Math.hypot(right, down) < NEAR) return undefined;
  // The ground lies tilted, so that a step up is shorter on the screen than one to the side.
  const degrees = Math.atan2(down * (TILE_WIDTH / TILE_HEIGHT), right) * (180 / Math.PI);
  if (before !== undefined && Math.abs(((degrees - before * 45 + 540) % 360) - 180) < 22.5 + OVER) return before;
  return (Math.round(degrees / 45) + 8) % 8;
}

/** Tells taps, a finger held to walk and two that pinch apart. The mouse and pens are left alone. */
export function fingers(surface: HTMLElement, touched: Touched, signal: AbortSignal): void {
  const down = new Map<number, readonly [number, number]>();
  let first: readonly [number, number] = [0, 0];
  let hold: ReturnType<typeof setTimeout> | undefined;
  /** `over`: what is left of a pinch, or after somebody was chosen, does nothing. */
  let doing: 'nothing' | 'waiting' | 'walking' | 'pinching' | 'over' = 'nothing';
  let eighth: number | undefined;
  let apart = 0;

  const steer = ([x, y]: readonly [number, number]) => {
    const [middleX, middleY] = touched.middle();
    if (touched.aim) return touched.aim(...(Math.hypot(x - middleX, y - middleY) < NEAR ? [0, 0] as const : [x - middleX, y - middleY] as const));
    eighth = towards(x - middleX, y - middleY, eighth);
    const angle = (eighth ?? 0) * (Math.PI / 4);
    touched.steer(...(eighth === undefined ? [0, 0] as const : [Math.round(Math.cos(angle)), Math.round(Math.sin(angle))] as const));
  };
  const walk = () => {
    doing = 'walking';
    clearTimeout(hold);
    steer([...down.values()][0]!);
  };
  const halt = () => {
    clearTimeout(hold);
    eighth = undefined;
    if (doing === 'walking') (touched.aim ?? touched.steer)(0, 0);
  };
  const forget = () => {
    halt();
    down.clear();
    doing = 'nothing';
  };
  const distance = () => {
    const [[ax, ay], [bx, by]] = [...down.values()] as unknown as [readonly [number, number], readonly [number, number]];
    return Math.hypot(ax - bx, ay - by);
  };
  const on = (type: string, run: (event: PointerEvent) => void) => surface.addEventListener(type, (event) => {
    if ((event as PointerEvent).pointerType === 'touch') run(event as PointerEvent);
  }, { signal });

  on('pointerdown', ({ pointerId, clientX, clientY, isPrimary }) => {
    // No other finger is down then, whatever became of the one before.
    if (isPrimary) forget();
    down.set(pointerId, [clientX, clientY]);
    if (down.size === 1) {
      first = [clientX, clientY];
      doing = 'waiting';
      const choose = touched.someone?.(clientX, clientY);
      hold = choose ? setTimeout(() => {
        doing = 'over';
        choose();
      }, CHOOSE_MS) : setTimeout(walk, TAP_MS);
      return;
    }
    halt();
    doing = down.size === 2 && doing !== 'over' ? 'pinching' : 'over';
    if (doing === 'pinching') apart = distance();
  });
  on('pointermove', ({ pointerId, clientX, clientY }) => {
    if (!down.has(pointerId)) return;
    down.set(pointerId, [clientX, clientY]);
    if (doing === 'waiting' && Math.hypot(clientX - first[0], clientY - first[1]) > FAR) walk();
    else if (doing === 'walking') steer([clientX, clientY]);
    else if (doing === 'pinching') {
      const now = distance();
      const step = now > apart * SPREAD ? 1 : now < apart / SPREAD ? -1 : 0;
      if (step === 0) return;
      apart = now;
      touched.resize(step);
    }
  });
  const lift = (tapped: boolean) => ({ pointerId }: PointerEvent) => {
    if (!down.delete(pointerId)) return;
    const tap = tapped && doing === 'waiting';
    halt();
    doing = down.size === 0 ? 'nothing' : 'over';
    if (tap) touched.tap(...first);
  };
  on('pointerup', lift(true));
  on('pointercancel', lift(false));
  addEventListener('blur', forget, { signal });
  signal.addEventListener('abort', () => clearTimeout(hold));
  // A long touch opens the browser's menu on some phones, which would end the walk.
  surface.addEventListener('contextmenu', (event) => { if (doing !== 'nothing' || (event as PointerEvent).pointerType === 'touch') event.preventDefault(); }, { signal });
}

/** A browser that makes a click of the second finger after all does so within this. */
const AFTER_MS = 100;

/** Lets a finger press buttons while another one walks: browsers make a click of a finger that is alone only. */
export function pressBeside(event: PointerEvent): void {
  if (event.pointerType !== 'touch' || event.isPrimary) return;
  const button = (event.target as Element).closest('button');
  if (!button) return;
  const over = new AbortController();
  const lift = (end: PointerEvent) => {
    if (end.pointerId !== event.pointerId) return;
    over.abort();
    const { left, right, top, bottom } = button.getBoundingClientRect();
    if (end.type === 'pointerup' && end.clientX >= left && end.clientX <= right && end.clientY >= top && end.clientY <= bottom) {
      button.click();
      const again = (click: Event) => { if (click.isTrusted) { click.stopPropagation(); click.preventDefault(); } };
      button.addEventListener('click', again, { capture: true });
      setTimeout(() => button.removeEventListener('click', again, { capture: true }), AFTER_MS);
    }
  };
  addEventListener('pointerup', lift, { signal: over.signal });
  addEventListener('pointercancel', lift, { signal: over.signal });
}
