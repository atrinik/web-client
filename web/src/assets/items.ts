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
export const NO_ITEMS: ItemPictures = {};

const SCHEMA = 'atrinik-web-items-v1';

/** What there is of them; nothing if the page has none, and then the older pictures show. */
export async function itemPictures(): Promise<ItemPictures> {
  const response = await fetch(`${ITEMS}index.json`).catch(() => undefined);
  if (!response?.ok || !response.headers.get('content-type')?.includes('json')) return NO_ITEMS;
  const { schema, pictures } = await response.json() as { readonly schema: string; readonly pictures: ItemPictures };
  return schema === SCHEMA ? pictures : NO_ITEMS;
}
