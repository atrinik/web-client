# Provenance

This is an independent MIT implementation, developed primarily by agents under
Zoey Rose's direction and review. Atrinik Classic is GPL-2.0-or-later, and its
client is not a source for this repository.

- Contributors do not read Classic's `client/` sources for this work, or copy
  its test fixtures.
- Wire facts come from Classic's documented contracts (`protocol/README.md`,
  `server/doc/`), the MIT-licensed `atrinik/playtester`, and observing a running
  server.
- `web/src/classic/protocol/commands.ts` holds only command names, numbers and the
  protocol version, generated from Classic's published command schema.
- The login sequence and packet framing follow `atrinik/playtester`
  (`client.py`, `protocol.py`, `transport.py`).
- `docs/wire/world.md`, `play.md`, `sky.md`, `effects.md`, `equipment.md`,
  `regions.md`, `party.md` and `spells.md` are facts-only notes. Agents that
  wrote no client code made them from Classic's server, shared library, content
  and documents; they did not open `client/`. The agents that wrote the client
  worked from the notes, and added to `effects.md` and
  `equipment.md` what their own test
  characters saw on a local server.
- `web/test/classic/recorded/` holds map packets that a local server sent to a throwaway
  character, recorded with the gateway's `-record`. They describe parts of nine
  Atrinik maps (names, paths, face numbers and heights), which keep the licence
  of Atrinik's content; there are no pictures or whole maps.
- How art sits on tiles, and how far levels are apart, was measured on the art
  and in this client's own pictures of a local server's maps.
- The field stone of some walls and the wood, glass and iron of their windows
  (`web/src/assets/masonry.ts`) are drawn in the browser by this repository's own
  code, under its MIT licence. There are no image files, and nothing of Atrinik's art
  is in them. The stones' colours and sizes in `web/src/world/walls.ts` were chosen to
  resemble Atrinik's walls, with the average colours of those pictures as a guide.
- All other stone, the planks and what covers the roofs are pictures that play.atrinik.com
  serves from releases of `atrinik/content`: by Seraphina Studios, licensed under CC BY 4.0
  and made from CC0 sources, with their credits. They are not in this repository, and the
  tests use made-up ones. The edges and caps of roofs (`web/src/assets/roofing.ts`) are drawn
  by this repository's own code in the mean colour of those pictures.
- The rock of the caves (`web/src/assets/rock.ts`) is drawn the same way, under
  the same licence, without any of Atrinik's art.
- The pictures of people that play.atrinik.com serves come from releases of
  `atrinik/content`, with their credits; which skin, hair and clothes go with a name
  is documented there. They are not in this repository, and the tests
  use made-up boxes.
- Which shape a picture of a wall, a roof or a cave slope stands for comes from a table in
  releases of `atrinik/content`, documented there in `docs/WALL_KINDS.md`. It is not in this
  repository; the tests use a short one of their own.
- The pictures of the ground and of what grows on it come from releases of `atrinik/content` too, by
  Seraphina Studios under CC BY 4.0, with their sources and credits, and so does the list that says which old floor
  is which ground. They are not in this repository. How much of a tile the old pictures of edges cover
  (`web/src/assets/edges.ts`) was measured on those pictures; the new edges are drawn by this repository's own code.
- The new pictures of furniture, doors, trees and other things, and the tables that say which old ones they stand for, come from
  the same releases, on the same terms, documented there in `docs/OBJECT_PICTURES.md`. They are not in this repository either.
- The new server's part (`web/src/atrinik/`) was written from the MIT-licensed
  `atrinik/protocol`, `atrinik/server` and `tilewright-world`, whose rule of sight it
  follows. Its two grey placeholders are drawn for this client. Its tests use a made-up place, and the examples
  of calendar and weather from the protocol (`web/test/atrinik/play-weather-v1.json`, a copy of its `fixtures/play-weather-v1.json`).
- The sounds of rain, wind and thunder on the new server are worked out from noise by this repository's own code
  (`web/src/rumble.ts`), and rain, snow, fog and lightning are its own effect files. No recording and no art is in them.
- The music that play.atrinik.com serves comes from releases of `atrinik/sound`,
  only tracks that its licence review allows, with their credits. The format of
  the release's manifests is documented there. How music changes from place to
  place was made up here, not taken from Classic's client.
- **Known exposure:** during planning, agents surveyed Classic's client,
  including its drawing code, and the planning session read parts of
  `libatrinik/socket.h`, `libatrinik/socket_asset.c` and
  `server/src/socket/request.c`. The asset request layout, stream kinds and
  limits come from there. No code was copied.

The general policy is
[atrinik/getting-started `docs/PROVENANCE.md`](https://github.com/atrinik/getting-started/blob/main/docs/PROVENANCE.md).
Atrinik's art, maps and sound keep their own licences and are not in this
repository, apart from the recorded packets above.
