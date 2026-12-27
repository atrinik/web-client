# Atrinik Classic wire facts: map, assets, movement (protocol 1085)

Facts-only note for a clean-room client. Nothing under `client/` was read. Read at server commit `07283a9fc`, content `b9657299a`.

**Conventions.** Integers are big-endian. `cstr` = bytes ended by one NUL. `i` signed, `u` unsigned. Server tick = 125 ms (8/s).
**Confidence.** Unmarked = read in the server, protocol or content. **[inf]** = inferred from server behaviour or content data. **[OBS]** = not determined by the server; section 11 says what this client does.
**Sources** are named per section (`server/src/...`, `libatrinik/...`, `server/doc/...`).

## 0. Command ids

Source: `protocol/schema/game-commands.json`.

| Dir | Ids |
|---|---|
| C2S | CONTROL 0, ASK_FACE 1, SETUP 2, VERSION 3, CLEAR 4, REQUEST_UPDATE 5, KEEPALIVE 6, ACCOUNT 7, ITEM_EXAMINE 8, ITEM_APPLY 9, ITEM_MOVE 10, ASK_RESOURCE 11, PLAYER_CMD 12, ITEM_LOCK 13, ITEM_MARK 14, FIRE 15, QUICKSLOT 16, QUESTLIST 17, MOVE_PATH 18, COMBAT 19, TALK 20, MOVE 21, TARGET 22, ACCESS_AUTH 23, ACCESS_ADMIN 24, REGION_EXPLORATION 25, BOOK_EDIT 26 |
| S2C | MAP 0, DRAWINFO 1, FILE_UPDATE 2, ITEM 3, SOUND 4, TARGET 5, ITEM_UPDATE 6, ITEM_DELETE 7, STATS 8, IMAGE 9, ANIM 10, PLAYER 11, MAPSTATS 12, RESOURCE 13, VERSION 14, SETUP 15, CONTROL 16, PAINTING 17, CHARACTERS 18, BOOK 19, PARTY 20, QUICKSLOT 21, COMPRESSED 22, REGION_MAP 23, SOUND_AMBIENT 24, INTERFACE 25, NOTIFICATION 26, KEEPALIVE 27, PLAYER_STATUS 28, ACCESS_RESULT 29, ACCESS_ADMIN_RESULT 30, ACCESS_POLICY 31, REGION_EXPLORATION 32, BOOK_EDIT 33, CELESTIAL 34, CELESTIAL_STRUCTURE 35 |

## 1. MAP packet header

Sources: `socket/request.c`, `server/map.c`, `libatrinik/socket.h`, `doc/MAP_RENDERING.md`.

First byte, u8 update type: 0 same map, 1 new map, 2 connected map, 3 partial (continuation).

**A. Metadata, types 1 and 2 only, in this order**

| Field | Type | Notes |
|---|---|---|
| map name | cstr ≤4095 | always wrapped in `[b][o=#000000]…[/o][/b]` markup |
| music | cstr ≤4095 | file name; `no_music` if none |
| weather | cstr ≤255 | `none` if none |
| height-difference flag | u8 0/1 | the map is authored with the `height_diff` header |
| region-map flag | u8 0/1 | a region map can be shown for this map |
| region name | cstr ≤255 | internal name |
| region long name | cstr ≤255 | display name |
| map path | cstr ≤4095 | |
| type 1: width, height | u8, u8 | map size in tiles |
| type 2: connected tile, dx, dy, dz | u8 1..10, i8, i8, i8 | see C |

The height flag is not a switch for whether z values exist: many maps with sloped floors lack it. What a receiver does with it: [OBS].

**B. Position, types 0, 1, 2 (follows A when A is present)**

| Field | Type | Notes |
|---|---|---|
| x, y | u8, u8 | the player's tile on the player's own map |
| sub-layer | u8 0..6 | sub-layer the player stands on |
| continuations | u16 ≤4096 | number of type 3 packets that follow; bit 0x8000 is retired, treat as malformed |
| level count | u8 1..13 | |
| levels | | see D |

**C. Scrolling**

- dx, dy = how far the player moved, in tiles; dz = change of level (+1 up, -1 down).
- New view cell (x, y) at depth d takes the old content of (x+dx, y+dy) at depth d+dz. **Depth keys do shift**: after going up, old depth +1 is the new depth 0.
- Cells or depths with no old source are empty/unknown. The server forgets whatever scrolled out and resends it in full later.
- Type 0 sends no offsets: shift = new player x,y minus previous x,y, at any distance. A teleport **within one map** is therefore also type 0 with a large shift; with no overlap everything is resent.
- Type 2 is used for a map reachable through tiling links. Anything else is type 1: drop all map state.
- Connected tile ids:

| 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|---|---|---|
| N | E | S | W | NE | SE | SW | NW | up (dz +1) | down (dz -1) |

**D. Levels**

Each level: i8 depth (-6..+6, relative to the player's level), u32 payload size in bytes, then tile records (section 2).

- Size 0 = the depth exists but has no change, or its data is in a continuation.
- The full header declares the complete set of active depths. Depth 0 is always declared. Drop depths that are not listed.

**E. Continuations, type 3**

u8 3, u8 x, u8 y, u8 sub-layer (all equal to the full packet), u16 sequence number (from 1), u8 level count, levels.

- Depths are a subset of the declared ones, sizes nonzero. No metadata.
- One depth may appear in several continuations; splits fall only between tile records.
- Packet payload limit 65534 bytes. Apply full packet plus all continuations as **one** atomic update.

**F. Other sequencing**

- CELESTIAL and CELESTIAL_STRUCTURE arrive immediately before the MAP they belong to, when changed.
- After types 1 and 2 the server sends the time in MAPSTATS. When area info changes on the same map, MAPSTATS carries the new name/music/weather.
- When the player's experience level changes, the server clears its delta cache without a notice: the next type 0 update resends every visible cell in full. After an aborted update it sends a type 1.
- SOUND_AMBIENT is a repeated list: u8 x, u8 y, u32 previous sound id, u32 id (0 = removed); if id is nonzero then cstr file, u8 volume, u8 max range.

## 2. View window and tile record

Sources: `socket/request.c`, `libatrinik/socket.h`, `doc/MAP_RENDERING.md`, `doc/CLIENT_LIGHTING.md`.

**Window**

- SETUP subtype 1 carries u8 w, u8 h. Allowed 13..32 each; if either is outside, both become 32. Default 32×32.
- **The player is at view cell (w/2, h/2), integer division**: (16,16) at 32×32, (8,8) at 17×17.
- Map tile = player tile + view cell - half. View (0,0) is the lowest x and lowest y (north-west).
- Record order inside a level: y high to low, then x high to low. Levels go from -6 to +6.

**Record: u16 mask, then fields**

| Mask bits | Meaning |
|---|---|
| 15..11 | view x |
| 10..6 | view y |
| 0x01 | support height follows |
| 0x02 | clear; the record ends after the mask |
| 0x04 | light of sub-layer 0 follows |
| 0x08 | light of sub-layers 1..6 follows |
| 0x10 | hard clear; only together with 0x02 |
| 0x20 | fog byte follows |

Field order when 0x02 is absent:

| # | Field | Type | Present if |
|---|---|---|---|
| 1 | support height | i16 | 0x01 |
| 2 | fog | u8 0/1 | 0x20 |
| 3 | light, sub-layer 0 | i16 | 0x04 |
| 4 | light, sub-layers 1..6 | 6×i16 | 0x08 |
| 5 | layer entry count | u8 ≤49 | always |
| 6 | layer entries | section 4 | |
| 7 | extension flags | u8 | always |
| 8 | extension data | below | |

**Extension data, in this order**

| Flag | Content |
|---|---|
| 2 | RGB light: u8 bitmap of sub-layers (7 bits), then 3×u16 per set bit. Bitmap 0 = back to scalar light for all. Valid, but a 1085 server does not send it in practice |
| 1 | effects: u8 count ≤7; each u8 sub-layer, u8 kind (1 damage, 2 kill), i16 value |
| 8 | local light: u8 n 1..7, then n bytes; sub-layers from n upward reuse the last byte |
| 16 | occluder: u16 bits, u16 face attenuation nibbles (N, E, S, W from the low nibble), u8 vertical attenuation (low nibble) |

Any other flag is malformed.

**Support height** (i16)

- Same unit as object z (pixels, section 5). Maximum of 0 and the z of all floors in the cell. **Depth 0 only.**
- It is the base that linked upper levels rest on. It can come alone (0 layers) even for a blocked cell never seen.

**Clear, hard clear, fog**

| Wire | Meaning | What to keep |
|---|---|---|
| 0x02 alone, **soft clear** | cell at depth 0 went out of sight | keep floor, floor mask and wall (layers 1, 2, 5) as remembered; drop items, living, effects, targets |
| 0x12, **hard clear** | camera-hidden cell, now-empty cell, blocked cell below depth 0, out-of-map cell at another depth | erase everything, including memory |
| fog byte 1 | structure still sent although the cell is not in sight: blocked depth-0 cell kept for a visible roof, or a covered exterior wall boundary | show as remembered, not live |
| fog byte 0 | cell is live | |

- The fog byte is sent when the server has not told this cell's state yet (its first full record, also after a clear) or when it changes.
- Ordinary loss of sight is the soft clear, **not** a fog byte.
- After a soft clear the server treats all layers as gone. The next visible record has the fog byte, lists every present layer and sends no removals, so replace the remembered layers then. **[inf, high]**
- Remembered cells still get light-only or support-only records (0 layers, no fog byte). Do not drop layers for those.
- A fog change without an earlier clear is a normal delta.

**Light words** (i16, Q4.11)

- 2048 = full daylight, 0 = none, negative = darkness. Range ±32767.
- Server raw unit: raw 1280 = daylight; word = sign × floor((abs(raw)·8 + 2) / 5).
- They hold the environment only. Local lights and celestial light are **not** included.
- For simple first pictures: light = word + local level × 256, plus a constant for daylight on outdoor maps. That is an approximation, not the specified result. Full composition is in `doc/CLIENT_LIGHTING.md` and `doc/CLIENT_CELESTIAL.md`.

**Local light byte**: bits 0-4 signed level -15..15 (-16 invalid; one level = 1/8 daylight = 256 on the word scale). 0x20 = viewer's lighting-off override (add 2048). 0x40 reserved. 0x80 = vision floor (at least raw 100 = 160 on the word scale).

**Occluder bits**: 1 blocks view, 2 floor, 4 roof, 8 closed door, 0x100..0x2000 closed face N, E, S, W, up, down. Attenuation a: 0 open, 1..14 passes (256-16a)/256, 15 opaque.

**CELESTIAL payload** (complete replacement each time)

| Field | Type |
|---|---|
| generation | u32, starts at 1, always advances |
| start of the current hour | u64 game seconds |
| slot count | u8 |
| per slot: slot id | u8 0..254, increasing |
| day colour, night colour | 3×u16 each, linear Q0.16 |
| day, night brightness | u16 each, Q8.8, ≤1024 |
| moon colour, strength | 3×u16, u8 ≤20 |
| starlight colour, strength | 3×u16, u8 ≤2 |
| lunar period | u16 |
| current phases, then next-hour phases | each u8 hour 0..23, u16 season, u16 lunar age |

CELESTIAL_STRUCTURE describes roofs and openings per cell. The client's reader follows the layout published in `doc/CLIENT_CELESTIAL.md` (Structure inputs and the celestial closure).

## 3. Layers

Sources: `include/map.h`, `doc/fields/`.

| Layer | Name | Typical content |
|---|---|---|
| 0 | system | never sent |
| 1 | floor | ground tile |
| 2 | floor mask | road edges, carpets, grass overlay |
| 3 | item | items on the ground |
| 4 | item 2 | more items, decoration, some ladders |
| 5 | wall | walls, doors, trees, most exits, roofs |
| 6 | living | players, creatures |
| 7 | effect | spells, arrows, tall wall parts |

- Seven sub-layers (0..6), vertical stacks inside one tile (bridges, double masks).
- **Wire index = 7 × sub-layer + (layer - 1)**, so 0..48.
- Authored draw order: within one layer, sub-layer 1 is drawn right after sub-layer 0 of the *same* layer. So layer is the major key and sub-layer the minor key. How that combines with height and neighbouring tiles: [OBS].
- A mover takes the sub-layer of the highest floor that is at most 12 z above its current floor. A higher step blocks.

## 4. Layer entries (objects)

Sources: `socket/request.c`, `libatrinik/socket.h`, `include/object.h`.

**Removal**: u8 255, u8 index.

**Object**: u8 index, u16 face id (**animation id** when flag 0x04 is set), u8 object state, u8 flags, then optional data in this order:

| Flag | Data | Meaning |
|---|---|---|
| 0x01 | u8 | multi-part: high nibble shape, low nibble part |
| 0x02 | cstr ≤63, cstr ≤6 | name; colour as hex RGB without `#` |
| 0x04 | u8, u8, u8, [u8] | animation: speed; facing (direction + 1, so 1..9); anim flags; if "moving" is set, current frame inside the facing |
| 0x08 | i16 | height z, pixels, positive = up |
| 0x10 | none | infravision: visible to the viewer by heat in the dark |
| 0x20 | i16 | align, pixels, positive = right |
| 0x40 | none | double: the object is drawn twice |
| 0x80 | u32 + below | second flag word |

**Second flag word, data in this order**

| Flag | Data | Meaning |
|---|---|---|
| 1 | u8 | alpha. Absent = opaque |
| 2 | i16 | rotation, degrees; positive = anticlockwise [inf]: only so the foam on the maps lies along the ships |
| 4 | i16, i16 | zoom x, y in percent; 0 or 100 = none, below 0 = mirrored along that axis |
| 8 | u32, u8 | target id; 1 = friendly. On every living-layer object **except the viewer's own** |
| 16 | u8 | HP percent (min 1); only on the viewer's current target |
| 32 | none | priority; defined, never set by the server |
| 64 | none | second pass; set for doors and the whole living layer. Use: [OBS] |
| 128 | cstr ≤6, u8 | glow outline colour, speed. Speed unit: [OBS] |
| 256 | none | roof (hidden wall-layer object) |
| 512 | none | door |
| 1024 | none | exit with a usable destination |
| 2048 | i8, u8, u8 r, g, b | light emitter: radius (nonzero; negative = darkness, colour 0), flags (bit 0 flicker), sRGB colour. Always last |

**State byte**: 1 asleep, 2 confused, 4 paralysed, 8 scared, 16 blind, 32 invisible, 64 ethereal. Bit 128 is not sent.
**Anim flags**: 1 moving, 2 attacking, 8 stop attacking may appear, 4 is stripped.
**Double**: authored for walls, meaning "drawn twice", limited by position relative to the player unless always-double. The server has already resolved that. Offset of the second copy: [OBS].

**Names** are sent for players and all living-layer creatures. Colours:

| Player | Colour | Other, by relative level | Colour |
|---|---|---|---|
| normal | ffffff | far below, up to equal | 999999, 00ff00, 0080ff, ffff33 |
| same party | 00ff00 | above | ff9900, ff3030, cc66ff |
| hostile (PvP) | ff3030 | | |

### Multi-part objects

- Single-tile objects never have the 0x01 flag.
- **Only one part per MAP update carries the face or animation**: the first visible part in record order (lowest depth, then highest y, then highest x). It is the whole object's single image.
- Every other part has id 0 and no animation. Draw nothing for those.
- Name, z, align, alpha, zoom, rotation, target and glow come from the head and repeat on each part. Double and emitter are per part.
- The server has no offset table. This one is computed from the archetypes. Parts count row by row, x fastest: part = y × width + x.

| Shape | Width × depth (x × y) | Parts: tile offset from the head (part 0) |
|---|---|---|
| 1 | 1 × 2 | 0 (0,0), 1 (0,1) |
| 2 | 2 × 1 | 0 (0,0), 1 (1,0) |
| 3 | 2 × 2 | 0 (0,0), 1 (1,0), 2 (0,1), 3 (1,1) |
| 4 | 2 × 3 | 0..5 |
| 5 | 3 × 2 | 0..5 |
| 6 | 3 × 3 | 0..8 |
| 15 | 4 × 4 | 0..15 |
| 7-14 | unused | |

- Oddity: two pillar ruins use shapes 4 and 5 with only part of the numbers (`pillar_ruin1a_a`: 1, 3, 5; `pillar_ruin1a_a1`: 3, 4, 5).
- Image widths fit about (w + h) × 24 px. Examples: 2×2 ≈ 96 wide, 1×2 and 2×1 = 72, 3×3 up to 148, 4×4 = 180 × 218. Anchor against the tiles: [OBS].

## 5. Heights and screen geometry

Sources: `include/object.h`, `server/move.c`, `server/object.c`, `doc/SPATIAL_3D.md`, content maps.

| Question | Answer |
|---|---|
| Unit | pixels, positive = higher on screen |
| What is sent | each object's **own** z. The server never adds the floor's z |
| Relative or absolute? | **Add the floor's z of the same cell and sub-layer to the object's z.** [inf, high]: on raised floors, 12,094 of 12,558 authored walls and 5,047 of 5,053 floor masks have z 0. A sub-layer without a floor counts from 0, whatever floors the others have: the maps have about 550 such things over a raised floor |
| Floor z | height of the tile itself; neighbouring floors with different z make slopes. Stretching rule: [OBS] |
| Max step | 12 z |
| Linked levels | a story and a tile count as the same length in the server's 3D geometry (sight, light). No pixel distance is stated |
| Only number seen | falling: one "floor" of damage per 50 z, rounded |
| Upper levels | rest on depth 0's support height. Example: Asteria ground floors have z 50, the palace level above has z 0 |
| Pixel distance per level | [OBS]. 50 is a first guess only |

Tile and orientation evidence from content images **[inf, high]**:

- 410 of about 440 floor archetype faces are 48 × 23 px, so the ground is a 48 px wide diamond (24 px half-width, about 12 px half-height).
- Frame names give screen directions: +x runs down-right, +y runs down-left.
- Taller floor images (48 × 24..37) and walls (48 × 38, 47, 60, 62, 94; 30 × 38) share the tile width. Probable anchor is bottom-aligned to the diamond: [OBS].

| Game direction | 1 N | 2 NE | 3 E | 4 SE | 5 S | 6 SW | 7 W | 8 NW |
|---|---|---|---|---|---|---|---|---|
| dx, dy | 0,-1 | 1,-1 | 1,0 | 1,1 | 0,1 | -1,1 | -1,0 | -1,-1 |
| Faces on screen | NE | E | SE | S | SW | W | NW | N |

## 6. Animations

Sources: `server/anim.c`, `socket/request.c`, content `animations`.

- Asset `data/anims.zz` (zlib). Text blocks, one item per line: `anim NAME`; optional `facings N`; one decimal **face id** per frame; `mina`.
- **Animation id = position of the block, from 1.** 775 now, sorted by name, so ids change between content releases. Id 0 is a server placeholder (one frame, face 0); do not draw it.
- Frames per facing = total frames / facings. All current totals divide exactly.

| Facings | Count | Block chosen |
|---|---|---|
| 1 (or no line) | 151 | always block 0 |
| 9 | 375 | block = direction 0..8 (0 = no direction) |
| 25 | 249 | 0 none; 1..8 idle; 9..16 moving; 17..24 attacking, each by direction 1..8 |

- Direction = wire facing byte - 1. The 25 layout comes from frame names (i, m, f). **[inf, high]**
- Speed = server ticks per frame, minimum 1. Speed 3 = 375 ms per frame. Wrap at frames per facing.
- With "moving" set, the extra byte is the server's current frame; start from it.
- Precedence when moving and attacking are both set, and what direction 0 shows for 25 facings (block 0 is transparent for creatures): [OBS].
- S2C ANIM and S2C IMAGE are never sent.
- Face 0 is the content's `bug` image and cannot be requested. In a map entry it means "nothing to draw" (extra parts of multi-part objects).

## 7. Assets

Sources: `socket/assets.c`, `server/image.c`, `server/resources.c`, `libatrinik/socket_asset.c`, `socket.c`.

**When allowed**: after VERSION, access policy (and access code if required) and SETUP are done. Login is not needed. Earlier requests reset the stream.

**Stream preface, 8 bytes**: `ATRN`, u8 kind (1 game, 2 asset, 3 face batch), u8 0, u16 1. Must arrive within 5 s. Send the request, then **finish your side**: the server answers only at end of stream, then closes.

| | Kind 2: one asset | Kind 3: face batch |
|---|---|---|
| Request | cstr path (<256 bytes), u32 cached size, 32 bytes cached SHA-256, u8 flags | u8 count 1..8, count × u16 face ids (distinct, nonzero) |
| No cache | size 0, digest all zero | not available |
| Flags | bit 0 = metadata only (size and digest must be zero) | |
| Response | u8 status, u32 size, 32 bytes SHA-256, body only for status 0 | per face, in order: u16 face, u8 status (0 or 1), u32 size, 32 bytes SHA-256, body |

| Status | Meaning |
|---|---|
| 0 | OK, body follows |
| 1 | not found; size and digest zero |
| 2 | not modified |
| 3 | metadata |
| 4 | metadata: not found |

**Paths**

| Path | Content |
|---|---|
| `data/listing.txt` | plain text, one line per file: `name:crc:size` |
| `data/NAME.zz` | zlib; NAME = `bmaps`, `anims`, `settings`, `effects`, `hfiles`, `updates` |
| `faces/ID.png` | raw PNG; decimal id 1..65535, no leading zero |
| `client-maps/NAME.png`, `.def` | region map image and definition |
| `resources/NAME` | content resources |

Size and SHA-256 in the response describe the bytes sent (the `.zz` file, not the unpacked text).

**`bmaps`** (unpacked): one line per face: `HEXSIZE HEXCRC NAME`. **Line number from 0 = face id.** 9904 faces, alphabetical, so ids change between content releases: cache by size and CRC or digest, never by id alone.

**CRC, in `listing.txt` and `bmaps`**: standard CRC-32 polynomial (zlib), but **started with 1, not 0**: `zlib.crc32(data, 1)`. Lowercase hex, no padding. Computed over the raw PNG, or over the unpacked file for the listing. Listing size is hex too, unpacked. Checked: the `bmaps` entry and the first PNG match with start 1 and do not match with start 0.

**Limits**

| Limit | Value |
|---|---|
| Asset size | 128 MiB |
| Face size | 50000 bytes (largest now 23214) |
| Active asset streams | 3 per connection |
| Requests | 256/s per connection; each face in a batch counts; exceeding it **ends the connection** |
| Pacing | 8 MiB/s |
| Malformed or early request | stream reset, code 5 |

SETUP subtype 4 returns the asset capability bits: 1 single asset, 2 face batch (3 on QUIC), 4 map pieces.

Map pieces (MAP_AREA, MAP_PIECE) are whole maps as their authors drew them. Classic's
`server/doc/MAP_GEOMETRY.md` is their contract. `web/src/classic/world/piece.ts` reads them,
`area.ts` asks for them and `store.ts` keeps them in the browser.

**Older commands**

| Command | Status |
|---|---|
| ASK_FACE (u16) | accepted and ignored |
| REQUEST_UPDATE (cstr name) | login state only; answer FILE_UPDATE: cstr name, u32 unpacked size, zlib data |
| ASK_RESOURCE (cstr name) | while playing; answer RESOURCE: cstr name, 64-byte SHA-512. Fetch the content from `resources/NAME` |

## 8. Movement and interaction

Sources: `socket/request.c`, `socket/server.c`, `socket/item.c`, `server/move.c`, `types/door.c`, `types/exit.c`, `types/player.c`.

| C2S | Payload | Meaning |
|---|---|---|
| MOVE | u8 direction 0..8, u8 run 0/1, u32 epoch | run 1 repeats the step until stopped. Direction 0 + run 0 = stop, clear path. Direction 0 + run 1 is ignored |
| CLEAR | empty | drop all buffered commands, path and running |
| CLEAR | u8 command (21 MOVE or 15 FIRE), u32 epoch | drop only the buffered ones of that epoch; MOVE also clears path and running |
| MOVE_PATH | u8 x, u8 y | view cell (same grid as MAP), x < w, y < h |
| FIRE | u8 direction, u32 object id (0 = readied), u32 epoch | |
| TARGET | u8 1, u8 x, u8 y, i8 depth, u32 id | id is the nonzero target id from the map entry |
| TARGET | u8 2 | clear target |
| COMBAT | u8 combat 0/1, u8 force 0/1 | answered with TARGET |
| ITEM_APPLY | u32 id | item in the inventory or on the ground below |
| ITEM_APPLY | u32 0, u8 2 or 3 | next / previous page of the ground list |
| PLAYER_CMD | cstr | text command, for example `/apply` |

**Epoch**: any nonzero number naming a stream of held-key moves, so releasing the key can cancel what is still buffered. 0 = not cancellable by epoch. A new nonzero epoch replaces the previous one.

**Rate**: commands queue in order and run while the player has speed left, at most 15 per tick; a step costs one speed unit. Extra moves wait, they are not refused. A backlog over 1 MiB ends the connection. CLEAR and KEEPALIVE act at once. Do not send faster than the player walks: use run, or a small lead with an epoch.

**MOVE_PATH**: own level only (no depth field), may cross horizontally tiled maps. It replaces the old path even when no route exists. The centre cell only clears the path. No route = no message. To send the player to another level, use the stairs.

**TARGET reply (S2C)**: u8 type (0 self, 1 enemy, 2 neutral, 3 friend), cstr colour, cstr name, u8 level, u32 id (0 for self), i8 depth, u8 combat, u8 force. One selection per tick; extras get no reply. A refused selection answers with "self".

**Doors**: walking into a closed door opens it without moving; walk again to pass (MOVE_PATH retries by itself). A locked door gives a message. Doors close by themselves. Applying a door does nothing.

**Exits**

- Step-on exits work by walking onto them; for others stand on the tile and send `/apply`, or ITEM_APPLY with the id from the ground list. There is no "use object at tile x,y" command.
- Whether an exit is step-on is **not on the wire** (only the exit flag is). Default step-on types: `exit`, `exit_green`, `invis_exit`, `stairs_down`, `stairs_*_up2`, `shop_mat`, `perm_magic_portal`. Others (ladders, `stairs_*_up`, `stairs_*_down`, portals, holes, wells) need apply. In the maps: 297 visible exits step-on, 583 apply.
- Safe client behaviour: walk there, and if the map did not change, send `/apply`.

**Ground list = ITEM packet**, resent when the player moves:

| Field | Type |
|---|---|
| delete flag | u8 (1 here) |
| inventory to delete (only if flag 1) | u32 0 = ground |
| target inventory | u32 0 = ground |
| end flag | u8 1 |
| items until the packet ends | below |

| Ground item field | Type |
|---|---|
| id | u32; if 0 it is a page row and a u8 action (2 next, 3 previous) follows |
| flags | u32: 1 applied, 2 unpaid, 4 magical, 8 cursed, 16 damned, 32 open container, 64 locked, 128 trapped, 256 two-handed, 512 lore book already read |
| weight | u32 |
| face | u16 |
| direction | u8 |
| name | cstr |
| animation, speed | u16, u8 |
| count | u32 |
| glow colour, speed | cstr, u8 |

15 items per page. Inventory items add, after direction: u8 type, u8 subtype, u8 quality (255 = unidentified, then the next three are absent), u8 condition, u8 level, u32 skill id. After count, spells add u16 cost, u32 path, u32 flags, cstr text; skills add u8 level, i64 experience, cstr text.

ITEM_UPDATE: u16 field bits, u32 id, then the flagged fields in this order: 1 location, 2 flags, 4 weight, 8 face, 256 direction, 512 type group, 16 name, 32 animation, 64 speed, 128 count, 1024 extra, 2048 glow. ITEM_DELETE: u32 id.

## 9. PLAYER, MAPSTATS, STATS

Sources: `socket/request.c`, `libatrinik/socket.h`.

**Own object**

- PLAYER: u32 own object id, u32 weight, u32 face, cstr name.
- In MAP, the own object is the living-layer entry at depth 0, centre cell, on the player's sub-layer from the header. It is always the one shown there.
- It carries **no target field**; every other living-layer object does. So its id never appears in MAP, and STATS is not needed to find it.

**MAPSTATS**, repeated until the packet ends: u8 kind, then

| 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|
| name cstr | music cstr | weather cstr | big text: colour cstr, text cstr | time: u64 absolute game seconds, u32 real milliseconds per game minute |

**STATS**, repeated until the packet ends: u8 id, value; changed values only.

| Id | Value | Type |
|---|---|---|
| 1, 2 | HP, max HP | i32 |
| 3, 4 | mana, max mana | i16 |
| 5..9 | Str, Dex, Con, Int, Pow | u8 |
| 11 | experience | u64 |
| 12 | level | u8 |
| 13, 14, 15 | WC, AC, damage | u16 |
| 17, 19 | speed, weapon speed | f64 |
| 18 | food | u16 |
| 25 | flags: 1 fire on, 2 run on, 4 blind, 8 x-ray, 16 infravision | u16 |
| 26 | weight limit | u32 |
| 28, 29 | HP, mana regeneration | u16 |
| 31 | target HP percent | u8 |
| 35 | gender | u8 |
| 36 | action time | f32 |
| 37, 38, 39 | ranged damage, WC, speed | u16, u16, f32 |
| 40, 41, 42 | spell paths attuned, repelled, denied | u32 |
| 100..116 | equipment slots: item id | u32 |
| 130..149 | protections | i8 |

## 10. Local test aids

Sources: `server/server.cfg`, `server/permissions.cfg`, `tools/dev/run-local`, `server/commands.c`, content `maps/python/commands`, `types/player.c`.

**Operator rights**

- `tools/dev/run-local` uses the repository's `server.cfg`, which has `default_permission_groups = [OP]`, and `[OP]` allows every command. **So every character on such a server is already an operator**; nothing to do.
- On a server with that set to `None`: an operator can run `/cmd_permission NAME add [OP]` (NAME online, quotes if it has spaces). With the server stopped, add the line `cmd_permission [OP]` to the character's file, `players/…/NAME/player.dat` under the data directory (`…` = nested folders made from the first letters of the lowercase name).
- The CONTROL network command is always refused.

**Commands** (send as PLAYER_CMD)

| Command | Effect |
|---|---|
| `/tpto PATH [X] [Y]` | teleport; path from the maps root with a leading `/`, or relative to the current map. Example: `/tpto /shattered_islands/world_1_67 12 11` |
| `/tp PLAYER`, `/tphere PLAYER` | go to / bring a player |
| `/settime HOUR` | 0..23; moves the clock forward to that hour and resends the time |
| `/celestial phase X`, `age N`, `clear`, `status` | moon override |
| `/whereami`, `/time` | show position / time |
| `/tcl`, `/tgm`, `/tli`, `/tls`, `/tsi` | no collision, god mode, lighting off, line of sight off, see invisible |
| `/create [N] ARCHETYPE` | make an object or creature here |
| `/resetmap [PATH]` | reload a map |

There is no `/goto`. `/stime` prints the real-world clock only.

**Places** (all below `/shattered_islands/`, all 24 × 24 unless noted; coordinates checked for floor and no static blocker, not in a running server)

| Purpose | Map and tile |
|---|---|
| Town | Brynknot: `world_1_67` 12 11, `world_1_68` 12 12, `world_2_68` 12 12 |
| Building with stairs | Brynknot Tavern: `world_1_67`; step on the stairs at 16 16, or apply at 16 17. Upper floor `world_1_67_1` 12 13, with doors along y 16; roof level `world_1_67_2` |
| Building going down | Fort Sether: `world_4_53` 12 12 (15 doors, creatures, items); stairs down at 10 3 (step) or 10 4 (apply); below `world_4_53_-1` 11 12 |
| Cave: doors, items, creatures | Hemlock Cave: `eld_woods_island/hemlock_cave/hemlock_cave_0202` 12 12 (doors at 12 13 and 13 13) |
| Plain cave | Dark Cave: `strakewood_island/dark_cave/dark_cave_0102` 12 12 |
| Hills | Giant Mountains: `world_1_56` 12 12 (floor z 0..90), `world_4_56` 12 12 (30..90), `world_7_57` 12 12 (0..86) |
| Slopes underground, height flag set | Forgotten Tunnels: `world_3_81_-1` 12 11 (0..146) |
| Raised town, palace levels above and below | Asteria: `world_5_44` 12 12 (all floors z 50), `world_5_44_1` 19 12 (z 0), `world_5_44_-1` 19 12 (z 50) |
| Type 1 update | start map `deserted_tutorial_island/ship_lower_deck` 1 2 (5 × 14) |

- Type 2 updates: walk over any edge of a `world_X_Y` map.
- Most creatures come from spawn points, so they appear shortly after the map loads.

## 11. Not determined by the server

What this client does, from looking at the art and at a running server. Nothing here comes from another client's code.

| Question | Here |
|---|---|
| Image anchor | the lower edge is at the front corner of the tile or of the whole footprint. A picture no wider than the box around its tiles, (w + h) × 24 px or 48 for one tile, begins at the left edge of that box; a wider one is on its middle. Each frame of an animation goes by its own width, and scaled or turned pictures by the size they show with. Measured on the art: frames of different width fit together at the left edge, and most narrow pictures are cut off at the right but not at the left. Align comes on top and is not scaled |
| Sloped floors | Tilewright stretches them to the highest of the tiles around each corner; neighbours more than 8 pixels apart are a step |
| Floors of several sub-layers on one tile | each sub-layer is ground of its own, so there is water under a bridge and people can be on both |
| Where things stand | on the floor of their own sub-layer, at 0 without one, plus their own z. Marks and people of the new server are on the highest floor of the tile, damage numbers on the floor of the sub-layer that the server names |
| Storeys | stand on the open ground below them, tile by tile, wherever the player is. So they keep their distances when the player goes upstairs, unlike with a base at the player's depth 0. Cellars and caves lift nothing. Which level is the ground follows from the map path: `world_6_44_1` is one level above it. Where the ground does not show, the map piece has its height, and without one it stays as high as it was last seen. Rooms nobody has looked into have none in either; there it is as high as at the nearest known place that the same building reaches, or 0 |
| Mirrored pictures | at their size, but not turned over, which Tilewright cannot do yet |
| Pixel distance between levels | 50: a full wall stands 50 pixels above its floor, and a floor that is missing counts 50 height units |
| Map height flag | not used; heights always count |
| Second copy of "double" | 24 pixels higher: a 38-pixel half wall then ends where the 62-pixel walls with windows do |
| 25 facings | blocks of 8 for standing, moving (+8) and attacking (+16); direction 0 shows direction 4, towards the viewer |
| "Second pass" | creatures and players show as an outline where something hides them: the own character green, whoever is not a friend red (which is not the same as an enemy, see regions.md), all others white (`web/src/world/hidden.ts`). The client goes by layer, which is what the server sets this flag for. Lamps, plants and other small things do not count (`web/src/world/covers.ts`); a thing that a new content release adds must be sorted there, or the build stops |
| Things behind walls | what lies in sight on the player's level, and is more than half covered by a wall, tree, door or the like, shows through it with a golden outline, and can be clicked there. The server does not tell loot from furniture, so the client does: what the map piece ([map geometry](https://github.com/atrinik/classic/blob/main/server/doc/MAP_GEOMETRY.md)) lists at that place belongs there and is left alone. Pieces hold nothing that can be taken or opened, so the rest is loot, a corpse, a chest or a lever. Where there is no piece, everything shows through, without the outline. It looks four times a second, at a few things in each frame |
| Draw order | Tilewright's |
| Stone walls | Tilewright's wall shapes instead of the pictures, chosen by face name: `wall_stone<kind>.d.1<n>1`, where n is 1 for the south edge of the tile, 3 east, 4 both and 8 a post, and `_w`, `_w1` and `_w2` for windows. Only for a wall that has no name, animation, flag or other property. 50 pixels high, or 24 without "double" |
| Roofs | shapes instead of the pictures, chosen by face name: `roof_<kind>.1<n>1` for brick (red, brown and grey), thatch, wood and sandstone. n is 1 for a slope to the south, 7 east, 8 a hip, 4 a valley, 6 and 2 a hip that ends above another edge, 3 and 5 the strips over the walls to the west and north, and for thatch and sandstone 4 the corner between those. Only for a roof that has no name, animation, flag or other property. The maps lay all of a roof at one height, so only its outermost row slopes; the rest is level, with art laid on it as if the slope went on. Chimneys and level pieces (0) stay pictures |
| Cave rock | shapes instead of the pictures, chosen by face name: `wall_cave1.1<n>1` and `wall_cave1b.1<n>1`. The name says which corners of the tile are high; rock falls towards where one can walk. Neighbours whose feet are no more than 8 pixels apart meet at their high corners, and rock that ends high towards the viewer has a side there. Only for rock on the wall layer that has no name, animation, flag, shift or other property. `wall_cave2` stays pictures |
| Doors in stone walls | the server's picture, with the wall going on over it |
| Levels below the player | through openings only. The server sends the tiles right below an opening, and leaves out those under the walls around it. The client adds these at the two far edges, from the map piece, if they were in sight before, with ground and walls as they were last seen; else a hall seen from upstairs had no walls and ended in black |
| Levels above the player | not drawn with a roof or the ground over the player, wherever they are and whether remembered or still sent (from caves the server goes on sending roofs of the town above). CELESTIAL_STRUCTURE tells what is right above the player's cell, and only that: in a cave or hall two levels high it says open. There the client goes by a floor it knows higher up over the player, or by a level missing between two others, because the server cut away the ground over the player and nothing of that level was left. A hole of one cell does not count as open |
| Coming and going | creatures, players and items fade in and out within 250 ms; what fades out is only a picture that cannot be clicked. Ground, walls, spells, the own figure and everything on a new map come at once, unless their pictures are still loading |

**Limit:** under a floor two or more levels up, parts of that floor's level that do not connect to it are still sent, and then the level is not missing. What is above can still show there, unless the floor over the player is known. An estimate from the maps: about 1 in 100 such places underground, but most of those above ground, such as under the platform of the Wizards' Tower (`world_17_2`).

**Limits:** only the front one of several things that show through is seen, so a thing behind a creature stays hidden. Tilewright counts every outline as drawn, so of a crowd that is too much for it at the largest zoom, only the own character, enemies and those nearest have one.

**Sight:** what the client remembers of ground and walls looks the same as what is in sight, so the look of a place does not change with every step. Lamps on remembered walls go on shining, even if they were put out or taken away meanwhile. A round fog around the player, dim and grey, covers what is far away: it begins 4 tiles before the nearest edge of the view, is full there, and glides along with the player. Only what was never seen is dark. While a roof is over the player, the storeys above cast the shadows they had when the player was last under the open sky, because the server takes them out of the view.

**Open:** the infravision look and the unit of the glow speed (ticks are assumed) are not settled. Neither is whether a tile that comes back into view with fog byte 1 lists its floor; the client adds what it lists to what it remembers.

## 12. Light emitters

Sources: `libatrinik/light_profile.c` (shared with the server's own light), `server/light.c`, `socket/request.c`, `server/object.c`, `server/living.c`, content `archetypes`. Values were computed from the server's tables, not observed live.

**Raw light added by one emitter alone, nothing in the way.** Raw 1280 = daylight. Straight along an axis:

| Radius r | Same level: 0 | 1 | 2 | 3 | 4 | One level up/down: 0 | 1 | 2 | 3 | Two levels: 0 | 1 | 2 | 3 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 40 | 20 | 0 | 0 | 0 | 20 | 12 | 0 | 0 | 0 | 0 | 0 | 0 |
| 2 | 80 | 36 | 9 | 0 | 0 | 36 | 22 | 5 | 0 | 9 | 5 | 0 | 0 |
| 3 | 160 | 71 | 18 | 0 | 0 | 71 | 45 | 10 | 0 | 18 | 10 | 1 | 0 |
| 4 | 160 | 90 | 40 | 10 | 0 | 90 | 67 | 31 | 7 | 40 | 31 | 14 | 2 |
| 5, 6, 7, 8, 9 | 320 | 180 | 80 | 20 | 0 | 180 | 134 | 62 | 14 | 80 | 62 | 27 | 3 |
| 10, 11, 12 | 640 | 360 | 160 | 40 | 0 | 360 | 267 | 125 | 28 | 160 | 125 | 55 | 6 |
| 13 and more | 1280 | 720 | 320 | 80 | 0 | 720 | 535 | 249 | 56 | 320 | 249 | 110 | 12 |

| Fact | Value |
|---|---|
| Saturation | r = 13; larger values act as 13 |
| Distance | straight-line (Euclidean) in tiles, one level = one tile: d² = dx² + dy² + dz². A diagonal neighbour is at 1.41 |
| Diagonal, same level | (1,1) = the "one level, 1" column; (2,2) = the "two levels, 2" column |
| Reach (first zero) | 2 tiles for r = 1; 3 for r = 2, 3; 4 for r ≥ 4. Never more |
| Falloff | centre × (1 - d/reach) for r = 1; centre × (1 - d/reach)² for all others; rounded to nearest |
| Negative radius | same table, subtracted |
| Several emitters on one tile | radii are **summed first**, then looked up once |
| Emitters on different tiles | raw values are added |
| Levels | the vertical values are for open air. An opaque floor between levels stops them; walls stop horizontal light |

**Colour**

| Question | Answer |
|---|---|
| Colour space | authored sRGB is converted to linear with the standard sRGB curve |
| Normalised by | **its peak**: the strongest linear channel becomes 1.0. Not by luminance |
| Applied | per channel: raw value × normalised channel. The strongest channel gets the full raw value; brightness comes only from the radius |
| Overlap | coloured contributions add per channel |
| No authored colour | sent as `ffffff` (white) for a positive radius |
| `000000`, positive radius | valid: adds to the scalar light, adds nothing to the colour channels |
| Negative radius | always sent as `000000`; darkness has no colour |
| Flicker bit | set only from the `light_flicker` attribute. No archetype sets it now |
| Not sent as emitters | light carried by other players; anything on remembered cells |

**Most common pairs in the archetypes**: 134 of 3892 archetypes have a nonzero radius, in 51 different pairs. Places 5 to 15 are tied, so all are listed. These are archetype counts, not how often each appears on maps.

| Count | Radius | Colour | Normalised linear r, g, b | Examples |
|---|---|---|---|---|
| 20 | 3 | ff6030 | 1.000, 0.117, 0.030 | lava floors |
| 6 | 5 | ff6030 | 1.000, 0.117, 0.030 | lit brazier, fire statues |
| 6 | 1 | ff6030 | 1.000, 0.117, 0.030 | firebolt, fire breath |
| 5 | 4 | none (ffffff) | 1.000, 1.000, 1.000 | white force fields |
| 4 | 1 | 60d0ff | 0.117, 0.631, 1.000 | azure portal, magic pool |
| 4 | 2 | ff6030 | 1.000, 0.117, 0.030 | campfire, fireplaces |
| 4 | 3 | ffd080 | 1.000, 0.631, 0.216 | candlelights |
| 4 | 5 | ffd080 | 1.000, 0.631, 0.216 | wall lamp, lanterns |
| 4 | 4 | 4060ff | 0.051, 0.117, 1.000 | blue force fields |
| 4 | 4 | 40ff60 | 0.051, 1.000, 0.117 | green force fields |
| 4 | 4 | ff8020 | 1.000, 0.216, 0.014 | orange force fields |
| 4 | 4 | ff60c0 | 1.000, 0.117, 0.527 | pink force fields |
| 4 | 4 | a060ff | 0.352, 0.117, 1.000 | purple force fields |
| 4 | 4 | ff3030 | 1.000, 0.030, 0.030 | red force fields |
| 4 | 4 | ffe060 | 1.000, 0.745, 0.117 | yellow force fields |
