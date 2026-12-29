import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TilewrightError } from '@seraphinastudios/tilewright-render';
import { Lasting } from '../src/lasting.ts';

const [loss, none, trap] = [new TilewrightError('device-lost', 'gone'), new TilewrightError('backend-unavailable', 'no device'), new TilewrightError('internal', 'a trap')];

/** What happens at each try: it works, it fails without a device, or it fails later with one. */
type Try = 'works' | { readonly without: unknown } | { readonly later: unknown };

function drawing(...tries: Try[]) {
  const did: string[] = [];
  const it = {
    running: true, hasDevice: false, onWait: (): void => {},
    async build() {
      const next = tries.shift()!;
      did.push('build');
      it.hasDevice = next === 'works' || 'later' in next;
      if (next !== 'works') throw 'later' in next ? next.later : next.without;
    },
    clear() { did.push('clear'); it.hasDevice = false; },
    broke() { did.push('broke'); },
    async wait(milliseconds: number) { did.push(`${milliseconds}`); it.onWait(); },
  };
  return { it, did, lasting: new Lasting(it) };
}

test('what fails the first time without a loss is told at once', async () => {
  for (const error of [none, trap, new Error('no list of pictures')]) for (const each of [{ without: error }, { later: error }]) {
    const { did, lasting } = drawing(each);
    await assert.rejects(lasting.start(), (thrown) => thrown === error);
    assert.deepEqual(did, ['build']);
  }
});

test('after a loss everything is made anew', async () => {
  const { did, lasting } = drawing('works', 'works');
  await lasting.start();
  assert.equal(lasting.lost(new Error('a fault of the page')), false);
  assert.equal(lasting.lost(loss), true);
  await lasting.renew();
  assert.deepEqual(did, ['build', 'clear', '500', 'build']);
});

test('that there is no device for a while says nothing against a way to draw', async () => {
  const { did, lasting } = drawing('works', { without: none }, { without: loss }, { without: none }, 'works');
  await lasting.start();
  lasting.lost(loss);
  await lasting.renew();
  assert.deepEqual(did, ['build', 'clear', '500', 'build', 'clear', '1000', 'build', 'clear', '2000', 'build', 'clear', '4000', 'build']);
});

test('if there is none for good, that is told in the end', async () => {
  const { did, lasting } = drawing('works', ...Array.from({ length: 9 }, () => ({ without: none })));
  await lasting.start();
  lasting.lost(loss);
  await assert.rejects(lasting.renew(), (thrown) => thrown === none);
  assert.equal(did.filter((each) => each === 'build').length, 6);
});

test('a device that is taken away before anything was made is waited for too', async () => {
  const { did, lasting } = drawing({ without: loss }, { without: none }, 'works');
  await lasting.start();
  assert.deepEqual(did, ['build', 'clear', '1000', 'build', 'clear', '2000', 'build']);
});

test('a loss while everything is made counts like another, and the third ends it', async () => {
  const { did, lasting } = drawing({ later: loss }, { later: loss }, { later: loss });
  await assert.rejects(lasting.start(), (thrown) => thrown === loss);
  assert.deepEqual(did, ['build', 'clear', '500', 'build', 'broke', 'clear', '500', 'build', 'broke']);
});

test('a breakdown or a fault of the page after a loss is not tried again', async () => {
  for (const each of [{ without: trap }, { later: trap }, { later: new Error('a fault') }]) {
    const { did, lasting } = drawing('works', each);
    await lasting.start();
    lasting.lost(loss);
    await assert.rejects(lasting.renew());
    assert.deepEqual(did.slice(-2), ['500', 'build']);
  }
});

test('whoever leaves meanwhile gets no other device, and hears nothing', async () => {
  const { it, did, lasting } = drawing({ later: loss }, 'works');
  it.onWait = () => (it.running = false);
  await lasting.start();
  assert.deepEqual(did, ['build', 'clear', '500']);
});
