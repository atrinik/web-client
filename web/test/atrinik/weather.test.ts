import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GROUND_STEP_TICKS, decodeServer, encodeServer, WeatherLine_Kind, type AreaWeather, type Calendar, type Weather, type WeatherPoint } from '@atrinik/play-protocol';
import { Climate } from '../../src/atrinik/climate.ts';
import { floorOf, momentAt, sightIn, skyAt, snowSlows, strengthAt, temperatureAt } from '../../src/atrinik/weather.ts';

type Point = Omit<WeatherPoint, '$typeName' | '$unknown'>;
interface AreaJson { start?: { warmer?: number; ground: { tick?: number; snow?: number; wet?: number } }; lines: { kind: string; points: Partial<Point>[] }[] }
/** `fixtures/play-weather-v1.json` of `atrinik/protocol` 2.46.0, against which the server is tested as well. */
const examples: {
  calendars: Record<string, Calendar>;
  temperatures: { calendar: string; at: [number, number][] }[];
  strengths: { name: string; points: Partial<Point>[]; at: [number, number, number][] }[];
  grounds: (AreaJson & { name: string; calendar: string; then?: (AreaJson & { now: number })[]; at: [number, number, number][] })[];
} = JSON.parse(readFileSync(new URL('play-weather-v1.json', import.meta.url), 'utf8'));

const pointsOf = (points: Partial<Point>[]): WeatherPoint[] => points.map(({ tick = 0, strength = 0, direction = 0 }) => ({ tick, strength, direction }) as WeatherPoint);
/** As it comes over the wire. */
function calendarOf(name: string): Calendar {
  const { months, midnight = 0, ...rest } = examples.calendars[name]!;
  const value = { ...rest, midnight, months: months.map(({ name: its = '', season = '', temperature = 0 }) => ({ name: its, season, temperature })) };
  const { message } = decodeServer(encodeServer({ message: { case: 'calendar', value: value as never } }));
  assert.ok(message.case === 'calendar');
  return message.value;
}
function told({ start, lines }: AreaJson, area = 'here'): Weather {
  const kinds = WeatherLine_Kind as unknown as Record<string, WeatherLine_Kind>;
  const its = {
    area, lines: lines.map(({ kind, points }) => ({ kind: kinds[kind.replace('KIND_', '')]!, points: pointsOf(points) })),
    ...(start && { start: { isInsideToo: false, snowSlows: false, limitsSight: false, warmer: start.warmer ?? 0, ground: { tick: 0, snow: 0, wet: 0, ...start.ground } } }),
  } as unknown as AreaWeather;
  return { areas: [its], areasGone: [] as string[] } as Weather;
}

for (const { calendar, at } of examples.temperatures) test(`temperature of ${calendar}`, () => {
  assert.deepEqual(at.map(([tick]) => [tick, temperatureAt(calendarOf(calendar), tick)]), at);
});

for (const { name, points, at } of examples.strengths) test(`strength of ${name}`, () => {
  assert.deepEqual(at.map(([tick]) => [tick, ...strengthAt(pointsOf(points), tick)]), at);
});

for (const often of [true, false]) for (const { name, calendar, start, lines, then = [], at } of examples.grounds) test(`ground of ${name}, ${often ? 'asked for in each step' : 'only at the end'}`, () => {
  const climate = new Climate();
  climate.calendar(calendarOf(calendar));
  climate.weather(told({ start: start!, lines }));
  const later = [...then];
  let tick = start?.ground.tick ?? 0;
  const got = at.map(([until]) => {
    for (; tick < until; tick += often ? GROUND_STEP_TICKS : 0) {
      const next = later[0] && later[0].now < until ? later.shift()! : undefined;
      if (next) {
        climate.ground('here', next.now);
        climate.weather(told(next));
      }
      if (!often && !next) break;
      if (often) climate.ground('here', tick);
    }
    tick = until;
    const { snow, wet } = climate.ground('here', until)!;
    return [until, snow, wet];
  });
  assert.deepEqual(got, at);
});

const CALENDAR = Object.keys(examples.calendars)[0]!;
const line = (kind: string, ...points: [number, number, number?][]) => ({ kind: `KIND_${kind}`, points: points.map(([tick, strength, direction = 0]) => ({ tick, strength, direction })) });
const start = { ground: { tick: 0 } };

test('a day goes from midnight to midnight, and a year from month to month', () => {
  const calendar = { ...calendarOf(CALENDAR), midnight: 0, day: 28, month: 12, year: 7, fixedHour: undefined, fixedMonth: undefined };
  const months = calendar.months.length;
  calendar.month = months;
  assert.deepEqual(momentAt(calendar, 0), { year: 7, month: months, day: 28, seasonOf: months, hour: 0 });
  assert.equal(momentAt(calendar, calendar.dayTicks / 2).hour, 12);
  assert.equal(momentAt(calendar, -1).day, 27);
  const { year, month, day } = momentAt(calendar, calendar.dayTicks * 28);
  assert.deepEqual([year, month, day], [8, 1, 28]);
});

test('an hour or a month that stands still does so, whatever the date is', () => {
  const calendar = { ...calendarOf(CALENDAR), fixedHour: 21, fixedMonth: 2 };
  for (const tick of [0, 12345, calendar.dayTicks * 100]) {
    const { hour, seasonOf } = momentAt(calendar, tick);
    assert.deepEqual([hour, seasonOf], [21, 2]);
  }
});

test('the moon is new on the first and full in the middle of a month', () => {
  const calendar = { ...calendarOf(CALENDAR), midnight: 0, day: 1, fixedHour: undefined, fixedMonth: undefined };
  assert.equal(skyAt(calendar, 0).lit, 0);
  assert.equal(skyAt(calendar, calendar.dayTicks * 14).lit, 1);
});

test('without a calendar it is noon, and nothing falls', () => {
  const climate = new Climate();
  climate.arrived(1);
  climate.placed();
  assert.equal(climate.known, false);
  assert.equal(climate.time(5).hour, 12);
  assert.equal(climate.date(5), undefined);
  assert.equal(climate.clouds('here', 5), 0);
  assert.deepEqual(climate.at('here', 5), { rain: 0, snow: 0, fog: 0, wind: 0, direction: 0 });
});

test('whoever comes late sees what is there already', () => {
  const climate = new Climate();
  climate.arrived(1);
  climate.calendar(calendarOf(CALENDAR));
  climate.placed();
  climate.weather(told({ start: { ground: { tick: 90_000, snow: 20_000 } }, lines: [line('SNOW', [80_000, 0], [90_000, 60], [100_000, 60])] }));
  assert.equal(climate.at('here', 95_000).snow, 60);
  assert.ok(climate.ground('here', 95_000)!.snow > 12_000);
});

test('after an arrival the old weather shows until the server tells the new', () => {
  const climate = new Climate();
  climate.calendar(calendarOf(CALENDAR));
  climate.weather(told({ start, lines: [line('RAIN', [0, 50])] }));
  climate.arrived(2);
  assert.equal(climate.at('here', 10).rain, 50);
  // A line that goes on from what is not known any more counts for nothing.
  climate.weather(told({ lines: [line('RAIN', [100, 90])] }));
  assert.equal(climate.at('here', 200).rain, 50);
  climate.calendar(calendarOf(CALENDAR));
  climate.placed();
  climate.weather(told({ start, lines: [line('RAIN', [0, 20])] }));
  assert.equal(climate.at('here', 200).rain, 20);
  // The next server knows neither calendar nor weather.
  climate.arrived(3);
  climate.placed();
  assert.equal(climate.known, false);
  assert.equal(climate.at('here', 200).rain, 0);
});

test('an area that has gone has no weather', () => {
  const climate = new Climate();
  climate.calendar(calendarOf(CALENDAR));
  climate.weather(told({ start, lines: [line('FOG', [0, 40])] }));
  assert.equal(climate.at('here', 7).fog, 40);
  climate.weather({ areas: [], areasGone: ['here'] } as unknown as Weather);
  assert.equal(climate.at('here', 7).fog, 0);
  assert.equal(climate.ground('here', 7), undefined);
});

test('what was told long ago is forgotten, and the ground stays right', () => {
  const [climate, whole] = [new Climate(), new Climate()];
  const changes = Array.from({ length: 300 }, (_, at): [number, number] => [(at + 1) * 1000, at % 2 ? 60 : 0]);
  let reads = 0;
  for (const each of [climate, whole]) {
    each.calendar(calendarOf(CALENDAR));
    each.weather(told({ start, lines: [] }));
  }
  whole.weather(told({ lines: [line('RAIN', ...changes)] }));
  for (const [tick, strength] of changes) {
    const point = { get tick() { reads += 1; return tick; }, strength, direction: 0 };
    climate.weather(told({ lines: [{ kind: 'KIND_RAIN', points: [] }] }));
    climate.weather({ areas: [{ area: 'here', lines: [{ kind: WeatherLine_Kind.RAIN, points: [point] }] }], areasGone: [] } as unknown as Weather);
    climate.at('elsewhere', tick);
  }
  reads = 0;
  climate.at('here', 300_500);
  assert.ok(reads < 50, `${reads} looks at points`);
  assert.deepEqual(climate.ground('here', 300_500), whole.ground('here', 300_500));
});

test('weather that somebody calls begins from what there is, and so does what comes after it', () => {
  const climate = new Climate();
  climate.calendar(calendarOf(CALENDAR));
  climate.weather(told({ start: { ground: { tick: 0, snow: 500 } }, lines: [line('RAIN', [0, 40], [90_000, 40]), line('WIND', [0, 50, 10])] }));
  const all = (tick: number) => [climate.at('here', tick), climate.ground('here', tick)];
  const before = all(5050);
  const { snow, wet } = climate.ground('here', 5050)!;
  // As the server cuts its lines for snow: at once, without a jump.
  climate.weather(told({ start: { ground: { tick: 5000, snow, wet } }, lines: [line('RAIN', [5050, 40], [6250, 0]), line('SNOW', [5050, 0], [6250, 0], [7450, 60], [19_450, 60], [20_650, 0]), line('WIND', [5050, 50, 10], [6250, 30, 10])] }));
  assert.deepEqual(all(5050), before);
  // The clock of the page may be a little behind.
  assert.equal(climate.at('here', 5049).rain, 40);
  assert.deepEqual([climate.at('here', 5650).rain, climate.at('here', 6850).snow, climate.at('here', 8000)], [20, 30, { rain: 0, snow: 60, fog: 0, wind: 30, direction: 10 }]);
  // When it is over the ordinary weather comes back, in the same way.
  const [air, left] = all(20_650);
  assert.deepEqual(air, { rain: 0, snow: 0, fog: 0, wind: 30, direction: 10 });
  climate.weather(told({ start: { ground: { tick: 20_600, ...(left as { snow: number; wet: number }) } }, lines: [line('RAIN', [20_650, 0], [21_850, 40]), line('WIND', [20_650, 30, 10])] }));
  assert.deepEqual(all(20_650), [air, left]);
  assert.equal(climate.at('here', 21_250).rain, 20);
});

test('clouds come before the rain, as far ahead as it is told', () => {
  const climate = new Climate();
  climate.calendar(calendarOf(CALENDAR));
  climate.weather(told({ start, lines: [line('RAIN', [0, 0], [4000, 0], [4400, 60])] }));
  const at = (tick: number) => climate.clouds('here', tick);
  assert.equal(at(0), 0);
  assert.ok(at(3000) > 0 && at(3000) < at(3900));
  assert.equal(at(4400), 1);
});

test('lightning strikes once, at its time, and only at tiles of this arrival', () => {
  const climate = new Climate();
  climate.arrived(3);
  climate.calendar(calendarOf(CALENDAR));
  climate.weather(told({ start, lines: [] }));
  const flash = (tick: number, area: string, arrival: number) => climate.lightning({ tick, area, tile: { arrival, level: 0, x: 4, y: 5 } } as never);
  flash(10, 'here', 3);
  flash(12, 'here', 2);
  flash(10, 'elsewhere', 3);
  assert.deepEqual(climate.flashes(9), []);
  assert.deepEqual(climate.flashes(12), [{ tick: 10, area: 'here', tile: { level: 0, x: 4, y: 5 } }, { tick: 12, area: 'here' }]);
  assert.deepEqual(climate.flashes(12), []);
});

test('fog and storms shorten the sight, by the rule of the server', () => {
  const fog = (strength: number) => sightIn({ rain: 0, snow: 0, fog: strength });
  assert.deepEqual([0, 40, 41, 47, 60, 80, 100].map(fog), [18, 18, 18, 17, 15, 12, 9]);
  const snow = (strength: number, more = 0) => sightIn({ rain: 0, snow: strength, fog: more });
  assert.deepEqual([snow(74), snow(75), snow(100), snow(100, 100), snow(75, 50)], [18, 16, 12, 9, 16]);
  assert.equal(sightIn({ rain: 100, snow: 0, fog: 0 }), 12);
});

test('deep snow slows by the ground that it lies on', () => {
  const on = (kind: string) => [0, 29_999, 30_000, 60_000, 85_000, 100_000].map((deep) => snowSlows(floorOf(kind), deep));
  assert.deepEqual(on('soil'), [0, 0, 10, 15, 25, 25]);
  assert.deepEqual(on('hard'), [0, 0, 0, 10, 10, 10]);
  assert.deepEqual(on('snow'), [10, 10, 10, 15, 25, 25]);
  for (const kind of ['path', 'water', 'none', '']) assert.deepEqual(on(kind), [0, 0, 0, 0, 0, 0], kind);
});

test('only areas that say so hide or slow anything', () => {
  const of = (snowSlows: boolean, limitsSight: boolean) => {
    const climate = new Climate();
    climate.calendar(calendarOf(Object.keys(examples.calendars)[0]!));
    const { areas, areasGone } = told({ start: { ground: { snow: 90_000 } }, lines: [{ kind: 'KIND_FOG', points: [{ strength: 100 }] }] });
    climate.weather({ areas: areas.map((area) => ({ ...area, start: { ...area.start!, snowSlows, limitsSight } })), areasGone } as Weather);
    return [climate.slows('here', 'soil', 0), climate.sight('here', 0), climate.hiding(0), climate.sight('elsewhere', 0), climate.isHarsh('here')];
  };
  assert.deepEqual(of(false, false), [0, 18, '', 18, false]);
  assert.deepEqual(of(true, true), [25, 9, 'here 9', 18, true]);
});
