/** How close together, in milliseconds and pixels, two clicks are one double click. */
const SOON = 500;
const NEAR = 6;

let forget = (): void => {};

/**
 * Waits for the second click of a double click. What the first one opens may move the page, so the second counts
 * by its time and place and not by what lies under it then.
 */
export function onSecond({ detail, clientX, clientY, timeStamp }: MouseEvent, run: () => void, page: EventTarget = window): void {
  forget();
  if (detail === 0) return; // By the keyboard.
  const second = (event: Event) => {
    forget();
    const { clientX: x, clientY: y, timeStamp: time } = event as MouseEvent;
    if (time - timeStamp > SOON || Math.abs(x - clientX) > NEAR || Math.abs(y - clientY) > NEAR) return;
    event.stopPropagation();
    event.preventDefault();
    run();
  };
  page.addEventListener('click', second, { capture: true });
  forget = () => {
    page.removeEventListener('click', second, { capture: true });
    forget = () => {};
  };
}
