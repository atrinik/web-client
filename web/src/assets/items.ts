/** The new pictures of items, drawn at double detail. `npm run fetch-items` puts them there. */
export const ITEMS = 'items/';

/** One file: its size and the point in it that stands or lies on the ground. */
export interface ItemFile { readonly file: string; readonly width: number; readonly height: number; readonly foot: readonly [number, number] }
export interface ItemPicture {
  readonly full: ItemFile;
  /** The same at half the size, for a small world. */
  readonly half: ItemFile;
  /** The name of the picture that a bag shows instead. */
  readonly inBag?: string;
}
export type ItemPictures = Readonly<Record<string, ItemPicture>>;
/** The new pictures, also under the names of the old ones that they stand for. */
export interface Items {
  readonly pictures: ItemPictures;
  /** Names of old pictures that only bags show a new one for, since on a map something larger stands there. */
  readonly bags: Readonly<Record<string, string>>;
}
export const NO_ITEMS: Items = { pictures: {}, bags: {} };

/** How to show one in a square of a page: which of its files, how much larger or smaller, and whether its pixels run into each other. */
export interface Fit { readonly small: boolean; readonly scale: number; readonly smooth: boolean }

/** So much of a square a picture at half the size has to fill. */
const FILLS = 0.75;

/** Pixels stay even where they can: a picture too large for a square shows at half its size, or else smoothly. `dots` is how many of the screen a pixel of the page has. */
export function fitItem({ full, half }: ItemPicture, size: number, dots: number): Fit {
  const fit = size / Math.max(full.width, full.height);
  if (fit >= 1) return { small: false, scale: Math.floor(fit), smooth: false };
  const side = Math.max(half.width, half.height);
  if (side > size || side < size * FILLS) return { small: false, scale: fit, smooth: true };
  return dots >= 2 ? { small: false, scale: 0.5, smooth: false } : { small: true, scale: 1, smooth: false };
}

interface Listed extends Items {
  readonly schema: string;
  /** The new picture for each old one that has one. */
  readonly kinds: Readonly<Record<string, string>>;
}

const SCHEMA = 'atrinik-web-items-v2';

/** What there is of them; nothing if the page has none, and then the older pictures show. */
export async function itemPictures(): Promise<Items> {
  const response = await fetch(`${ITEMS}index.json`).catch(() => undefined);
  if (!response?.ok || !response.headers.get('content-type')?.includes('json')) return NO_ITEMS;
  const { schema, pictures, kinds, bags } = await response.json() as Listed;
  return schema === SCHEMA ? { pictures: { ...pictures, ...Object.fromEntries(Object.entries(kinds).map(([old, name]) => [old, pictures[name]!])) }, bags } : NO_ITEMS;
}
