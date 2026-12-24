import assert from 'node:assert/strict';

/** Waits for as long as it takes. A fixed time is too short on a busy machine, whatever it is. */
export async function until(is: () => boolean, what: string): Promise<void> {
  const end = performance.now() + 10_000;
  while (!is()) {
    assert.ok(performance.now() < end, `never came: ${what}`);
    await new Promise((done) => setTimeout(done, 1));
  }
}
