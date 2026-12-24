import { LayerKind, SUB_LAYERS, tileKey, tileX, tileY, type MapState, type Tile } from '../classic/world/map.ts';

/** Tiles kept. One level as far as it shows is less. */
const MOST = 60_000;
/** How far from the player the chart shows, in tiles. It is kept farther while there is room. */
const NEAR = 100;
/** Places kept, and names of maps in each. */
const SHEETS = 200;
const NAMES = 2000;
/** The server makes these anew and may use their names again. */
const PASSING = '/random/';

interface Place { readonly level: number; readonly x: number; readonly y: number }
/** Places that hang together. The coordinates are its own. */
interface Sheet {
  readonly levels: Map<number, Map<number, Tile>>;
  /** The corners of the maps the player has been on. */
  readonly maps: Map<string, Place>;
}
const blank = (): Sheet => ({ levels: new Map(), maps: new Map() });

const minus = (a: Place, b: Place): Place => ({ level: a.level - b.level, x: a.x - b.x, y: a.y - b.y });

/**
 * What the player has seen of the places around, drawn as they walk. It takes
 * only tiles in sight on the player's own level, never what a map piece tells
 * of rooms not entered. A place left through stairs or a portal is found again
 * by the name of its map.
 */
export class Chart {
  /** The one visited last is at the end. */
  #sheets: Sheet[] = [];
  #sheet = blank();
  /** Where the corner of the sheet lies in the world's coordinates. */
  #shift: Place = { level: 0, x: 0, y: 0 };
  #generation: number | undefined;
  #path = '';
  /** Counts what is new. */
  version = 0;

  /** The world's coordinates begin anew, as after a lost connection. */
  restart(): void {
    this.#generation = undefined;
    this.#sheets = this.#sheets.filter(({ maps }) => ![...maps.keys()].some((path) => path.startsWith(PASSING)));
  }

  note(state: MapState): void {
    const { player, position, info: { path } } = state;
    if (state.generation !== this.#generation || path !== this.#path) {
      const corner = { level: player.level, x: player.x - position[0], y: player.y - position[1] };
      this.#turn(path, corner, state.generation === this.#generation);
      [this.#generation, this.#path] = [state.generation, path];
      this.version += 1;
    }
    const seen = state.levels.get(player.level);
    if (!seen) return;
    const level = player.level - this.#shift.level;
    const tiles = this.#sheet.levels.get(level) ?? new Map<number, Tile>();
    this.#sheet.levels.set(level, tiles);
    const [across, down] = [state.width >> 1, state.height >> 1];
    for (let y = player.y - down; y <= player.y + down; y += 1) for (let x = player.x - across; x <= player.x + across; x += 1) {
      const tile = seen.get(tileKey(x, y));
      if (!tile || tile.fog || tile.objects.size === 0) continue;
      const key = tileKey(x - this.#shift.x, y - this.#shift.y);
      if (tiles.get(key) === tile) continue;
      tiles.set(key, tile);
      this.version += 1;
    }
    this.#tidy(state);
  }

  /** What is known around the player on their level, in the world's coordinates. */
  *tiles({ player }: MapState): Generator<readonly [number, number, Tile]> {
    for (const [key, tile] of this.#sheet.levels.get(player.level - this.#shift.level) ?? []) {
      const [x, y] = [tileX(key) + this.#shift.x, tileY(key) + this.#shift.y];
      if (Math.abs(x - player.x) <= NEAR && Math.abs(y - player.y) <= NEAR) yield [x, y, tile];
    }
  }

  /** Turns to the sheet that shows a map, or begins one. */
  #turn(path: string, corner: Place, walked: boolean): void {
    const known = path === '' ? undefined : this.#sheets.find(({ maps }) => maps.has(path));
    if (known && walked && known !== this.#sheet) this.#join(known, path, corner);
    else if (known) [this.#sheet, this.#shift] = [known, minus(corner, known.maps.get(path)!)];
    else if (!walked) [this.#sheet, this.#shift] = [blank(), corner];
    this.#sheets = [...this.#sheets.filter((sheet) => sheet !== this.#sheet), this.#sheet].slice(-SHEETS);
    const { maps } = this.#sheet;
    if (path !== '') maps.set(path, minus(corner, this.#shift));
    for (const name of maps.keys()) {
      if (maps.size <= NAMES) break;
      if (name !== path) maps.delete(name);
    }
  }

  /** The player has walked from one sheet onto another, so they are one. */
  #join(other: Sheet, path: string, corner: Place): void {
    const by = minus(minus(corner, this.#shift), other.maps.get(path)!);
    for (const [level, tiles] of other.levels) {
      const here = this.#sheet.levels.get(level + by.level) ?? new Map<number, Tile>();
      this.#sheet.levels.set(level + by.level, here);
      for (const [key, tile] of tiles) {
        const to = tileKey(tileX(key) + by.x, tileY(key) + by.y);
        if (!here.has(to)) here.set(to, tile);
      }
    }
    for (const [name, { level, x, y }] of other.maps) if (!this.#sheet.maps.has(name)) this.#sheet.maps.set(name, { level: level + by.level, x: x + by.x, y: y + by.y });
    this.#sheets = this.#sheets.filter((sheet) => sheet !== other);
  }

  /** Forgets the places left longest ago when there is too much, then other levels and what is far. */
  #tidy({ player }: MapState): void {
    const size = ({ levels }: Sheet) => [...levels.values()].reduce((sum, tiles) => sum + tiles.size, 0);
    let total = this.#sheets.reduce((sum, sheet) => sum + size(sheet), 0);
    for (const sheet of [...this.#sheets]) {
      if (total <= MOST) return;
      if (sheet === this.#sheet) continue;
      total -= size(sheet);
      this.#sheets.splice(this.#sheets.indexOf(sheet), 1);
    }
    if (total <= MOST) return;
    const { levels } = this.#sheet;
    const [level, left, top] = [player.level - this.#shift.level, player.x - this.#shift.x, player.y - this.#shift.y];
    for (const other of levels.keys()) if (other !== level) levels.delete(other);
    for (const tiles of levels.values()) for (const key of tiles.keys()) {
      if (Math.abs(tileX(key) - left) > NEAR || Math.abs(tileY(key) - top) > NEAR) tiles.delete(key);
    }
  }
}

/** Whether a tile has a way out of the place, such as stairs. */
export const leads = ({ objects }: Tile): boolean => [...objects.values()].some(({ exit, layer }) => exit === true && layer % SUB_LAYERS !== LayerKind.LIVING);
