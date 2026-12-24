# One client, more than one kind of server

The client is made to play on servers that speak different protocols, as
[walking around the new server](https://github.com/atrinik/server/blob/main/decisions/0006-walk-around.md)
plans it. Today there is one kind, Classic. What only its servers need is in
`web/src/classic/`, its tests in `web/test/classic/`. Everything else is shared:
drawing, sky, light, sound, controls and windows.

## The interface

| File in `web/src/` | What it says |
|---|---|
| `servers.ts` | Which kinds there are. Each is loaded only when the list of servers has one of them that can be played |
| `server.ts` | `Part` connects and logs in; `Connection` makes characters and takes one into the game; `Events` is what it tells |
| `play/play.ts` | `Play`, a character in the game: what every server has, and the abilities that only some have |
| `world/source.ts`, `world/map.ts` | `WorldSource`, what there is to draw |
| `controls.ts` | `Moving`, what walks where the player pushes and clicks |
| `assets/files.ts` | `Files`, where pictures and lists come from |

An entry in the list of servers (`net/directory.ts`) names its `protocol`.

**Windows ask.** A window, button or key shows only with the abilities it needs:
`has(play, 'items', 'stats')`. The table of windows in `ui/menu.tsx` lists them, and
the help names only the keys that do something.

**Between tiles.** An object, and the player, belongs to its nearest tile, and `off`
says how far from the middle of it it is. Without `off`, as in all that Classic sends,
it stands in the middle. The scene draws objects, their lamps and the view there; the
maps in the corner and in the window still show the nearest tile. A tile holds seven
objects of each kind, one for each sub-layer.

`test/boundaries.test.ts` fails when shared code or a shared test imports from a
server's folder, types included. Only `servers.ts` may, with `import()`.

## Taking Classic out

1. Delete `web/src/classic/` and `web/test/classic/`, its line in `web/src/servers.ts`,
   and its name in `web/test/boundaries.test.ts`.
2. Give `web/src/net/directory.ts`, the servers that `web/src/app.ts` offers without the
   list, and the test server in `web/src/main.tsx` another source; all are Classic servers.
3. Delete what is only about its packets and its gateway: `gateway/`, `docs/GATEWAY.md`,
   `docs/wire/`, `web/tools/generate-commands.mjs`, and the gateway's part of the deployment.
4. Tidy what shared code still has in Classic's form: the numbers in `play/stats.ts` and
   `play/items.ts`, the lists that `assets/` reads, and the browser runs in `web/e2e/`.
