import type { Library } from '../assets/library.ts';

/** A face in a square, enlarged by whole steps only, so that its pixels stay even. */
export function Icon({ library, face, size }: { library: Library | undefined; face: number | undefined; size: number }) {
  const picture = face === undefined ? undefined : library?.picture(face);
  if (!picture) return <span class="icon" style={`width:${size}px;height:${size}px`} />;
  const fit = size / Math.max(picture.width, picture.height);
  const scale = fit >= 1 ? Math.floor(fit) : fit;
  return (
    <span class="icon" style={`width:${size}px;height:${size}px`}>
      <i style={`width:${picture.width}px;height:${picture.height}px;scale:${scale};background:url("${picture.url}") -${picture.x}px -${picture.y}px no-repeat`} />
    </span>
  );
}
