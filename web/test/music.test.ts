import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Music, titleOf, type Sound, type Track } from '../src/music.ts';

class Fake implements Sound {
  volume = 1;
  heard = false;
  closed = false;
  refuse = '';
  async play() {
    if (this.refuse) throw Object.assign(new Error(), { name: this.refuse });
    this.heard = true;
  }
  pause() { this.heard = false; }
  close() { this.heard = false; this.closed = true; }
}

const settled = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function speakers(t: TestContext, refuse = '') {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const opened: { file: string; sound: Fake; signal: AbortSignal; arrive(): void; fail(): void }[] = [];
  const touches: (() => void)[] = [];
  const state = { slow: false, broken: false };
  const index: Record<string, Track> = Object.fromEntries(['a', 'b', 'c', 'd'].map((name) => [`${name}.mid`, { file: `${name}1.ogg`, by: `Maker of ${name}` }]));
  const music = new Music({
    index: async () => { if (state.broken) throw new Error('offline'); return index; },
    open: ({ file }, signal) => new Promise((arrive, fail) => {
      const sound = new Fake();
      sound.refuse = refuse;
      opened.push({ file, sound, signal, arrive: () => arrive(sound), fail: () => fail(new Error('offline')) });
      if (!state.slow) arrive(sound);
    }),
    touched: (run) => touches.push(run),
  });
  music.volume = 0.5;
  const pass = async (ms: number) => { for (let left = ms; left > 0; left -= 50) { t.mock.timers.tick(50); await settled(); } };
  const want = async (name: string | undefined) => { music.want(name); await settled(); };
  const heard = () => opened.filter(({ sound }) => sound.heard).map(({ file }) => file);
  return { music, opened, touches, state, pass, want, heard };
}

test('the music of a place is heard, and fades when the player has stayed in another one', async (t) => {
  const { music, opened, pass, want, heard } = speakers(t);
  await want('a.mid');
  assert.deepEqual([heard(), opened[0]!.sound.volume, music.playing.value], [['a1.ogg'], 0.5, { title: 'A', by: 'Maker of a' }]);
  await want('b.mid');
  await pass(1000);
  await want('a.mid'); // Back over the border.
  await pass(5000);
  assert.deepEqual([opened.length, heard()], [1, ['a1.ogg']]);
  await want('b.mid');
  await pass(1500);
  assert.deepEqual(heard(), ['a1.ogg', 'b1.ogg']);
  await pass(500);
  assert.ok(opened[0]!.sound.volume < 0.3 && opened[0]!.sound.volume > 0.2, `${opened[0]!.sound.volume}`);
  await pass(500);
  assert.deepEqual(heard(), ['b1.ogg']);
});

test('a place without music, or with music that this site does not have, is silent', async (t) => {
  const { music, opened, pass, want, heard } = speakers(t);
  await want('a.mid');
  for (const name of ['no_music', 'jungle.ogg', 'constructor']) {
    await want(name);
    await pass(3000);
    assert.deepEqual([heard(), music.playing.value, music.problem.value, opened.length], [[], undefined, '', 1], name);
  }
  await want('a.mid');
  await pass(1500);
  assert.deepEqual([heard(), opened.length], [['a1.ogg'], 1], 'it goes on without being fetched again');
  await want('b.mid');
  await pass(1600);
  assert.deepEqual(heard(), ['a1.ogg', 'b1.ogg']);
  await want(undefined);
  assert.deepEqual(heard(), [], 'turned off, it is silent at once');
});

test('tracks that arrive after the player has come back do not end the one that is heard', async (t) => {
  const { state, opened, pass, want, heard } = speakers(t);
  await want('a.mid');
  state.slow = true;
  for (const name of ['b.mid', 'c.mid', 'd.mid', 'a.mid']) {
    await want(name);
    await pass(3000);
  }
  for (const { arrive } of opened) arrive();
  await settled();
  assert.deepEqual([heard(), opened.map(({ sound }) => sound.closed), opened.map(({ signal }) => signal.aborted)], [['a1.ogg'], [false, true, true, true], [true, true, true, true]]);
});

test('a step over the border and back does not load a track again', async (t) => {
  const { state, opened, pass, want, heard } = speakers(t);
  state.slow = true;
  await want('a.mid');
  await want('b.mid');
  await pass(200);
  await want('a.mid');
  await pass(3000);
  assert.deepEqual([opened.length, opened[0]!.signal.aborted], [1, false]);
  opened[0]!.arrive();
  await settled();
  assert.deepEqual(heard(), ['a1.ogg']);
});

test('music turned off and on while it is loading is heard once', async (t) => {
  const { state, opened, pass, want, heard } = speakers(t);
  state.slow = true;
  await want('a.mid');
  await want(undefined);
  await want('a.mid');
  for (const { arrive } of opened) arrive();
  await settled();
  assert.deepEqual([heard(), opened.map(({ sound }) => sound.closed)], [['a1.ogg'], [true, false]]);
  await want(undefined);
  await pass(1000);
  assert.deepEqual(heard(), []);
});

test('a track that arrives after the player has left is not heard', async (t) => {
  const { music, state, opened, pass, want, heard } = speakers(t);
  state.slow = true;
  await want('a.mid');
  assert.match(music.problem.value, /loading/);
  await want('no_music');
  opened[0]!.arrive();
  await pass(5000);
  assert.deepEqual(heard(), []);
});

test('only a few tracks are kept', async (t) => {
  const { opened, pass, want } = speakers(t);
  for (const name of ['a.mid', 'b.mid', 'c.mid', 'd.mid']) {
    await want(name);
    await pass(3000);
  }
  assert.deepEqual(opened.map(({ sound }) => sound.closed), [true, false, false, false]);
});

test('where the browser wants a touch first, the music begins with it', async (t) => {
  const { music, opened, touches, want, heard } = speakers(t, 'NotAllowedError');
  await want('a.mid');
  assert.deepEqual([heard(), music.playing.value, touches.length], [[], undefined, 1]);
  assert.match(music.problem.value, /press or tap/);
  opened[0]!.sound.refuse = '';
  touches[0]!();
  await settled();
  assert.deepEqual([heard(), music.problem.value], [['a1.ogg'], '']);
});

test('a touch after the player has turned the music off starts nothing', async (t) => {
  const { opened, touches, want, heard } = speakers(t, 'NotAllowedError');
  await want('a.mid');
  await want(undefined);
  opened[0]!.sound.refuse = '';
  touches[0]!();
  await settled();
  assert.deepEqual(heard(), []);
});

test('a problem is told, and does not last', async (t) => {
  const { music, state, pass, want, heard } = speakers(t);
  state.broken = true;
  await want('a.mid');
  assert.match(music.problem.value, /could not be loaded/);
  state.broken = false;
  await pass(15_000);
  assert.deepEqual([heard(), music.problem.value], [['a1.ogg'], ''], 'it is tried again');
});

test('a track that fails while the player leaves does not come back later', async (t) => {
  const { state, opened, pass, want, heard } = speakers(t);
  state.slow = true;
  await want('a.mid');
  await want('b.mid');
  opened[0]!.fail();
  await settled();
  state.slow = false;
  await pass(20_000);
  assert.deepEqual([heard(), opened.length], [['b1.ogg'], 2]);
});

test('music turned off stays off, whatever failed at the border before', async (t) => {
  const { state, opened, pass, want, heard } = speakers(t);
  state.slow = true;
  await want('a.mid');
  await want('b.mid');
  await want('a.mid');
  opened[0]!.fail();
  await pass(2000); // The way back over the border would load it again now.
  assert.equal(opened.length, 2);
  opened[1]!.fail();
  await settled();
  state.slow = false;
  await want(undefined);
  const tries = opened.length;
  await pass(60_000);
  assert.deepEqual([heard(), opened.length], [[], tries]);
});

test('a browser that does not know the format says so', async (t) => {
  const { music, want } = speakers(t, 'NotSupportedError');
  await want('a.mid');
  assert.deepEqual([music.playing.value, music.problem.value], [undefined, 'This browser cannot play the music.']);
});

test('titles come from file names', () => {
  assert.deepEqual(['town_folk.ogg', 'chether.mid'].map(titleOf), ['Town folk', 'Chether']);
});
