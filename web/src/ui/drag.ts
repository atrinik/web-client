import type { Quick, QuickSlots } from '../play/quick.ts';

/** How far the pointer goes before a press becomes a drag. */
const FAR = 6;
/** How far something is dragged out of its slot to empty it. */
const AWAY = 60;
/** An unsteady click goes no further than this. */
const CLICK = 16;

/** Lets the mouse carry something into a quick slot, or out of one: `from` is the slot it is in. What is used up only goes out. Fingers scroll instead. */
export function carry(event: PointerEvent, slots: QuickSlots, what: Quick | undefined, from?: number): void {
  if (event.pointerType !== 'mouse' || event.button !== 0) return;
  const icon = (event.currentTarget as Element).querySelector('.icon');
  const [x, y] = [event.clientX, event.clientY];
  const over = new AbortController();
  let shown: HTMLElement | undefined;
  let farthest = 0;
  const stop = () => {
    over.abort();
    shown?.remove();
  };
  const move = ({ clientX, clientY, buttons }: PointerEvent) => {
    if (buttons === 0) return stop();
    farthest = Math.max(farthest, Math.hypot(clientX - x, clientY - y));
    if (farthest < FAR) return;
    if (!shown) {
      shown = document.createElement('div');
      shown.className = 'carried';
      if (icon) shown.append(icon.cloneNode(true));
      document.body.append(shown);
    }
    shown.style.translate = `${clientX}px ${clientY}px`;
  };
  const drop = ({ clientX, clientY }: PointerEvent) => {
    if (!shown) return stop();
    stop();
    const under = document.elementFromPoint(clientX, clientY);
    const slot = under?.closest<HTMLElement>('[data-slot]')?.dataset['slot'];
    // Back where it began it was only an unsteady click.
    if (from !== undefined && slot === String(from) && farthest <= CLICK) return;
    // The click that ends it is no click.
    const click = (one: Event) => { one.stopPropagation(); one.preventDefault(); };
    addEventListener('click', click, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', click, { capture: true }), 0);
    if (slot !== undefined) { if (what) slots.put(Number(slot), what, from); } else if (from !== undefined && !under?.closest('.quick') && Math.hypot(clientX - x, clientY - y) > AWAY) slots.empty(from);
  };
  const { signal } = over;
  addEventListener('pointermove', move, { signal });
  addEventListener('pointerup', drop, { signal });
  addEventListener('pointercancel', stop, { signal });
  addEventListener('blur', stop, { signal });
}
