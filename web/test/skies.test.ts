import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Effect, EffectInput, World } from '@seraphinastudios/tilewright-render';
import { FakeWorld } from './fake-world.ts';
import { formed, isInView, Skies, surroundings, type Air, type Climes, type Share } from '../src/world/magic/skies.ts';
import { tileKey, type MapState, type Tile } from '../src/world/map.ts';

const air = (its: Partial<Air>): Air => ({ rain: 0, snow: 0, fog: 0, wind: 0, direction: 0, ...its });
const everywhere = (its: Partial<Air>, isDry: Climes['isDry'] = () => false): Climes => {
  const all = air(its);
  return { air: () => all, isDry };
};
const FULL = { height: 0, objects: new Map([[0, {}]]) } as unknown as Tile;
function place(x = 0, levels: readonly number[] = [0], generation = 1): MapState {
  const tiles = new Map<number, Tile>();
  for (let ty = -30; ty <= 30; ty += 1) for (let tx = x - 30; tx <= x + 30; tx += 1) tiles.set(tileKey(tx, ty), FULL);
  return { generation, player: { x, y: 0, level: 0, subLayer: 0 }, levels: new Map(levels.map((level) => [level, tiles])) } as unknown as MapState;
}

function start() {
  const world = new FakeWorld();
  const skies = new Skies(world as unknown as World, (file: EffectInput) => ({ file, longestLifeMillis: 6000, lengthMillis: 400 }) as unknown as Effect);
  const shown = () => [...world.effects.values()] as any[];
  const frame = (state: MapState, climes: Climes | undefined, clock: number, share: Share = 'all', shows = (_: number) => true) => skies.frame(state, shows, climes, clock, share);
  return { world, skies, shown, frame, going: () => shown().filter(({ end }) => end === undefined), named: (name: string) => shown().filter(({ effect }) => effect.file.name === name) };
}

test('stronger rain has more drops, and wind takes them along', () => {
  const form = { kind: 'rain', part: 'falling', side: 1, wind: 0, toward: 0, density: 1, isHazy: false } as const;
  const drops = (step: number, wind: 0 | 1 | 2 = 0, toward = 0) => (formed({ ...form, step, wind, toward }) as any).emitters[0];
  for (let step = 2; step <= 5; step += 1) assert.ok(drops(step).births.per_second > drops(step - 1).births.per_second);
  assert.equal(drops(3).aim, undefined);
  const [x, y] = drops(3, 2, 2).aim.toward;
  assert.deepEqual([Math.round(x), Math.abs(Math.round(y))], [1, 0], 'a quarter of a turn from north is east');
  assert.ok(drops(3, 2).out[0] > drops(3, 1).out[1]);
});

test('nothing falls under a roof, and nothing at all without weather', () => {
  const { shown, frame } = start();
  frame(place(), everywhere({}), 0);
  assert.equal(shown().length, 0);
  frame(place(), everywhere({ rain: 60 }, () => true), 1000);
  assert.equal(shown().length, 0);
  frame(place(), everywhere({ rain: 60 }, (_, x) => x >= 0), 2000);
  assert.ok(shown().length > 0);
  assert.ok(shown().every(({ position: [x] }) => x < 1));
});

test('while nothing falls nobody asks for roofs, and then only once for each tile', () => {
  const { skies, shown } = start();
  let asked: string[] = [];
  const climes = (its: Partial<Air>) => everywhere(its, (level, x, y) => (asked.push(`${level} ${x} ${y}`), x === 3));
  const frame = (x: number, its: Partial<Air>, clock: number) => skies.frame(place(x), () => true, climes(its), clock, 'all');
  for (let x = 0; x < 5; x += 1) frame(x, { rain: 2, wind: 90 }, 1000 + x * 100);
  assert.deepEqual(asked, []);
  frame(4, { rain: 60 }, 2000);
  assert.ok(shown().length > 0 && shown().every(({ startMillis }) => startMillis === 2000), 'it begins now where the player has walked meanwhile');
  asked = [];
  frame(5, { rain: 60 }, 3000);
  assert.ok(asked.length > 0);
  assert.equal(new Set(asked).size, asked.length);
});

test('weather that is only at the edge of what the player sees is found', () => {
  const [rains, none] = [air({ rain: 90 }), air({})];
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) for (let from = 0; from <= 50; from += 1) {
    const climes: Climes = { air: (_, x, y) => (x * dx + y * dy >= from ? rains : none), isDry: () => false };
    const { skies, shown } = start();
    skies.frame(place(), () => true, climes, 1000, 'all');
    // What each square has on average, asked for without looking first whether anything falls.
    const around = surroundings(climes, 0);
    let expected = false;
    for (let y = -20; y <= 28; y += 8) for (let x = -20; x <= 28; x += 8) expected ||= (around(x, y)?.rain ?? 0) >= 3;
    if (expected) assert.ok(shown().length > 0, `${dx} ${dy} ${from}`);
  }
});

test('weather that only an upper level has is found', () => {
  const { skies, shown } = start();
  const [rains, none] = [air({ rain: 60 }), air({})];
  skies.frame(place(3, [0, 1]), () => true, { air: (level) => (level === 1 ? rains : none), isDry: () => false }, 1000, 'all');
  assert.ok(shown().length > 0 && shown().every(({ level }) => level === 1));
});

test('in a new place it has always rained, and what begins in view begins now', () => {
  const { shown, frame, going } = start();
  frame(place(), everywhere({ rain: 60 }), 5000);
  assert.ok(shown().every(({ startMillis }) => startMillis === 0));
  frame(place(3), everywhere({ rain: 60 }), 6000);
  assert.ok(going().every(({ startMillis }) => startMillis === 0), 'also what comes into view');
  const other = start();
  other.frame(place(), everywhere({}), 5000);
  other.frame(place(), everywhere({ rain: 60 }), 6000);
  assert.ok(other.shown().every(({ startMillis }) => startMillis === 6000));
});

test('it changes softly, and ends so', () => {
  const { shown, frame, going, skies } = start();
  const state = place();
  frame(state, everywhere({ rain: 30 }), 0);
  const before = going().length;
  frame(state, everywhere({ rain: 90 }), 100);
  assert.equal(going().length, before, 'it is looked at twice a second');
  frame(state, everywhere({ rain: 90 }), 1000);
  assert.ok(shown().some(({ end }) => end === 1000) && going().length > 0);
  frame(state, everywhere({}), 9000);
  assert.equal(going().length, 0);
  frame(state, everywhere({}), 20_000);
  assert.equal(skies.count, 0);
});

test('less of it is calm, and none is off', () => {
  const much = (share: Share) => {
    const { shown, frame } = start();
    frame(place(), everywhere({ snow: 60 }), 0, share);
    return shown().reduce((sum, { effect }) => sum + effect.file.emitters[0].births.per_second, 0);
  };
  assert.ok(much('calm') > 0 && much('calm') < much('all') / 2);
  assert.equal(much('off'), 0);
});

test('it is gone at once when it is switched off, and there at once when it is back', () => {
  const { shown, frame, skies } = start();
  frame(place(), everywhere({ fog: 80 }), 0);
  assert.ok(shown().length > 0);
  frame(place(), everywhere({ fog: 80 }), 10, 'off');
  assert.deepEqual([shown().length, skies.count], [0, 0]);
  frame(place(), everywhere({ fog: 80 }), 5000);
  assert.ok(shown().length > 0 && shown().every(({ startMillis }) => startMillis === 0));
});

test('what is on a level goes with it at once, also without another state or news of the weather', () => {
  const { shown, frame } = start();
  const state = place(0, [0, 1]);
  frame(state, everywhere({ rain: 60 }), 0);
  assert.ok(shown().some(({ level }) => level === 1));
  frame(state, undefined, 10, 'all', (level) => level < 1);
  assert.ok(shown().length > 0 && shown().every(({ level }) => level === 0));
  frame(place(0, [2], 2), undefined, 20);
  assert.equal(shown().length, 0);
});

test('only what may be on the screen has weather, and the whole screen does', () => {
  const view = { center: [0.5, 0.5], width: 400, height: 300 } as const;
  const { shown, frame, skies } = start();
  const state = place();
  frame(state, everywhere({ rain: 60 }), 0);
  const all = shown().length;
  skies.frame(state, () => true, everywhere({ rain: 60 }), 1000, 'all', 1, view);
  assert.ok(shown().length < all / 1.5, `${shown().length} of ${all}`);
  // Every tile whose ground is on the screen, or up to 200 below it, where something falls past.
  const has = (x: number, y: number) => shown().some(({ position, effect }) => {
    const half = effect.file.emitters[0].from.disc / 0.564 / 2;
    return Math.abs(position[0] - x) <= half && Math.abs(position[1] - y) <= half;
  });
  for (let y = -20; y <= 20; y += 1) for (let x = -20; x <= 20; x += 1) {
    const [right, down] = [(x - y) * 24, (x + y) * 12];
    if (Math.abs(right) <= 200 && down >= -150 && down <= 350) assert.ok(has(x + 0.5, y + 0.5), `${x} ${y}`);
  }
  // A storey stands on the ground below it, here a high hill.
  const at = (height: number) => {
    const { world, skies } = start();
    const [state, hill] = [place(0, [0, 1]), { ...FULL, height }];
    // Under houses that nobody has entered no ground is known, only somewhere beside.
    (state.levels as Map<number, Map<number, Tile>>).set(0, new Map([[tileKey(-30, -30), hill]]));
    skies.frame(state, () => true, everywhere({ rain: 60 }), 0, 'all', 1, view);
    return Math.max(...[...world.effects.values()].filter(({ level }: any) => level === 1).map(({ position: [x, y] }: any) => x + y));
  };
  assert.ok(at(300) > at(0));
  assert.equal(isInView(view, { x: 20, y: 20 }, 1, 0, 0), false);
  assert.equal(isInView(view, { x: 20, y: 20 }, 1, 0, 200), true, 'a hill comes up into view');
});

test('one kind of drops is enough, however hazy it is', () => {
  const { shown, frame } = start();
  const levels = place(0, [0, 1]);
  frame(levels, everywhere({ rain: 100 }), 0);
  const drops = shown().filter(({ over, effect }) => over && effect.file.emitters[0].from.disc > 4);
  assert.deepEqual([...new Set(drops.map(({ level }) => level))].sort(), [0, 1]);
  assert.equal(new Set(drops.map(({ effect }) => effect)).size, 1);
});

test('what falls is in front of everything, and what lies on the ground or in the air is not', () => {
  const parts = (its: Partial<Air>) => {
    const { shown, frame } = start();
    frame(place(), everywhere(its), 0);
    const of = (isOver: boolean) => [...new Set(shown().filter(({ over }) => over === isOver).flatMap(({ effect }) => effect.file.emitters.map(({ name }: { name: string }) => name)))].sort();
    assert.ok(shown().every(({ effect }) => effect.file.emitters.length > 0));
    return [of(true), of(false)];
  };
  const [bank] = parts({ fog: 80 })[1]!;
  assert.ok(bank);
  assert.deepEqual(parts({ fog: 80 }), [[], [bank]]);
  assert.deepEqual(parts({ rain: 20 }), [['drops'], ['splashes']]);
  assert.deepEqual(parts({ rain: 90 }), [['drops'], ['haze', 'splashes']]);
  assert.deepEqual(parts({ snow: 20 }), [['flakes'], []]);
  assert.deepEqual(parts({ snow: 90 }), [['flakes'], ['haze']]);
});

test('fog lies on the ground, not on roofs above', () => {
  const { shown, frame } = start();
  frame(place(0, [0, 1]), everywhere({ fog: 80 }), 0);
  assert.ok(shown().length > 0 && shown().every(({ level }) => level === 0));
});

test('there is never too much at once, however it changes', () => {
  const { shown, frame, skies } = start();
  const state = place(0, [0, 1, 2]);
  for (let i = 0; i < 30; i += 1) {
    frame(state, everywhere({ rain: i % 2 ? 90 : 20, snow: i % 3 ? 90 : 0, fog: 60, wind: 90, direction: i * 32 % 256 }, (_, x, y) => (x + y) % 3 === 0), i * 600);
    assert.ok(shown().length <= 600 && skies.count <= 600, `${shown().length} at once`);
  }
});

/** Many roofs, so that there are many small squares: about as many as there is room for. */
const TOWN: Climes['isDry'] = (_, x, y) => x % 8 === 0 && y % 8 === 0 && (x + y) % 24 !== 0;
const farOf = ({ position: [x, y] }: any) => Math.hypot(x - 0.5, y - 0.5);
const farthest = (some: any[]) => Math.max(...some.map(farOf));

test('where there is no room for all, it still rains everywhere, and there is lightning', () => {
  const { shown, frame, skies, named } = start();
  frame(place(), everywhere({ rain: 60, fog: 80 }, TOWN), 0);
  const [drops, rings, banks] = [shown().filter(({ over }) => over), named('rain').filter(({ over }) => !over), named('fog')];
  assert.ok(shown().length > 550 && shown().length < 600);
  assert.ok(rings.length > 0 && farthest(rings) < farthest(banks), 'splashes far away go before fog');
  assert.ok(farthest(banks) > 20 && farthest(drops) > 20);
  skies.strike({ level: 0, x: 3, y: 4 }, 100);
  assert.equal(named('bolt').length, 8);
});

test('when all of it changes at once, the rain near the player goes on until the new one is there', () => {
  const { shown, frame, skies, named } = start();
  frame(place(), everywhere({ rain: 60, wind: 60 }, TOWN), 0);
  frame(place(), everywhere({ rain: 60, wind: 70 }, TOWN), 1000);
  const old = shown().filter(({ end }) => end === 1000);
  assert.ok(old.length > 0 && old.every(({ over }) => over));
  assert.ok(old.some((one) => farOf(one) < 5));
  skies.strike({ level: 0, x: 3, y: 4 }, 1000);
  assert.equal(named('bolt').length, 8, 'and there is lightning');
});

test('what is near counts from where the player is now', () => {
  const { shown, frame } = start();
  const calm = everywhere({ rain: 60, wind: 60 }, TOWN);
  for (let x = 0; x <= 24; x += 4) frame(place(x), calm, x * 100);
  frame(place(24), everywhere({ rain: 60, wind: 70 }, TOWN), 5000);
  const from = ({ position: [x, y] }: any) => Math.hypot(x - 24.5, y - 0.5);
  const [now, old] = [shown().filter(({ end, over }) => end === undefined && over), shown().filter(({ end }) => end === 5000)];
  const near = (some: any[]) => some.filter((one) => from(one) < 10).length;
  assert.ok(old.length < now.length, 'some had to go');
  assert.equal(near(old), near(now));
});

test('splashes and haze come down with the rain in the wind, but not like the fog', () => {
  const { shown, frame } = start();
  frame(place(), everywhere({ rain: 90, snow: 90, fog: 80, wind: 90, direction: 64 }), 0);
  const drops = shown().filter(({ over, effect }) => over && effect.file.name === 'rain');
  const rings = shown().filter(({ over, effect }) => !over && effect.file.name === 'rain');
  assert.ok(rings.length > 0);
  for (const { position, seed } of rings) assert.ok(drops.some((drop) => drop.position[0] === position[0] && drop.position[1] === position[1] && drop.seed !== seed));
  const seeds = (name: string) => new Set(shown().filter(({ over, effect }) => !over && effect.file.name === name).map(({ seed }) => seed));
  const fog = seeds('fog');
  assert.ok([...seeds('snow')].every((seed) => !fog.has(seed)));
});

test('rain on a storey below the player is between things, or it would show on the floor of a room', () => {
  const { shown, frame } = start();
  const down = place(0, [0, 1]);
  const up = { ...down, player: { ...down.player, level: 1 } } as MapState;
  const flakes = () => shown().filter(({ effect }) => effect.file.emitters[0].name === 'flakes');
  const levels = () => [...new Set(flakes().map(({ level, over }) => `${level} ${over}`))].sort();
  frame(down, everywhere({ snow: 50 }), 0);
  assert.deepEqual(levels(), ['0 true', '1 true']);
  const before = flakes().map(({ over, ...rest }) => rest);
  // On the stairs no flake moves, and none stays in front of the room.
  frame(up, everywhere({ snow: 50 }), 1000);
  assert.deepEqual(levels(), ['0 false', '1 true']);
  assert.deepEqual(flakes().map(({ over, ...rest }) => rest), before);
  frame(down, everywhere({ snow: 50 }), 2000);
  assert.deepEqual(levels(), ['0 true', '1 true']);
  // Also none that is just ending.
  frame(down, everywhere({}), 3000);
  assert.ok(flakes().length > 0);
  frame(up, everywhere({}), 3100);
  assert.deepEqual(levels(), ['1 true']);
});

test('from one area into the next the weather gets weaker by and by', () => {
  const [wet, dry] = [air({ rain: 80, wind: 50, direction: 64 }), air({})];
  const around = surroundings({ air: (_, x) => (x < 0 ? wet : dry), isDry: () => false }, 0);
  const rain = [-30, -8, 0, 8, 30].map((x) => around(x, 0)!.rain);
  assert.equal(rain[0], 80);
  assert.equal(rain[4], 0);
  for (let i = 1; i < rain.length; i += 1) assert.ok(rain[i]! < rain[i - 1]!);
  assert.equal(surroundings({ air: () => undefined, isDry: () => false }, 0)(0, 0), undefined);
});

test('lightning comes down to its tile, and is over by itself', () => {
  const { frame, skies, named } = start();
  const state = place();
  skies.strike({ level: 0, x: 3, y: 4 }, 0);
  assert.equal(skies.count, 0, 'not before there is a place');
  frame(state, everywhere({}), 0);
  skies.strike({ level: 7, x: 3, y: 4 }, 0);
  assert.equal(skies.count, 0);
  skies.strike({ level: 0, x: 3, y: 4 }, 100);
  const parts = named('bolt');
  assert.deepEqual(parts[0].position, [3.5, 4.5]);
  assert.equal(parts[0].height, 0);
  for (let at = 1; at < parts.length; at += 1) assert.deepEqual([parts[at].position, parts[at].height], [parts[at - 1].to.position, parts[at - 1].to.height]);
  assert.ok(parts.every(({ end }) => end === 500));
  frame(state, everywhere({}), 1000);
  assert.equal(skies.count, 0);
});
