import type { Pixels } from './art.ts';

const MAXIMUM_SIDE = 2048;

/** Reads a PNG's exact pixels. */
export async function decode(png: Blob): Promise<Pixels> {
  // The size stands in the first chunk; a small file can claim a huge picture.
  const head = new DataView(await png.slice(0, 24).arrayBuffer());
  if (head.byteLength < 24 || head.getUint32(0) !== 0x89504e47 || head.getUint32(4) !== 0x0d0a1a0a || head.getUint32(12) !== 0x49484452
    || head.getUint32(16) > MAXIMUM_SIDE || head.getUint32(20) > MAXIMUM_SIDE) throw new Error('not a picture of a sensible size');
  const image = await createImageBitmap(png, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true })!;
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  const { width, height } = image;
  image.close();
  return { width, height, rgba: data };
}
