import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { TilewrightError, type TilewrightRenderer } from '@seraphinastudios/tilewright-render';
import { Figures, type FigureFiles, type Outfits } from '../src/assets/figures.ts';

const SHAPES = ['hair', 'shirt', 'sleeves', 'trousers', 'boots', 'gloves', 'sword'];
/** The actions with the number of their pictures, and the sheet they are on. */
const ACTIONS = { idle: [4, 'move'], walk: [8, 'move'], run: [12, 'run'], strike: [8, 'fight'] } as const;
/** The feet of the made-up figures in their box, and how wide a picture is with its line and a clear pixel on both sides. */
export const [FEET_AT, WIDTH] = [40, 14];

/** A figure file with a small box for each piece. Like the real ones, it has one sheet for what everybody needs, one for fights and, in the newer ones, one to run. */
function file(body: string, pixels: number, runs: boolean) {
  const actions = Object.entries(ACTIONS).filter(([action]) => runs || action !== 'run');
  const sheets = ['move', 'fight', ...(runs ? ['run'] : [])];
  const art = (at: number) => ({
    frames: Object.fromEntries(actions.map(([action, [count, sheet]]) => [action, Array.from({ length: 8 }, () =>
      Array.from({ length: count }, () => [sheets.indexOf(sheet), 0, 0, 10, 4, 15, 4 + at * 5]))])),
  });
  return {
    format: 'tilewright.figure/1', pixels, frame: [40, 50], feet: [20, FEET_AT],
    sheets: sheets.map((name) => ({ size: [10, 4], color: `${body}.${pixels}.${name}.png` })),
    actions: Object.fromEntries(actions.map(([action, [count]]) => [action, { millis: Array.from({ length: count }, () => 100), mode: action === 'strike' ? 'once' : 'loop' }])),
    rest: 'idle', places: SHAPES.map((name) => ({ name, plain: name })),
    bodies: { [body]: { build: 'person', areas: ['leather'], art: art(0) } },
    shapes: Object.fromEntries(SHAPES.map((name, at) => [name, { place: name, areas: ['cloth', 'cloth'], art: { person: art(at) } }])),
  };
}

/** Lists as long as the real ones. A colour says where it is in them: skins are 1 to 6, hair 11 to 65 and clothes 256 and up. */
const color = (number: number) => `#${number.toString(16).padStart(6, '0')}`;
export const OUTFITS: Outfits = {
  version: 1,
  dyes: Object.fromEntries(Array.from({ length: 16 }, (_, at) => [`dye${at}`, color(256 + at)])),
  hair: Object.fromEntries(Array.from({ length: 6 }, (_, skin) => Array.from({ length: 5 }, (_, at) => [`hair${skin}${at}`, color(skin * 10 + 11 + at)])).flat()),
  skins: Array.from({ length: 6 }, (_, skin) => ({ colour: color(skin + 1), hair: Array.from({ length: 5 }, (_, at) => `hair${skin}${at}`) })),
  outfits: {
    man: Array.from({ length: 16 }, (_, at) => ({ shirt: [`dye${at}`], trousers: [`dye${at}`] })),
    woman: Array.from({ length: 16 }, (_, at) => ({ shirt: [`dye${at}`], gloves: [`dye${at}`] })),
  },
};
const release = (runs: boolean): FigureFiles => ({
  files: { fine: { man: file('man', 2, runs), woman: file('woman', 2, runs) }, half: { man: file('man', 1, runs), woman: file('woman', 1, runs) } }, outfits: OUTFITS, base: 'http://test/figures/',
});
/** `OLDER` is a release without pictures to run. */
export const [FILES, OLDER] = [release(true), release(false)];

const png = new PNG({ width: 10, height: 4 });
png.data.fill(255);
const SHEET = new Blob([new Uint8Array(PNG.sync.write(png))]);

/** The library of the renderer over a store that keeps no more than which textures there are. `fails` names the sheets that cannot be loaded, `waits` those on their way. If it `breaks`, it refuses everything. */
export function fakeFigures(bytes?: number, files = FILES) {
  const textures = new Set<number>();
  const composed: { readonly id: number; readonly layers: readonly { readonly dyes?: readonly unknown[]; readonly parts: readonly unknown[] }[] }[] = [];
  const store = ({ id }: { readonly id: number }) => {
    assert.ok(!textures.has(id), `texture ${id} is taken`);
    textures.add(id);
    return { id } as never;
  };
  const renderer = {
    maximumTextureSide: 8192, uploadTexture: store,
    composeTexture: (input: (typeof composed)[number]) => { composed.push(input); return store(input); },
    removeTexture: ({ id }: { readonly id: number }) => {
      if (rules.breaks) throw new TilewrightError('internal', 'broken down');
      assert.ok(textures.delete(id), `texture ${id} is gone already`);
    },
  } as unknown as TilewrightRenderer;
  const rules = { fails: (_: string): boolean => false, waits: (_: string): boolean => false, breaks: false };
  const asked: string[] = [];
  const figures = new Figures(renderer, (id) => store({ id }), files, {
    ...(bytes !== undefined && { bytes }),
    async fetchSheet(address) {
      const name = address.slice(FILES.base.length);
      asked.push(name);
      while (rules.waits(name)) await new Promise((done) => setTimeout(done, 1).unref());
      if (rules.fails(name)) throw new Error('not in this test');
      return SHEET;
    },
  });
  return { figures, textures, composed, rules, asked };
}
