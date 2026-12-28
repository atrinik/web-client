import { fitItem } from '../assets/items.ts';
import type { Library } from '../assets/library.ts';

/** A face in a square, enlarged by whole steps only, so that its pixels stay even. The new pictures of items, which are finer, also get smaller so. */
export function Icon({ library, face, size }: { library: Library | undefined; face: number | undefined; size: number }) {
  const item = face === undefined ? undefined : library?.faces[face]?.item;
  const fitted = item && fitItem(item, size, globalThis.devicePixelRatio ?? 1);
  const picture = face === undefined ? undefined : library?.picture(face, fitted?.small);
  if (!picture) return <span class="icon" style={`width:${size}px;height:${size}px`} />;
  const fit = size / Math.max(picture.width, picture.height);
  const { scale, smooth = false } = fitted && picture.isNew ? fitted : { scale: fit >= 1 ? Math.floor(fit) : fit };
  return (
    <span class="icon" style={`width:${size}px;height:${size}px`}>
      <i class={smooth ? 'smooth' : undefined} style={`width:${picture.width}px;height:${picture.height}px;scale:${scale};background:url("${picture.url}") -${picture.x}px -${picture.y}px no-repeat`} />
    </span>
  );
}
