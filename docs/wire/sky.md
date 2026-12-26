# Atrinik Classic wire facts: time, sun, moon and night (protocol 1085)

Facts-only note for a clean-room client. Nothing under `client/` was read. Read at server commit `07283a9fc`, content `b9657299a`. `origin/main` (`3e00e3d0c`) is one commit newer and changes only the sound lock, so nothing here differs.

Conventions, confidence marks and field layouts are those of [world.md](world.md). The published contracts are Classic's `server/doc/CLIENT_CELESTIAL.md` (payloads, structure, solver, hour blending) and `SERVER_CLOCKS.md` (calendar); this note adds numbers and does not repeat them. Light is given in **raw** units: raw 1280 = daylight = word 2048 (word = raw × 1.6).

**In short:** the whole playable world uses one sky profile. Sunrise is always 06:00 and sunset 18:00. Seasons change only how high the sun gets. A night without a moon is raw 2, a full moon raw 22, noon raw 976 to 1280.

## 1. Time

Sources: `socket/request.c`, `server/time.c`, `server/main.c`, `server/weather.c`, `server/init.c`, `commands/permission/settime.c`, `include/tod.h`, `include/config.h`.

| Game unit | Length | Real time at the default speed |
|---|---|---|
| minute | 25 ticks | 3.125 s |
| hour | 60 min, 1500 ticks | 187.5 s |
| day | 24 h | **75 min** |
| month | 28 days (4 weeks), 672 h | 35 h |
| year | 12 months, 336 days, 8064 h | 17.5 days |

**MAPSTATS kind 5**

| Question | Answer |
|---|---|
| Value | absolute hour × 3600 + the part of the hour already gone, in game seconds. The clock moves 2.4 game seconds per tick; the value is rounded down |
| Rate | 3125 ms per game minute. The shipped `server.cfg` does not change it; only the start option `--speed` (microseconds per tick, default 125000) does |
| Sent when | after every MAP type 1 or 2 (after the MAP); to everyone every 250 ticks (31.25 s = 10 game minutes); to everyone after `/settime` |
| On a new hour | that tick sends MAPSTATS first, then CELESTIAL, CELESTIAL_STRUCTURE and MAP |
| Relation to CELESTIAL | CELESTIAL's start = value rounded down to 3600. Hour of day = (value / 3600) mod 24, minute = (value / 60) mod 60, the same as `/time` |
| Pause | there is no pause command. Time counts ticks, not wall time, so a stalled server falls behind |
| Speed change while running | no command for it; the rate cannot change during a connection [inf] |

- **Jumps.** `/settime` moves forward only, by 0 to 23 whole hours; the minute stays. The date and the moon's age move along.
- A running server never moves time back. A client that runs its own clock ahead of a slow server must accept a slightly smaller value.
- After a restart the time can be lower: only whole hours are saved, on shutdown and every 20 game hours. The minute restarts at 0.
- After a jump, MAPSTATS can arrive before the new CELESTIAL pair (normally the same or the next tick). Until then the hour blend is clamped to the old hour's end.
- With the start option `--speed_multiplier` above 1 the announced rate is too fast by that factor, and each MAPSTATS pulls the clock back. The default is 1. [inf]
- A new world starts at 0: midnight, first day of the first month, new moon.
- `/time` always shows the calendar hour. The solar hour in CELESTIAL is the same in the `world` profile. A region may map it differently; only test maps do (section 5). **Use the phases for light and MAPSTATS for the clock display.**

## 2. The sun over the day

Sources: `libatrinik/celestial_model.c`, `celestial_solver.c`, `doc/CLIENT_CELESTIAL.md`.

- Height = base height of the hour × season factor. The value is the **sine** of the angle above the horizon, scaled by 32768.
- The base height is a sine wave: lowest at 0, zero at 6 and 18, highest at 12.
- The factor depends on the month only (season div 672), so it steps at the start of a month:

| Month (from 0) | 0, 11 | 1, 10 | 2, 9 | 3, 8 | 4, 7 | 5, 6 |
|---|---|---|---|---|---|---|
| Season phase starts | 0, 7392 | 672, 6720 | 1344, 6048 | 2016, 5376 | 2688, 4704 | 3360, 4032 |
| Factor | 0.75 | 0.78125 | 0.84375 | 0.9140625 | 0.96875 | 1 |
| Noon height | 48.6° | 51.4° | 57.5° | 66.1° | 75.6° | 90° |
| Noon raw light | 976 | 1014 | 1090 | 1176 | 1242 | 1280 |

- **The direction is where the sun stands**, not where the shadow falls. Shadows fall the opposite way.

| Code | 1 N | 2 NE | 3 E | 4 SE | 5 S | 6 SW | 7 W | 8 NW |
|---|---|---|---|---|---|---|---|---|
| Tile step towards the sun or moon | 0,-1 | 1,-1 | 1,0 | 1,1 | 0,1 | -1,1 | -1,0 | -1,-1 |

- One level counts as one tile. A wall one level high throws a shadow of about 1 / tan(height) tiles: 0.9 at winter noon, none at midsummer noon, about 5 at winter 07:00. The server follows a ray for at most 32 tiles sideways.
- The height and direction of every hour are in the table of section 3. The direction jumps by 45° at some hour changes. Nothing on the server turns it smoothly: within an hour the two finished light fields are blended.

## 3. Colour and brightness over the day

Sources: `libatrinik/celestial_model.c`, content `maps/regions.reg`.

Let s = max(0, sine of the sun's height), 0 to 1.

| Part | Raw light |
|---|---|
| Sun, direct | 960 × s |
| Sky, diffuse | s > 0: 64 + 256 × s. Exactly at the horizon (6, 18): 64. Twilight (5, 19): 16. Otherwise 0 |
| Brightness | (night × (1 - s) + day × s) / 256, applied to sun + sky |
| Sun and sky colour | night colour × (1 - s) + day colour × s, per linear channel; not normalised again |
| Moon, starlight | section 4; added after, each in its own colour, **not** scaled by brightness |

- Every product is rounded to the nearest integer, half up. Scalar light = the sum; each channel = the sum of part × channel / 65535.
- Night colour and brightness apply wherever s = 0, but with s = 0 there is no direct sun and little or no sky light. Night light comes from the moon and stars.

**Open air, `world` profile, at the start of each hour.** Three values = month 0 / 3 / 5 (lowest, middle, highest sun). New = no moon; full = moon age held at 336. Two directions belong to the first and second hour.

| Hour | Sun stands | Sine × 32768 (factor 1) | Height in degrees | Raw light, new moon | Full moon, month 3 | r, g, b, new moon, month 3 |
|---|---|---|---|---|---|---|
| 0 | N | -32768 | -48.6 / -66.1 / -90 | 2 / 2 / 2 | **22** | 0, 1, 2 |
| 1, 23 | N | -31651 | -46.4 / -62.0 / -75 | 2 / 2 / 2 | 21 | 0, 1, 2 |
| 2, 22 | NE, NW | -28378 | -40.5 / -52.3 / -60 | 2 / 2 / 2 | 19 | 0, 1, 2 |
| 3, 21 | NE, NW | -23170 | -32.0 / -40.3 / -45 | 2 / 2 / 2 | 16 | 0, 1, 2 |
| 4, 20 | NE, NW | -16384 | -22.0 / -27.2 / -30 | 2 / 2 / 2 | 12 | 0, 1, 2 |
| 5, 19 | E, W | -8481 | -11.2 / -13.7 / -15 | 16 / 16 / 16 | 21 | 4, 7, 16 |
| 6, 18 | E, W | 0 | 0 / 0 / 0 | 64 / 64 / 64 | 64 | 14, 26, 64 |
| 7, 17 | E, W | 8481 | 11.2 / 13.7 / 15 | 300 / 352 / 378 | 352 | 143, 193, 352 |
| 8, 16 | SE, SW | 16384 | 22.0 / 27.2 / 30 | 520 / 620 / 672 | 620 | 358, 421, 620 |
| 9, 15 | SE, SW | 23170 | 32.0 / 40.3 / 45 | 709 / 849 / 924 | 849 | 615, 672, 849 |
| 10, 14 | S | 28378 | 40.5 / 52.3 / 60 | 854 / 1027 / 1117 | 1027 | 860, 901, 1027 |
| 11, 13 | S | 31651 | 46.4 / 62.0 / 75 | 944 / 1138 / 1238 | 1138 | 1034, 1059, 1138 |
| 12 | S | 32768 | 48.6 / 66.1 / 90 | 976 / 1176 / 1280 | 1176 | 1097, 1116, 1176 |

- Full moon at midnight in colour: 11, 14, 22. Between hours, values run in a straight line (06:30 in the middle season = 208).
- Blue is always the strongest channel, except at midsummer noon, which is pure white (1280, 1280, 1280).
- Night is very dark on a linear scale: raw 2 is 0.16 % of daylight, raw 22 is 1.7 %. A picture that is readable at night needs its own tone curve; the server does not prescribe one. A helper in the server that no server code calls maps raw to a 0..255 display level: 0→0, 20→45, 40→80, 80→120, 160→165, 320→215, 640→245, 1280→255, straight lines between.

## 4. Moon and starlight

Sources: `libatrinik/celestial_model.c`.

Let P = lunar period, a = age. In the `world` profile P = 672 hours (28 days, one month).

| Quantity | Rule |
|---|---|
| Lit fraction | a / (P/2) up to half the period, then back down. A straight line: 0 at a = 0, 1 at a = P/2 |
| Phase name | (a × 8) div P: 0 new, 1 waxing crescent, 2 first quarter, 3 waxing gibbous, 4 full, 5 waning gibbous, 6 last quarter, 7 waning crescent |
| Lag behind the sun | L = (a × 24) div P hours (0..23) |
| Moon's hour | (solar hour - L) mod 24, read in the hour table of section 3 (factor 1): same height and direction, **no season factor** |
| Up | moon's hour 7..17 (height above 0). Highest at solar hour 12 + L, in the south |
| Raw light, 0..20 | moon maximum × lit fraction × sine of the moon's height, rounded |
| Starlight | the profile's strength (0..2) as raw light, only when the sun is below twilight (hours 20..4); 0 otherwise. Comes from straight above |

A phase name begins at its moment: "full" covers ages 336 to 419, and the moon is fully lit only at 336, which is 00:00 on day 15 of the month.

| Phase start | Age | Lit | Up (hours) | Highest | Raw at its highest |
|---|---|---|---|---|---|
| New | 0 | 0 | 7..17 | 12 | 0 |
| First quarter | 168 | 0.5 | 13..23 | 18 | 10 |
| Waxing gibbous | 252 | 0.75 | 16..2 | 21 | 15 |
| Full | 336 | 1 | 19..5 | 0 | 20 |
| Waning gibbous | 420 | 0.75 | 22..8 | 3 | 15 |
| Last quarter | 504 | 0.5 | 1..11 | 6 | 10 |

Moonlight can be nonzero by day too and is simply added. It comes from one direction, so roofs and walls block it and throw shadows. Unlike sky light and starlight it does not spread to neighbouring cells.

## 5. Region profiles in the content

Sources: content `maps/regions.reg`, all map headers; `server/region.c`, `random_maps/floor.c`, `server/map.c`.

A region inherits every field from its parent. Of 59 regions, only `world` and two test regions set any field, so there are **3 different profiles, and all 56 other regions use `world`**.

| Field | `world` | `celestial_fixtures_scaled` | `celestial_fixtures_fixed` |
|---|---|---|---|
| Maps using it | 3632, all playable maps among them | 2 test maps | 5 test maps |
| Sun | calendar | half speed: 48 h per day | always hour 12 |
| Season | calendar | calendar | always 336 (month 0) |
| Moon | calendar, P 672 | double speed, P 672 | always age 336 (full) |
| Day colour | ffffff = 1, 1, 1 | ffe0c0 = 1, 0.745, 0.527 | d0e8ff = 0.631, 0.807, 1 |
| Night colour | 6080c0 = 0.222, 0.410, 1 | 304080 = 0.137, 0.238, 1 | 181830 = 0.309, 0.309, 1 |
| Brightness day / night | 256 / 256 (1.0 / 1.0) | 192 / 320 | 0 / 384 |
| Moon colour, maximum | c0d0ff = 0.527, 0.631, 1; 20 | same | same |
| Starlight colour, strength | 6080c0; 2 | same | same |

- Colours are written as sRGB in the content. On the wire they are linear with the strongest channel at 65535 (the numbers after the =).
- **There is no region with constant night, constant day or a coloured sky in the playable world.** The only fixed one is the test profile: open-air raw 366 (201, 250, 366), the full moon being below the horizon. The test maps are in `/celestial-fixtures/`; no playable map leads there.
- A normal view therefore has one slot. Test other slots with made-up payloads or `/tpto /celestial-fixtures/multi-storey-top`.

**Maps under ground and inside** also use the `world` slot: the structure keeps the sky out, not the profile. Their own light is the map header's `light`, an even white light that is part of the light words:

| Map light | none (0) | 20 | 40 | 80 | 160 | 320 | 1280 |
|---|---|---|---|---|---|---|---|
| Maps | 3212 | 81 | 198 | 134 | 4 | 4 | 6 |

No map open to the sky has such a light. 252 sealed maps have none, so only lamps light them.

**Slot 255 / old maps.** They get no sun, sky, moon or starlight from the client. For old maps (no schema) the server puts its own outdoor light, by the hour, into the light words: 40 at night, 80 to 320 at dawn and dusk, 1280 by day. All 3639 real maps have the schema; the 21 without are style templates that nobody enters. Generated random maps get the schema, a sealed sky, and a light chosen from 0, 20, 40, 80, 160, 320, 640, 1280.

## 6. Darkness and what the server hides

Sources: `socket/request.c`, `server/perception.c`, `server/map.c`, `server/los.c`, `doc/CLIENT_LIGHTING.md`.

- Rule per object's cell: total raw = map light + floor light + local lights (minus negative ones) + sun, sky, moon, stars. **At 0 or below, the server does not send it.** At 1 or more it is sent.
- This hides living things, items, effects and everything else except floor, floor mask, wall and roof surfaces; darkness never holds those back. The player always sees their own character.
- The cell is not marked: it looks like an empty cell with floor. There is no fog byte or clear for darkness.
- **Open air is never dark enough.** The lowest value is 2 (starlight), so on open ground creatures and items are sent all night, at any distance in the window. Darkness does not shorten sight: only walls and the window size limit it.
- Real darkness exists under roofs and in sealed maps without light. Starlight and sky light spread 4 cells in from an opening (starlight still 1 or 2 there); beyond that a room without a lamp is 0 at night.
- A light with a negative radius can hide things outdoors at night: radius -1 takes 40 from its own cell and 20 from the next.

| Exception | Effect |
|---|---|
| X-ray vision (STATS flag 8; light byte 0x80) | total is at least 100: nothing is hidden by darkness |
| `/tli` (light byte 0x20) | total + 1280 |
| Infravision (STATS flag 16) | does **not** lift the rule; it only marks warm creatures that are sent anyway |

**So that the picture is not misleadingly bright** [inf, from the rules above]

- Draw a cell with a total of 0 or less as black. If it is drawn readable, it seems empty although something may stand there.
- Do not lift the darkest values to one common minimum: 0 (things hidden) and 2 (everything shown) should look different.
- Cells outside the closure are solved as open air, so covered places near the edge of the known area come out too bright rather than too dark.
- The coarse local light byte counts in steps of raw 160, so 0 does not prove darkness. The exact gate is the server's; do not hide things yourself that the server sent.
- Remembered cells keep getting light, but no creatures or items. Show them as remembered, whatever their light.

## 7. Weather

Sources: `socket/request.c`, `server/weather.c`, content map headers and `map_info` objects.

**Weather does not change light.** It is a name only, for the client's own effect. It is not random and does not change with time: it comes from the map, or from a named area on the map (sent as MAPSTATS kind 3 when the player enters or leaves it). `none` = no weather.

| Name | Where |
|---|---|
| `snow_light` | 40 maps (39 of them `world_X_Y` with X 11..19, Y 1..7, and `world_5_57`); one area on `world_4_57` |
| `fog` | 1 map: `/planes/bone_cairn/bone_cairn_0_0` |
| `rain_light_left`, `rain_light_straight`, `rain_light_right`, `rain_heavy_left`, `rain_heavy_straight`, `rain_heavy_right`, `snow`, `snow_heavy_left`, `snow_heavy_right`, `thunderstorm_light`, `thunderstorm_heavy`, `rednight`, `fog`, `snow_light` | areas on one test map, `/planes/creation/creation_0807` |

What each should look like is not determined by the server. `rednight` does not change the light sent either.

## 8. Commands for testing

Sources: `commands/permission/settime.c`, `commands/permission/celestial.c`, `server/celestial_override.c`, `doc/CELESTIAL_DIAGNOSTICS.md`.

| Command | Effect |
|---|---|
| `/settime HOUR` | 0..23. Forward to that hour, the minute stays, for all players. No reply; bad input is ignored silently. The current hour changes nothing |
| `/celestial phase NAME` | `new`, `waxing-crescent`, `first-quarter`, `waxing-gibbous`, `full`, `waning-gibbous`, `last-quarter`, `waning-crescent`. Holds the moon at the exact start of that phase |
| `/celestial age N` | 0..671 in the `world` profile (0..period - 1). Holds that age |
| `/celestial clear` | back to the calendar moon |
| `/celestial` or `/celestial status` | shows age, phase, height and strength; details only while a phase or age is held |
| `/time` | hour, minute, date, phase, whether the moon is up |

- The hold is for the whole server until `clear` or a restart; every player gets a new CELESTIAL pair at once. While it is on, the moon does not age: current and next phases carry the same age. Sun, date and `/time`'s clock are not affected.
- Useful states: `/settime 0` + `phase full` = raw 22; `/settime 0` + `phase new` = raw 2; `/settime 5` or `19` = twilight; `/settime 12` = noon.
- There is no season command. With the server stopped, write the wanted absolute hour as one decimal number into `clockdata` in the data directory: 12 = midwinter noon, 2028 = noon in month 3, 3372 = midsummer noon.

## 9. What this client does

Nothing here comes from another client's code.

| Question | Here |
|---|---|
| Light at a time of day | the client's own look; the server's phases say where sun and moon stand, not how bright a tile is |
| Colours and strengths of the profile | not used: the playable world has one set, and the look has its own |
| Direction of the sun | turns smoothly instead of by 45° an hour; its shadows fade from one place to the next every quarter of an hour |
| Within an hour | goes on by the clock of MAPSTATS, and waits at the end of the hour for the next CELESTIAL |
| Moonlight | by the square root of the lit fraction, while the moon is up and the sun is down |
| No moon | the stars are left, brighter than raw 2, and the player's own faint light |
| Weather | `snow_light` and `fog` show; the names of the test map do not |
| Total of 0 | a place with no sky and no lamp is black beyond the player's own light |
