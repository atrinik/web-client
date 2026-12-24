# Atrinik Classic wire facts: region map and minimap (protocol 1085)

Facts-only note for a clean-room client. Nothing under `client/` was read. Read at server commit `07283a9fc`, installed content release 1.40.0. Conventions, MAP layout and asset streams are those of [world.md](world.md).

**Confidence.** Unmarked = read in the server, documents or content. **[M]** = measured on real files. **[inf]** = inferred. **[OBS]** = not determined by the server.

**Measured pictures:** the 25 picture/.def pairs in the official server image 5.101.0 (content 1.14.0), copied out without running it. Its `regions.reg` is identical to the installed one. Not checked: pictures made from newer content, or anything on a running server.

**In short**
- A region map is a flat top-down PNG, 3 × 3 pixels per tile, plus a small text file that places map paths, labels and tooltips on it.
- The server gives the whole picture to anybody who asks. Hiding unexplored places is **only** the client's work.
- The server remembers explored tiles per account and tells the client only about the maps it asks for, plus new discoveries.
- A local server has **no** pictures unless somebody puts them there.

## 1. REGION_EXPLORATION
Sources: `server/exploration.c`, `socket/request.c`, `socket/server.c`, `server/doc/REGION_EXPLORATION.md`.

**S2C, command 32.** u8 operation, then:

| Op | Name | Rest |
|---|---|---|
| 0 | RESET | cstr account name |
| 1 | BITMAP | cstr path, u16 width, u16 height, ceil(w·h/8) bytes |
| 2 | PATCH | cstr path, u16 width, u16 height, u16 count, count × (u16 byte index, u8 mask) |
| 3 | EMPTY | cstr path: nothing is recorded for it |

**C2S, command 25.** u8 0, cstr path, u16 count, count bytes. The bytes are the bitmap that the client already has; count 0 = nothing cached.

**Bitmap:** row-major, lowest bit first. Tile (x, y): n = y·width + x, byte n >> 3, bit n & 7. Width is that of the map, in tiles. A 24 × 24 map is 72 bytes. Unused bits at the end are 0.

**Combining:** always OR into what is there. Nothing is ever un-explored; there are no versions, generations or acknowledgements. BITMAP is the complete stored bitmap, PATCH only the missing or new bits.

| Limit | Value |
|---|---|
| Path | 1..255 bytes, starts with `/`, more than just `/`; no empty, `.` or `..` part, backslash, colon or control character |
| Width, height | 1..256 each |
| Maps per account, and waiting per session | 10,000 |
| PATCH | 1..8192 entries, indices strictly rising, masks nonzero, no unused bits |
| PATCH is used when | 2 + 3 × count < bitmap bytes; for 24 × 24, at most 23 changed bytes |
| Sent per map draw | 32 records; pauses while over 1 MiB or 1024 packets wait on the connection |

**When it is sent**

| Moment | What |
|---|---|
| Entering with a character | RESET only. **No history follows by itself** |
| Request, map unknown to the account | EMPTY |
| Request, something missing | BITMAP or PATCH |
| Request, cache already complete | **no answer at all**. Do not wait for one |
| A tile is seen for the first time | BITMAP or PATCH, just before the MAP update that shows it, also to the account's other sessions |
| Region or map change | nothing special; the client asks for the maps it needs |

- Records leave only when the server draws a map for that player (normally every tick), not in direct reply.
- History is per **account**: all its characters share it.
- RESET names the account so that a client can keep a cache for the right account and server. A cache is optional: asking with count 0 always works. After RESET, start from an empty mask (or that account's cache) and ask again.

**Requests cost game commands (surprise)**
- They wait in the same queue as movement: in order, at most 15 a tick, and only while the player has speed left.
- `strakewood_island` has 572 map paths. All at once is at least 39 ticks (about 5 s), and a MOVE sent after them waits behind them.
- CLEAR without a payload drops buffered commands, **so it can drop waiting requests** too. Those get no answer. **[inf]**
- Safe: a few requests per tick, nearest maps first, ask again for paths without an answer later. Repeating is harmless.

**Invalid requests:** unknown operation, bad path, trailing or missing bytes, count over 8192, or for a known map a nonzero count that is not its exact bitmap size, or set unused bits. The server logs it and ignores it: no answer, the connection stays. Not allowed before playing.

**What counts as explored:** a cell on the player's **own level** (depth 0) that is in sight now, not hidden by roof or wall boundary, on a map that is not private (unique), whose region or an ancestor has a region map. Neighbour maps in the view count too. Remembered cells, other levels and maps without a region map do not.
- It covers what was **in view**, not only where the player stood. The view size from SETUP therefore decides how much one step uncovers.
- A level is a map of its own with its own path: `world_1_67` and `world_1_67_1` have separate bitmaps.
- The map's region does not have to match the picture: caves and houses below a region with a map are recorded too, although no .def lists them. Bitmaps can therefore arrive for paths that no picture has. Keep or ignore them.

**Related**
- REGION_MAP (S2C 23) is defined but the server has no code that sends it.
- Region map **item**: inventory item type 7 (`region_map`), whose name is a region's short name, for example `incuna`. The help text says that a map of a region must be found before it can be seen, and the exploration document calls these "reveal items". On the server the item only counts in statistics. That it shows the whole region without the mask is **[inf]**.
- In the installed content only one exists: the dock master Gulliver in Incuna gives `incuna`.

**The map of a place.** Dungeons, houses and upper floors have no picture, or not one that the maps show. For them the client draws its own (`web/src/world/chart.ts`): the colour of every tile that was in sight on the player's own level, as the MAP packets showed it. Map pieces hold whole rooms, so tiles out of sight never come from them. It is kept until the page closes, also over a lost connection. Leaving through stairs starts new coordinates; the path in MAP tells which place the player has come back to.

## 2. The files
Sources: `modules/world_maker.c`, `socket/assets.c`, `socket/init.c`, `server/README.md`, `server/Dockerfile`, `tools/dev/run-local`.

**Getting them:** single asset stream (kind 2, world.md section 7), paths `client-maps/REGION.png` and `client-maps/REGION.def`. REGION is the short name from MAP. Names can hold `-` (`incuna_-1`).
- Not compressed (no `.zz`). Status 1 = this server has none.
- Sending the cached size and SHA-256 gives status 2 when unchanged. This matters: the largest picture is 1.45 MB.
- They are not in `data/listing.txt`. Allowed after SETUP; login is not needed.
- The server reads them **once, at start**. New files need a restart.

**Where they are**

| Place | Pictures |
|---|---|
| Released server image | yes, made during the image build |
| Production server | expected, since it is a released server **[inf]** |
| Content release (installed content) | **no**; only `regions.reg` and the maps they are made from |
| `tools/dev/run-local` | **no**: an empty directory `build/integrated-linux-debug/run-local/STATE/assets/client-maps` |

To get them locally: copy a pair of files into that directory and restart, or run `server/generate-region-maps.sh` (builds the server, runs it in generator mode, writes to `server/assets/client-maps`).

**.def format:** text, one entry per line, words split by one space, `\n` ends, ASCII [M]. **All positions and sizes are hexadecimal without prefix; the three header numbers are decimal.**

| Line | Meaning |
|---|---|
| `pixel_size 3` | pixels per tile, each way |
| `map_size_x 24`, `map_size_y 24` | size of the region's first map in tiles |
| `map X Y PATH [REGIONS]` | pixel of the map's top left corner; REGIONS is a comma list |
| `label X Y NAME TEXT…` | text at a pixel; TEXT is the rest of the line |
| `label_hide` | the label above starts hidden **[inf, from the name]** |
| `tooltip X Y W H NAME TEXT…` | rectangle with a text on hover |
| `t_outline [#rrggbb] [SIZE]` | the tooltip above has an outline; defaults `#ff0000` and 1; SIZE decimal |
| `tooltip_hide` | the same for the tooltip above **[inf]** |

- REGIONS is written only when it differs from the line before, so carry it forward. It holds the map's own region, then `world`. Example: `brynknot,world`. It leaves `strakewood_island` out.
- TEXT can hold markup (`[size=14]`, `[font=serif 14]`, closing tags) and a literal backslash + n for a new line. A label without text has `???`.
- NAME has no spaces and is an identifier, not for display. What the anchor point of a label is: [OBS].
- **The start map (and its upper floors) can appear twice**, always at the same position [M]; a label can repeat too (`everlink`).
- **One broken number [M]:** the tooltip `basilica_holy_wisdom` has height `ffffffee`, a negative 32-bit number (-18). Read sizes as signed 32-bit and skip those that are not positive.
- `label_hide` and `tooltip_hide` occur **nowhere** in the 25 files, and no installed map sets that mark. What uncovers one is unknown.
- There are no quest marks, exits, creatures or player positions in a .def.
- Counts [M]: 1261 map lines, 22 labels, 92 tooltips, 1 outline. All listed maps are 24 × 24 tiles, so 72 × 72 pixels.

**Sizes [M]** (25 pictures: 2.66 MB together; all .def: 69 kB)

| Pixels | Regions |
|---|---|
| 1656 × 2232 | strakewood_island (1,449,467 bytes) |
| 1080 × 1080; 1008 × 648 | creation (243,549); eld_woods_island (325,177) |
| 648 × 504; 432 × 504; 504 × 288 | lyondale_archipelago; incuna (107,486); underground_city_c |
| 360 × 360; 360 × 288 | rockforge, rockforge2, rockforge_mines, underground_city; dragons_island |
| 288 × 504; 288 × 432; 288 × 288 | berri_lur; underground_city_b; incuna_-1, incuna_-2, underground_city_a |
| 288 × 216; 288 × 144; 216 × 216 | forgotten_tunnels; everlink; promethia_island |
| 144 × 144; 72 × 144; 72 × 72 | zechna_temple, _b, _c, _d; rockforge_palace; bone_cairn |

**From tile to pixel:** px = X + 3·x, py = Y + 3·y; the tile fills 3 × 3 pixels. **Flat, straight from above:** +x is right, +y is down, north is up. It is not the diamond view of the game, where north points up and to the right.
- Example: `world_1_68` is at hex 318, 7e0 = (792, 2016), so tile 12 12 is the box from (828, 2052).

**What the picture shows**
- Each tile has the average colour of its pictures, blended with its neighbours, higher ground darker. Drawn: floors, floor masks, walls, doors, exits, signs, altars, and blocking scenery such as trees. Not drawn: creatures, items.
- Only the **ground floor** of each place is drawn. Upper floors have `map` lines at the same position as the ground floor, but no picture of their own.
- Levels below ground are separate regions with their own picture (`incuna_-1`), or have none.
- Sea regions have a `map_bg` colour (`#009ffb`) and no transparency. The others are transparent where there is no map (`incuna_-1`: 25 %) and black where a map has nothing.
- Three `hide` marks in the content are already painted black. Nothing in the .def tells of them.

## 3. Regions
Sources: content `maps/regions.reg`, `server/region.c`, `socket/request.c`.

**On the wire:** MAP updates of type 1 and 2 carry the region-map flag, region name, region long name and map path. **The name is not the map's own region but the nearest one, going up, that has a picture.** In Brynknot it says `strakewood_island`, "The Strakewood Island". Without one, both strings are empty and the flag is 0.

| Group | Regions |
|---|---|
| Own picture (25) | those in section 2 |
| Uses `strakewood_island` | strakewood_island_underground, strakewood_island_gm, strakewood_abandoned_mine, brynknot, greyton, aris, asteria, asteria_palace_dungeon, asteria_sewers, fort_sether, fort_ghzal, centennial, old_outpost, dark_cave, giant_stronghold, nawerhals, mount_winter, glacial_hollow, rubble_mountains, neurok_valley, southern_shores, firos_woods, muddy_pit, abandoned_city |
| Uses `lyondale_archipelago` | lyondale_archipelago_wizard, morliana |
| Uses `eld_woods_island` | clearhaven |
| None (7) | world, ship, deserted_tutorial_island (where new characters start), ocean, three celestial test regions |

**The flag** is 1 when the region has a picture, the map is at ground level or higher (or its own region has the picture), **and** the file name starts like the region's first map up to the first `_` (`world_…`). So on the same island:

| Place | Name on the wire | Flag |
|---|---|---|
| Brynknot, streets and tavern floors above | strakewood_island | 1 |
| Below Fort Sether, `world_4_53_-1` | strakewood_island | 0 |
| Dark Cave, `dark_cave_0102` | strakewood_island | 0 |
| Forgotten Tunnels, `world_3_81_-1` | forgotten_tunnels | 1 |
| Tutorial ship | empty | 0 |

**Flag 1 does not promise a `map` line.** Of 1238 installed maps with flag 1, 8 are missing from the measured .def files: `world_17_41`, `world_4_53_1`, `world_0_51_1` and `_2`, `world_-1_51_1`, `world_1_73_-1` and `_-2`, `world_5_84_-3` [M, older pictures]. No player position can be drawn there.

**Without a picture** (flag 0, status 1, or path not in the .def): the server's README says that a client then has only its dynamic area map. For flag 0 with a name, showing the region's picture without a player mark is a choice of the client.

## 4. The mask
- One bit is one tile, so one 3 × 3 pixel box: for each `map` line whose path has a bitmap, uncover the boxes of the set bits.
- Use the **bitmap's own width and height**. They were fixed when the map was first explored, and can differ from the map's size now. Clip to the picture.
- **Everything else must be covered**: the picture, and also labels, tooltips, outlines and the transparent or black shape, since they give away places too. Whether a tooltip appears with its first, its centre or all of its tiles: [OBS].
- Colours are blended with the eight neighbours, so an explored box can carry a hint of an unexplored one. This is in the picture and is small.
- The picture reaches the browser complete, so the mask stops honest players only. A real guarantee would need another server.
- Upper floors share the ground floor's position. Seeing `world_1_67_1` would uncover ground-floor pixels that were never seen. **Using only the bitmaps of ground-floor paths avoids this.** Which path that is: the picture was drawn from the map with no level number, or for an underground region the level of its first map.
- A client can also mark tiles itself from MAP (depth 0, fog 0), but the server's records already arrive with the same update.

## 5. Minimap from MAP alone
Sources: `socket/request.c`, `types/monster.c`, content archetypes; layers, flags and colours in world.md sections 3 and 4.

| Thing | How to tell |
|---|---|
| Unknown | no record |
| Known, not in sight | soft-cleared, or fog byte 1 |
| Floor | an object in layer 1, any sub-layer |
| Wall, tree, rock | an object in layer 5 without the door, exit or roof flag. Of 1378 archetypes with a wall or scenery type in this layer, 1217 block [M]: a good guess, **not a fact on the wire** |
| Blocks sight | occluder bit 1 |
| Door | second flag 512; occluder bit 8 while it is closed |
| Exit | second flag 1024: usable destination. Some look like floor or stand in other layers, so test the flag on every layer |
| Roof | second flag 256: leave it out |
| Item | layers 3 and 4, but decoration is there too. The wire does not tell them apart |
| Self | centre cell, layer 6, no target field |
| Friend, not friend | second flag 8: its u8 is 1 = friend, 0 = not |
| Other player | **no flag.** Name colour `ffffff` or `00ff00` (party) with friend 1 fits; `00ff00` is also a creature's level colour, and `ff3030` a hostile player or a strong creature |

- **Friend 0 is not the same as enemy.** It also covers creatures of no friendly faction, everybody while forced combat is on, and players in PvP areas.
- **Passable is not on the wire.** Neither are water, terrain kind or locked doors. A floor step over 12 z also blocks (world.md section 3).
- **No floor colours are on the wire.** The region pictures use the average colour of all visible pixels of a face; a client can compute the same from its art. The light words tell dark cells.
- Levels: use depth 0 only. Heights are there for shading slopes.
- MAP has no compass: north is up and to the right in the game view. A flat minimap turned by 45° matches it; an unturned one matches the region map.

## 6. Commands and places for tests
Sources: content `maps/python/commands`, `server/commands.c`, world.md section 10. There is **no** `/region_map` command and no command that uncovers a map.

| Command (operator) | Effect |
|---|---|
| `/tpto PATH [X] [Y]` | teleport |
| `/tpregion NAME` | to the first map of the first region with a picture whose short name **starts with** NAME |
| `/create 1 region_map name incuna` | the item; attribute form **[inf]**, not tried |

| Purpose | Command |
|---|---|
| Town on the largest picture | `/tpto /shattered_islands/world_1_68 12 12`; pixel (828, 2052) |
| Next map, tavern tooltip at (795, 1980) | `/tpto /shattered_islands/world_1_67 12 11` |
| Upper floor, same pixels, own bitmap | `/tpto /shattered_islands/world_1_67_1 12 13` |
| Name set, flag 0 | `/tpto /shattered_islands/world_4_53_-1 11 12` |
| Underground region with a picture | `/tpto /shattered_islands/world_3_81_-1 12 11` |
| Smallest picture | `/tpregion bone_cairn` |
| Transparent parts | `/tpregion incuna_-1` |
| No region map at all | `/tpto /shattered_islands/deserted_tutorial_island/ship_lower_deck 1 2` |

To start again with nothing explored, use a new account. The records lie beside the account file as `NAME.exploration`; the server reads that file when the account's first session enters.

## 7. Licence facts
- No statement about the generated pictures themselves was found, neither in Classic nor in the content.
- They are made from content maps and the colours of content art. The content README says that its licensing is mixed: `arch/COPYING`, `maps/COPYING` and the nearest `LICENSE` decide, and there is no blanket licence. `maps/COPYING` is the GPL version 2; `arch/COPYING` points to a licence file per directory.
- The released server image that holds them is labelled GPL-2.0-or-later as a whole.
- So treat them like Atrinik's maps and art **[inf]**: fetch from the server or a build step, not into this repository.
