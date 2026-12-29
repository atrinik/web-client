# The scene in other pages

`web/src/classic/watch.ts` shows the game of somebody else on another page, drawn as
in this client: levels, heights, light, roofs, water and animations. It only shows;
nothing in it can play. The dashboard of
[atrinik/playtester](https://github.com/atrinik/playtester) uses it for its map.

Every release has it built as `atrinik-watch.tar.gz`. Pin the version and the
checksum of the file. `npm run build:watch` in `web/` makes the same in `dist-watch/`.

| File | |
|---|---|
| `watch.js`, `watch.css` | The module to import and its styles. The names stay |
| `*-HASH.js`, `*-HASH.wasm` | What the module loads by itself, from beside it. The names change with the content, so browsers may keep them |
| `LICENSE`, `THIRD_PARTY_NOTICES.txt` | Keep them with the rest |

There is no art in it. The page brings the pictures of the content it shows, and
what it says of its walls and roofs; their licences are its own matter.

## Using it

```js
import { Watch } from '/watch/watch.js';

const watch = new Watch({
  size: [17, 17],              // the view the character's client asked its server for
  faces, animations,           // text: the server's lists `bmaps` and `anims`
  face: async (name) => png,   // bytes of the picture with this name
  materials: '/content/materials/', // may be left out: see Walls and roofs
  pointed(square, x, y) {},    // the mouse is over a square, or over none
  chosen(square) {},           // a square was clicked or tapped
  failed(reason) {},           // it cannot draw, and has ended
});
place.append(watch.element);   // it fills a positioned element, and may move to another
watch.receive(records);
```

`new Watch` throws if one of the lists cannot be read. After `stop` or `failed`,
nothing is called any more.

A `square` has `x` and `y` in the coordinates of the character's map, `own` for where
they stand, and `named`, the names and health of who and what is there.

`watch.target`, `watch.marked` and `watch.names` choose what is marked and whether
names show. `watch.resize(1)` and `watch.resize(-1)` change the size, `watch.resize(0)`
fits the whole view, and `watch.stop()` ends it.

## Walls and roofs

Walls, roofs and the slopes of caves have a shape of their own if the page has the
folder `materials/` of an [atrinik/content](https://github.com/atrinik/content)
release: unpack `atrinik-content-VERSION-materials.tar.gz`, serve the folder as it is,
and give its address as `materials`. Asked for are its `kinds.json`, which has to come
as `application/json`, and the pictures of all stone, wood and roofs that it names,
also of those that do not show: `NAME.png`, or `NAME-half.png` at the smallest zoom.
Take the release whose pictures the page shows.

The ground keeps the pictures of the server here; only the game itself draws it anew.

Without `materials`, they are flat pictures, and nothing is asked for. They are also
if the table or a picture cannot be read; the browser's console then says why. From another origin,
the folder needs CORS headers.

## Records

`receive` takes the packets that the character's own client got, one after the other,
as the gateway's `-record` writes them: the command (a byte), the length (four bytes,
big-endian) and the body. It reads MAP, CELESTIAL, CELESTIAL_STRUCTURE and, for the
time, MAPSTATS, and passes over the rest.

The first MAP has to be one of a new map. A page that joins later needs one made up
from what is known of the map by then; it may be longer than a server's packet. After
one, all that was there before is gone.

`receive` throws at a packet that does not fit. Then start over the same way, with
the sky and roofs that belong to the map before it.

## What the page has to allow

- WebAssembly: `'wasm-unsafe-eval'` in the `script-src` of a Content-Security-Policy.
- `application/wasm` as the type of the `.wasm` files.
- The classes `world`, `surface`, `overlay`, `mark`, `marks`, `square` and `watch`, and the id
  `world`, are the scene's own: the page should not use or style them.
- WebGL 2. It does not need HTTPS, as WebGPU would.
