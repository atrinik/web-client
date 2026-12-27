import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Heard, Outside } from '../src/play/outside.ts';
import { clockOf } from '../src/play/outside.ts';
import { delayOf, mixOf, Rumble } from '../src/rumble.ts';

const heard = (its: Partial<Heard['air']>, isInside = false): Heard => ({ air: { rain: 0, snow: 0, fog: 0, wind: 0, direction: 0, ...its }, isInside });

test('stronger weather is louder, walls keep some of it out, and snow is silent', () => {
  assert.deepEqual(mixOf(undefined), mixOf(heard({})));
  assert.ok(mixOf(heard({ rain: 90 })).rain > mixOf(heard({ rain: 30 })).rain && mixOf(heard({ rain: 5 })).rain > 0);
  const [out, inside] = [mixOf(heard({ rain: 60, wind: 60 })), mixOf(heard({ rain: 60, wind: 60 }, true))];
  assert.ok(inside.rain < out.rain && inside.wind < out.wind && inside.through < out.through && inside.drops === 0);
  assert.equal(mixOf(heard({ snow: 100 })).rain, 0);
  assert.ok(delayOf(40) > delayOf(3) && delayOf(1000) <= 5);
});

/** Counts what is made, without any sound. */
function start(state = 'suspended', breaks = false) {
  const made: any[] = [];
  const param = (value = 0) => ({ value, setTargetAtTime(to: number) { this.value = to; }, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = (kind: string) => {
    const one = { kind, gain: param(1), frequency: param(), Q: param(), playbackRate: param(1), started: 0, connect: (to: unknown) => to, start() { one.started += 1; }, stop() {} };
    made.push(one);
    return one;
  };
  const context = {
    state, currentTime: 1, sampleRate: 100, destination: {}, resumed: 0, suspended: 0,
    createGain: () => node('gain'), createBiquadFilter: () => node('filter'), createBufferSource: () => node('source'),
    createBuffer: (_: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
    resume: async () => { context.resumed += 1; }, suspend: async () => { context.suspended += 1; },
  };
  const touches: (() => void)[] = [];
  let tick: (() => void) | undefined;
  let opened = 0;
  const rumble = new Rumble(() => {
    opened += 1;
    if (breaks) throw new Error('no sound');
    return context as never;
  }, (run) => touches.push(run), (run) => {
    tick = run;
    return () => (tick = undefined);
  });
  return { rumble, context, made, touches, opened: () => opened, tick: () => tick?.(), ticks: () => tick !== undefined };
}
const outside = (hears: () => Heard | undefined): Outside => ({ today: () => undefined, heard: hears });

test('nothing is made before it can be heard, and a touch is waited for once', () => {
  const { rumble, context, made, touches, opened, tick, ticks } = start();
  let now: Heard | undefined;
  rumble.listen(outside(() => now));
  tick();
  assert.equal(opened(), 0);
  now = heard({ rain: 50 });
  tick();
  tick();
  assert.deepEqual([opened(), touches.length], [1, 1]);
  assert.equal(made.filter(({ kind, started }) => kind === 'source' && started === 1).length, 3);
  touches[0]!();
  assert.ok(context.resumed > 0);
  rumble.listen(undefined);
  assert.deepEqual([ticks(), context.suspended], [false, 1]);
  const { resumed } = context;
  touches[0]!();
  assert.equal(context.resumed, resumed, 'not after it was turned off');
});

test('the sound rests where there is nothing to hear for a while, and comes back', () => {
  const { rumble, context, tick } = start('running');
  let now: Heard | undefined = heard({ rain: 50 });
  rumble.listen(outside(() => now));
  now = undefined;
  tick();
  assert.equal(context.suspended, 0, 'thunder still rolls');
  for (let i = 0; i < 70; i += 1) tick();
  assert.equal(context.suspended, 1);
  [now, context.state] = [heard({ rain: 50 }), 'suspended'];
  tick();
  assert.equal(context.resumed, 1);
});

test('thunder from far away is heard while the sound rests', async () => {
  const { rumble, context, made, tick } = start('running');
  let now: Heard | undefined = heard({ rain: 50 });
  rumble.listen(outside(() => now));
  now = heard({});
  for (let i = 0; i < 70; i += 1) tick();
  context.state = 'suspended';
  // As in a browser, it does not go on at once.
  context.resume = async () => { await null; [context.state, context.resumed] = ['running', context.resumed + 1]; };
  const before = made.length;
  rumble.thunder({ light: 0.5, far: 40 });
  await new Promise((done) => setTimeout(done));
  assert.ok(made.length > before);
  const { suspended } = context;
  for (let i = 0; i < 48; i += 1) tick();
  assert.equal(context.suspended, suspended, 'it rolls out first');
  for (let i = 0; i < 20; i += 1) tick();
  assert.equal(context.suspended, suspended + 1);
});

test('thunder is heard only by whoever listens', () => {
  const { rumble, made } = start('running');
  const count = () => made.filter(({ kind }) => kind === 'source').length;
  rumble.thunder({ light: 1, far: 3 });
  assert.equal(count(), 0);
  rumble.listen(outside(() => heard({ rain: 80 })));
  const before = count();
  rumble.thunder({ light: 1, far: 3 });
  assert.equal(count(), before + 1);
});

test('a browser without such sounds is asked once', (t) => {
  t.mock.method(console, 'warn', () => {});
  const { rumble, opened, tick } = start('running', true);
  rumble.listen(outside(() => heard({ rain: 80 })));
  tick();
  rumble.thunder({ light: 1, far: 3 });
  assert.equal(opened(), 1);
});

test('the clock goes in steps of ten minutes', () => {
  assert.deepEqual([0, 7.5, 9.99, 19 + 59 / 60, 23.999].map((hour) => clockOf({ hour })), ['0:00', '7:30', '9:50', '19:50', '23:50']);
});
