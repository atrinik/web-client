import type { Pixels } from './art.ts';

const MAXIMUM_SIDE = 2048;

/** Refuses what is no PNG, or claims to be larger than `maximum` on a side. */
export async function check(png: Blob, maximum: number): Promise<Blob> {
  // The size stands in the first chunk; a small file can claim a huge picture.
  const head = new DataView(await png.slice(0, 24).arrayBuffer());
  if (head.byteLength < 24 || head.getUint32(0) !== 0x89504e47 || head.getUint32(4) !== 0x0d0a1a0a || head.getUint32(12) !== 0x49484452
    || head.getUint32(16) > maximum || head.getUint32(20) > maximum) throw new Error('not a picture of a sensible size');
  return png;
}

/** Unpacks a PNG, or a part of it: x, y, width and height. The page can go on meanwhile, but not while the exact pixels are read, once, with what this gives: 4 ms for an atlas. */
export async function unpack(png: Blob, part?: readonly [number, number, number, number]): Promise<() => Pixels> {
  const how: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
  const checked = await check(png, MAXIMUM_SIDE);
  const image = await (part ? createImageBitmap(checked, ...part, how) : createImageBitmap(checked, how));
  return () => {
    const { width, height } = image;
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
    context.drawImage(image, 0, 0);
    image.close();
    return { width, height, rgba: context.getImageData(0, 0, width, height).data };
  };
}

/** Reads a PNG's exact pixels, or those of a part of it. */
export const decode = async (...of: Parameters<typeof unpack>): Promise<Pixels> => (await unpack(...of))();
