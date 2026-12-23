# Atrinik Classic wire facts: account, items, chat, dialogue, combat (protocol 1085)

Facts-only note for a clean-room client. Nothing under `client/` was read. Read at server commit `07283a9fc`, content `b9657299a`. Command ids, MAP, assets, movement and the STATS id table are in [world.md](world.md); this note does not repeat them.

**Conventions.** Integers are big-endian. `cstr` = bytes ended by one NUL. `i` signed, `u` unsigned. Server tick = 125 ms (8/s). "Id" of an item, player or NPC = u32 object id, valid for this session only.
**Confidence.** Unmarked = read in the server, protocol or content. **[inf]** = inferred. **[OBS]** = not determined by the server; section 11 lists them.
**Sources** are named per section (`server/src/...`, `libatrinik/...`, content `maps/python/...`).

## 1. Framing, phases, connection life

Sources: `socket/lowlevel.c`, `socket/server.c`, `socket/init.c`, `socket/request.c`, `libatrinik/packet.c`, `include/config.h`.

### Frames

| Direction | Layout |
|---|---|
| C2S | u16 length (type byte + payload), u8 type, payload |
| S2C | length: u16 if < 0x8000, else 3 bytes (0x80 \| bits 16..22, then u16 low bits); then u8 type, payload. Length counts the type byte |

- C2S limit: the server reads into a fixed 3072-byte buffer. A frame of more than 3070 bytes (type + payload) never completes and blocks the connection **[inf]**.
- S2C maximum 65535 bytes including type.
- COMPRESSED (22): u8 real type, u32 unpacked size, zlib data. Compression is switched off in this build (`COMPRESS_DATA_PACKETS` 0); support it anyway, it is cheap.
- **Strings from the client**: an over-long or unterminated string is a read error, not a cut. The field is then left unset while the handler may still run. Enforce every limit in the client. Unless stated, a C2S string is at most 255 bytes without the NUL.

### Connection order

| Step | C2S | S2C |
|---|---|---|
| 1 | VERSION: u32 1085, exactly 4 bytes, once | VERSION: u32; then ACCESS_POLICY: u8 1, u8 code required 0/1 |
| 2, only if required | ACCESS_AUTH: u8 1, 16 code bytes; one attempt | ACCESS_RESULT: u8 1, u8 0 ok / 1 denied (then closed) |
| 3 | SETUP, once before login (again allowed while playing) | SETUP |
| 4 | ACCOUNT ... (section 2) | CHARACTERS, DRAWINFO |
| 5 | ACCOUNT login character | game packets (section 3) |

SETUP is a list of records, u8 kind then data; the reply has the same shape.

| Kind | Request | Reply |
|---|---|---|
| 0 sound | u8 0/1 | u8 echo. 0 = the server sends no SOUND |
| 1 view size | u8 w, u8 h | u8, u8 as corrected by the server |
| 2 data URL | cstr | cstr: own value, or the server's |
| 3 | retired, do not send | |
| 4 asset capabilities | none | u8 bits (world.md section 7) |
| 5 connection mode | u8 | u8 |

Failures: a wrong version gets DRAWINFO (type 2, red) "The client and server use incompatible gameplay protocol versions." and is closed. A second VERSION, an unknown SETUP kind, or CONTROL closes the connection. A truncated SETUP gets no reply and does not count as done.

### What bad input does

| Input | Result |
|---|---|
| Unknown command id (27 and up) | ignored |
| Known command in the wrong phase | closed about 1 s later, no message |
| Truncated or oversized payload | logged only; no reply |
| Buffered commands over 1 MiB | closed |
| Client reads too slowly: 4 MiB or 4096 packets waiting | closed |

While playing, commands wait in one queue; at most 15 run per tick, and only while the player has speed left. SETUP, CLEAR and KEEPALIVE run at once.

### Timeouts and keepalive

| Limit | Value |
|---|---|
| Finish SETUP after connecting | 30 s |
| Idle in the login phase | 10 min, restarted by each valid command |
| Idle while playing | 10 min without KEEPALIVE or any executed command; dropped with no message |
| QUIC idle | 5 s; the transport must send something about every 2 s |
| Connections not yet in game, whole server | 128 |

KEEPALIVE C2S: empty = no reply; u32 number = KEEPALIVE S2C with the same u32. Never answer the reply. One every 30 to 60 s is plenty for the game limit; the QUIC idle limit belongs to the transport (gateway).

### Leaving, second login

- There is **no logout command and no way back to the character list**. To switch character, close and connect again (steps 1 to 5).
- **No linger**: when the server sees the link gone, the character is saved and removed at once, even in combat. With an unclean loss that is after the 5 s QUIC timeout.
- Same character logged in again: the old session is saved and dropped **without any message**; the new one takes over.
- Other characters of the same account may be online at the same time; nothing stops it.
- There is no goodbye packet. At most a DRAWINFO comes shortly before the close. A kick closes at once, a ban after about 1 s. Planned shutdown is announced as chat text "[Server]: Server will shut down in MM:SS minutes." (type 3, green).

## 2. Accounts and characters

Sources: `server/account.c`, `socket/request.c`, `server.cfg`, content `lib/server_settings`.

### ACCOUNT C2S: u8 kind, then

| Kind | Fields (all cstr) | Allowed when |
|---|---|---|
| 1 login | account, password | not logged in |
| 2 register | account, password, password again | not logged in |
| 3 enter with character | character name, exactly as listed (case matters) | logged in |
| 4 new character | character name, archetype name | logged in |
| 5 change password | old, new, new again | logged in, before entering the game |

Login or register while already logged in, or 3 to 5 while not logged in: closed at once. Unknown kind: ignored.

### Rules

| Value | Length | Characters | Changed by server |
|---|---|---|---|
| account | 4..16 | A-Z a-z 0-9 | lowercased |
| password | 6..20 | printable ASCII, space too | no |
| character | 4..20 | A-Z a-z 0-9 space ' - | each run of letters: first upper, rest lower |

These come from the `settings` asset (below); read them there. **The server does not check the length of a new character name** (only: not empty, allowed characters), so the client must.

### CHARACTERS S2C

- **Empty payload = not logged in** (sent after a failed login).
- Otherwise: account cstr, this connection's id cstr (32 hex), previous connection's id cstr, last login u64 (Unix seconds), then per character until the end:

| archetype | name | region | animation id | level |
|---|---|---|---|---|
| cstr | cstr | cstr: empty = new, `???` = unknown | u16 | u8 |

Sent after login, register (no characters) and new character. Limit 16 characters. There is no delete command.

### Results

Failure text is DRAWINFO type 2, colour `ff3030`. There is no error code, only text.

| Command | Text | Also |
|---|---|---|
| login | *(nothing at all)* | **empty or forbidden characters in name or password: no reply** |
| login | "No such account.", "Invalid password." | empty CHARACTERS |
| login | "You have failed to provide a correct password too many times." | third wrong password; closed, and the text probably never arrives **[inf]** |
| login, register, password | "Authentication is temporarily busy; please retry shortly.", "Authentication timed out; please retry." (30 s), "Password processing failed; please retry.", "Account credentials changed; please retry.", "Read error occurred, ...", "Save error occurred; ..." | empty CHARACTERS for login/register |
| register | "Invalid name and/or password.", "Invalid length for name and/or password.", "Account name is reserved by the system.", "The passwords did not match.", "That account name is already registered." | **no** CHARACTERS |
| register | "Account creation failed; please retry." | empty CHARACTERS |
| new character | "Invalid character name", "Character name is reserved by the system.", "Character with that name already exists.", "Invalid archname.", "You have reached the maximum number of allowed characters per account.", "Write error occurred..." | |
| password | "Invalid password.", "Invalid length for password.", "The new passwords did not match." | |
| enter | "No such character." | |
| enter | "Connection refused due to a ban.", "Could not load your player file; ...", "Your player file does not match the account roster; ..." | closed |

Success: login/register = non-empty CHARACTERS. New character = green (`00ff00`) "New character created successfully." then CHARACTERS. Password = green "Password changed successfully." Entering = PLAYER arrives.

**Login rate**: one attempt at a time per connection. The whole server shares a budget of 8, refilled 1 per 2 s; login and register cost 1, password change 2.

### Character creation list: `data/settings.zz`

Text lines (asset, world.md section 7):

1. Race blocks: `char NAME`, `gender male|female ARCHETYPE FACENAME` (1 or more), blank line, `desc TEXT`, `end`.
2. `text ...` lines, by position: protection group names; short protection names; full protection names (20, same order as STATS 130..149); spell path names (same order as the spell path bits **[inf]**); then three pairs of allowed characters and `MIN-MAX`, for account, character, password.
3. `level N` (N = 115), then N+1 lines of hex: total experience needed for level 0, 1, ... N.

| Race | Male | Female |
|---|---|---|
| Human | `human_male` | `human_female` |
| Half-elf | `half_elf_male` | `half_elf_female` |
| Dwarf | `dwarf_male` | `dwarf_female` |
| Thelra | `thelra_male` | `thelra_female` |

Race and gender are one choice: the archetype. There is no stat, class or gear choice. Starting items come with the archetype at first login.

## 3. Entering the game, PLAYER, STATS, PLAYER_STATUS, QUICKSLOT

Sources: `types/player.c`, `socket/request.c`, `socket/player_status.c`, `doc/HUNGER.md`.

**Order after "enter with character"**: DRAWINFO welcome lines, PLAYER, ITEM (full inventory), PLAYER_STATUS snapshot, QUICKSLOT (only if any is set), REGION_EXPLORATION; then, at the end of the tick, STATS, MAP and the ground ITEM.

- PLAYER: u32 id, u32 weight (own + carried, grams), u32 face, cstr name. Later weight changes come as ITEM_UPDATE for the player's own id.
- The class, race or title string is **not sent**. `/statistics` prints a text summary.

### STATS details (ids and types: world.md section 9)

Sent at most once per tick, only changed values. All of them come once at login.

| Id | Meaning in detail |
|---|---|
| 11, 12 | experience is the total. Bar for level L: from table[L] to table[L+1] of the `level` list in `settings`. Highest level 115 |
| 17 | speed: object speed, steps per tick **[inf]** |
| 19 | seconds per melee swing |
| 18 | food: hunger is disabled; do not show a warning |
| 25 | bits 2 running, 4 blind, 8 x-ray, 16 infravision. Bit 1 is never set |
| 26 | weight limit in grams; compare with the player's carried weight |
| 31 | target's HP percent, 1..100; only while a target other than self is set |
| 35 | gender: 0 neuter, 1 male, 2 female, 3 both |
| 36 | seconds until the next attack or cast is possible. Sent when an action starts; count down locally |
| 100..116 | item id worn, 0 = empty: ammunition, amulet, weapon, shield, gauntlets, right ring, helm, body armour, belt, trousers, boots, cloak, bracers, ranged weapon, light, left ring, skill item |
| 130..149 | impact, slash, cleave, pierce, weapon magic, fire, cold, electricity, poison, acid, magic, lifesteal, blind, paralyse, force, godpower, chaos, drain, slow, confusion |

Ids 10, 16, 20..24, 27, 30, 32..34 are defined but not sent. An id you do not know has no length: stop reading that packet.

### PLAYER_STATUS S2C (buffs, debuffs, disease, paralysis)

| u8 operation | Rest |
|---|---|
| 0 snapshot | u16 count, then entries: replaces everything |
| 1 add or replace | one entry, matched by key |
| 2 remove | cstr key; unknown key is fine |

Entry: key cstr ≤64, face u16, name cstr ≤128, tooltip cstr ≤1024, i32 seconds left (-1 = no end). At most 48. No update is sent per second: count down locally. More in [effects.md](effects.md).

### QUICKSLOT

| Direction | Payload |
|---|---|
| S2C | repeated: u8 slot **0-based**, u32 item id. Sent at login only |
| C2S | u8 slot **1..32 (1-based)**, u32 item id, 0 = clear |

No reply. A slot out of range is ignored; an unknown item empties the slot. The item must be directly in the player's inventory (spells and skills are inventory items too). Using a slot is client work: ITEM_APPLY, or FIRE for a spell.

## 4. Items and containers

Sources: `socket/item.c`, `types/container.c`, `types/player.c`, `types/common/apply.c`, `include/object.h`. Field tables and ITEM_UPDATE bits: world.md section 8.

### Where items are

| Inventory id | Is |
|---|---|
| 0 | ground under the player |
| player id | own inventory |
| an item id | the one open container (own inventory, or on the ground) |

Only one level is ever visible: contents of closed containers are unknown. Only one container can be open.

### ITEM S2C

u8 delete flag; if 1, u32 inventory id to empty first. **The packet may end here: that container is now closed** (5 bytes). Otherwise: u32 inventory id, u8 end flag (1 = whole list, append in order; 0 = one new item, place first), items until the end.

- An item already known may be listed again in another place: it has moved.
- When a ground chest is opened, its contents arrive first and then the ground list again. The ground list names the chest itself; keep the contents you just got.
- Ground list: 15 per page. A "previous" row comes first, a "next" row last. **Page 2 begins with the last item of page 1 again.** Floors and invisible things are left out. The whole list is resent when anything on the tile changes.
- Row action 1 (id 0) is an operator-only marker row; show nothing.

### Field meanings

| Field | Meaning |
|---|---|
| flags | table in world.md. Cursed, damned (hides cursed) and magical show only when known. 32 = this container is open. 1 on a container = readied |
| weight | grams. One unit for normal stacks (multiply by count); for containers and single items including contents |
| count | 0 or 1 = single |
| name | ≤127 bytes, without the count or an article; already plural when count > 1. Show the count yourself |
| animation, speed | id 0 = still; speed = ticks per frame; 255 = very slow |
| quality, condition | percent; 255 quality = not identified, and the next three fields are absent |
| level, skill id | needed level; id of the skill item it uses (0 = none or not known) |
| glow | colour `RRGGBB` cstr, empty = none; u8 speed |
| spell text, skill text | ≤255 bytes |

Common type numbers: 3 rod, 5 potion, 6 food, 8 book, 13 arrow, 14 bow, 15 weapon, 16 armour, 21 key, 29 spell, 33 shield, 34 helm, 35 trousers, 36 money, 39 amulet, 43 skill, 52 skill item, 54 drink, 60 gem, 70 ring, 74 light, 85 spell book, 87 cloak, 98 sign, 99 boots, 100 gloves, 104 bracers, 109 wand, 111 scroll, 113 belt, 105 poison and 114 force (effects; do not list as items), 122 container, 157 corpse.

Container subtypes: 0 normal, 1 corpse, 2 player's remains, 3 quiver.

ITEM_UPDATE only follows for known items; ignore unknown ids. ITEM_DELETE: u32 id (accept several).

### Item commands

| C2S | Payload | Effect | Answer |
|---|---|---|---|
| ITEM_EXAMINE | u32 id | describe | DRAWINFO lines |
| ITEM_APPLY | u32 id | use, wear, take off, read, open | depends; text if refused |
| ITEM_MOVE | u32 destination, u32 id, u32 count | see below | ITEM, ITEM_UPDATE, ITEM_DELETE; text if refused |
| ITEM_LOCK | u32 id | toggle the lock flag (64); own inventory only | ITEM_UPDATE flags |
| ITEM_MARK | u32 id | toggle "marked" (for scrolls, smith, `/rename`, writing pen) | **text only**: "Marked item X." / "Unmarked item X." (DRAWINFO type 2). The client must remember it |

Items are found only in the own inventory, on the player's tile and in the open container. Anything else: silently ignored.

### ITEM_MOVE

| Goal | Destination |
|---|---|
| Drop | 0 |
| Pick up, or take out of a container | player id |
| Put into a container | the container's id; it must be open or readied (flag 1) |

- Count 0 = all. More than the stack = all. Less = split; the new part gets a new id.
- Picking up while a container is open puts the item **into that container**. A readied container of a fitting kind takes it too.
- A destination that is no container: nothing happens, no text.
- **A locked item is not protected**: ITEM_MOVE drops it. Only `/drop` honours the lock. Refuse it in the client.
- God-given items vanish when dropped. Dropping in a shop sells the item. Taking an unpaid item only tells the price; paying happens on leaving.

Refusals are DRAWINFO type 2, white. Match nothing on them; show them:

"You can't pick up X.", "That item is too heavy for you to pick up.", "You are levitating, you can't reach the ground!", "You can't drop that item.", "First remove all god-given items from this container!", "You can't drop a container with locked items inside!", "You can't store god-given items outside your inventory!", "Remove the coins before moving that container.", "This object cannot be put into containers!", "The X is not active.", "You can't put the X into itself.", "You can put only R into the X.", "That won't fit in the X!", "You can't put a magical container into another magical container."

### Opening and closing containers

| Container | ITEM_APPLY does |
|---|---|
| on the ground | opens: ITEM with its contents, flag 32, "You open X." Again = closes |
| in the inventory | 1st: readied (flag 1). 2nd: opens. 3rd: closes and is no longer readied |

- Observed for a container in the inventory: ready sends flags 1; opening sends flags 1 and then the contents; closing sends flags **32** and then the 5-byte ITEM, although it is closed and not readied. Tell an open container by its contents, not by flag 32.
- Opening another container closes the first. Moving off the tile closes a ground container. Moving or losing it closes it. Closing = the 5-byte ITEM.
- Refusals: "You don't have the key to unlock X.", "It's not your bounty." (corpse), "You can't open X." (inside another container). A trap: "You stop before opening X. Apply it again to try to disarm the trap."

Apply refusals: "You should pay for it first.", "The item's level is too high to apply.", "I don't know how to apply the X.", "You must get it first!", "But you are floating high above the ground!"

## 5. DRAWINFO, chat and text commands

Sources: `socket/info.c`, `server/commands.c`, `commands/player/*.c`, `server/party.c`, content `maps/python/commands`, `events/init/commands.py`.

### DRAWINFO S2C: u8 type, colour cstr (6 hex, no `#`), text cstr

| Type | Use | Colour |
|---|---|---|
| 1 | all | |
| 2 | game messages | mostly `ffffff`; own hits `ff9900`; hits on you `cc66ff`; level change `ff3030` |
| 3 | public chat | `ff9900` |
| 4 | say, emotes | `ffffff`, emotes `ffff33` |
| 5 | private | `00ffff` |
| 6 | guild | `0080ff` |
| 7 | party | `ffff33` |
| 8 | operators | |

There is **no name field**. A speaker is part of the text: `[a=#charname]NAME[/a]: message`. Text may contain newlines and begin with one. Colour is the colour of the whole message; tags can override it.

### PLAYER_CMD C2S: cstr, at most 255 bytes, must start with `/`

- Plain typed text must be sent as `/say TEXT`. Without the slash the answer is an error.
- Anything unknown: "'/X' is not a valid command."; operator commands: "You do not have sufficient permissions for that command."
- `[` and `]` in the arguments become spaces, so a player cannot send markup, **except by the name of a party** ([party.md](party.md) section 4). Unprintable characters and bad UTF-8 become spaces; runs of spaces shrink to one; empty messages are dropped.
- Most commands cost one step's worth of time; `/hiscore` two.

| Command | Meaning |
|---|---|
| `/say T` | to players within about 12 tiles |
| `/chat T` | to everyone. **This is "shout"; `/shout` does not exist** |
| `/tell NAME T`, `/tell "NAME" T` | private. You get "You tell NAME: T"; the other "NAME tells you: T" |
| `/reply T` | to the last player who told you something |
| `/gsay T`, `/party say T` | to the party: text "[PARTY NAME] X says: T", with the usual name link in front as well |
| `/guild T`, `/guildmembers [all]` | guild chat; member list |
| `/me T`, `/my T` | emote: "NAME T", "NAME's T" |
| `/afk [T]` | toggle away; T = automatic reply |
| `/apply`, `/apply [-a\|-u] NAME` | use what is on the ground; or an item by name (`-a` only on, `-u` only off) |
| `/take X`, `/drop X` | by name, count or word such as `all`; `/drop` skips locked and god-given items |
| `/rename [NAME]` | custom name for the marked item; none = remove |
| `/push`, `/left`, `/right` | push the thing in front; turn |
| `/party ...` | `help`, `form NAME`, `join NAME`, `list`, `leave`, `password P` (8 bytes), `say`, `who`, `loot [MODE]`, `kick NAME`, `leader NAME` |
| `/who`, `/whereami`, `/time`, `/stime`, `/version`, `/motd` | information as text |
| `/hiscore [NAME]`, `/statistics` | information as text |
| `/roll NdM` | dice, seen by players near |
| `/stuck` | after 10 s without combat, move to a safe place; once per 5 min |

Not server commands although the in-game help names them: `/shout`, `/pray`, `/cast`, `/run`, `/run_stop`, `/mark`, `/save`, `/use_skill`, `/ready_spell`, `/ready_skill`, `/get`, `/help`, and emotes such as `/smile`. The client must turn them into packets or answer them itself:

| Text | Do |
|---|---|
| `/help [TOPIC]` | look it up in the `hfiles` asset (section 6) |
| `/talk ...` | TALK (section 7) |
| `/cast SPELL` | FIRE with that spell's item id (section 8) |
| `/mark` | ITEM_MARK |

Chat ban: "You are no longer allowed to chat."

### PARTY S2C: u8 kind, then

| Kind | Rest |
|---|---|
| 1 list | repeated: party cstr, leader cstr |
| 2 who | repeated: member cstr, u8 HP %, u8 mana % |
| 3 joined | party cstr (you) |
| 4 password wanted | party cstr; answer `/party join NAME<TAB>PASSWORD` |
| 5 left | none (you) |
| 6 update | member cstr, u8 HP %, u8 mana % |
| 7 member gone | member cstr |

"Joined" also follows forming a party. "Update" comes for every member, yourself too, eight times a second, changed or not. More in [party.md](party.md).

## 6. Markup

Sources: content `maps/python/Markup.py`, `Interface.py`, `lib/hfiles`, all map texts; server strings. Meanings of pure looks are **[inf]** from their use.

It appears in DRAWINFO, INTERFACE, BOOK, PAINTING text, map names and help pages.

| Tag | Uses in content | Meaning |
|---|---|---|
| `[b]`, `[i]`, `[u]` | 183, 55, 8 | bold, italic, underline |
| `[title]` | 214 | heading |
| `[green]`, `[yellow]` | 37, 16 | colour by name; allow the others (red, blue, ...) |
| `[c=#RRGGBB]` | 5 | text colour |
| `[o=#RRGGBB]`, `[o]` | 10 | outline colour; none = default |
| `[font=NAME SIZE]`, `[font=NAME]` | 63 | NAME seen: `sans`, `serif`, `mono`, `pecita` (handwriting) |
| `[size=N]`, `[size=+N]` | 19 | size; with sign = relative |
| `[a]`, `[a=ACTION]`, `[a=ACTION:DEST]` | 214 | link, below |
| `[center]` | 1 | centred line |
| `[hcenter=H]` | 2 | text centred vertically inside height H |
| `[padding=N]` | 10 | indent N pixels |
| `[p]` | 35 | page break in books; elsewhere a paragraph. No closing tag |
| `[book]NAME[/book]` | 3 | book title for the window; not part of the page |
| `[x=N]`, `[y=N]` | 13 | move the pen by N pixels. No closing tag needed |
| `[img=FACE X Y ...]` | 5 | picture at an offset; up to 11 numbers (offsets, alignment, light, zoom, rotation, ...) |
| `[icon=FACE W H FIT]` | dialogue | picture fitted to a box; FIT 1 = scale up |
| `[obj=ID W H FIT]` | dialogue | the item with this id from an OBJECT record |
| `[bar=#RRGGBB W H]`, `[border=#RRGGBB W H]` | dialogue | filled box, frame |

- Closing form `[/NAME]`. Tags nest properly in almost all texts; tolerate a missing or wrong close.
- **Escapes**: `[]` = a literal `[`; `&lsqb;` = `[`; `&rsqb;` = `]`. A lone `]` is a literal. Example: ` []done]` shows "[done]".
- Drop an unknown tag, keep its text.
- An item row in a dialogue is always: bar, border, `[x=1][y=1]`, icon or obj, `[x=-1][y=-1]`, `[padding=60][hcenter=50]TEXT[/hcenter][/padding]`. A simple client can draw "picture, then text".

### Links

| Form | On click |
|---|---|
| `[a]TEXT[/a]` | dialogue: say TEXT |
| `[a=:DEST]TEXT[/a]` | dialogue: DEST, see section 7. `[a=:]` = say TEXT |
| `[a=close:DEST]` | close the window; also run DEST if not empty **[inf]** |
| `[a=help]TEXT[/a]`, `[a=help:TOPIC]` | open help page TEXT or TOPIC |
| `[a=url]URL[/a]`, `[a=url:URL]` | web link; allow only http and https |
| `[a=#charname]NAME[/a]` | a player's name, for example to start `/tell` |

**Help pages** (`data/hfiles.zz`, about 100): `help TOPIC`; optional `autocomplete 1` or `autocomplete_wiz 1`; `title TEXT`; `msg`, lines, `endmsg`; `end`. The default page is `main`. They describe another client's keys, so quote with care.

## 7. Dialogue: INTERFACE and TALK; books, quests, notifications

Sources: `types/monster.c`, `types/monster/monster_data.c`, `socket/request.c`, `types/book.c`, `types/sign.c`, content `maps/python/Interface.py`, `Merchant.py`, `Bank.py`, `Packet.py`.

### INTERFACE S2C

**Empty payload = close the window.** Otherwise repeated u8 kind + data. Every packet describes the whole window anew.

| Kind | Data | Meaning |
|---|---|---|
| 0 text | cstr | body, with markup |
| 1 link | cstr | one answer, a complete `[a...]` link; list them below the body in order |
| 2 icon | cstr face name | picture at the top left |
| 3 title | cstr | window title, usually the NPC's name |
| 4 input | cstr | show an input box with this start text |
| 5 input prefix | cstr | hidden text put before what is typed |
| 6 allow tab | none | |
| 7 no input cleanup | none | send as typed; else tidy spaces and escape `[` `]` |
| 8 allow empty input | none | |
| 9 scroll to bottom | none | |
| 10 autocomplete | cstr | operator console only |
| 11 restore | none | start from the previous window's data instead of an empty one |
| 12 append text | cstr | add to the body |
| 13 animation | u16 animation, u8 speed, u8 direction | picture at the top left instead of kind 2 |
| 14 object | u16 field bits, u32 id, then the fields | as ITEM_UPDATE; here face, direction, animation, speed, count, glow. Shown by `[obj=ID ...]` |

Kinds 10 to 12 are used only by the operators' console. Items shown as rewards also arrive in the inventory by ITEM; the window is only a picture.

### What a click or typed text sends

Take DEST (or TEXT if DEST is empty). For typed text: prefix + typed text.

| It is | Send |
|---|---|
| `/talk 1 MSG` | TALK mode 1, MSG |
| `/talk 2 ID MSG`, `/talk 3 ID MSG`, `/talk 4 ID MSG` | TALK mode 2, 3, 4 |
| `/talk 5 "NPC NAME" MSG` | TALK mode 5 |
| `/help ...` | open the help page |
| other text starting with `/` | PLAYER_CMD |
| anything else | TALK mode 1 |

The server has no `/talk` command: sending it as PLAYER_CMD fails.

### TALK C2S: u8 mode, then

| Mode | Fields | To |
|---|---|---|
| 1 | message | the current target if it can talk and is within 2 tiles, else the first talking NPC within 2 tiles |
| 2 / 3 / 4 | u32 item id, message | item in the inventory / on the ground / in the open container |
| 5 | NPC name cstr, message | that NPC by exact name, within 3 tiles |
| 6 | none | the player closed the window |
| 7 | u8 x, u8 y, i8 depth, u32 id, message | exactly this NPC from MAP (same grid and id as TARGET); own level, 2 tiles |

- Message: cstr, not empty, ≤4095 bytes by definition but the frame limit of section 1 comes first.
- To start talking, send `hello`. For a click on an NPC use mode 7: no wrong NPC can answer. It allows one per tick, no trailing bytes, and is **silent on every failure**, so walk into range first.
- Modes 1 and 5 answer "You are too far away from X." or "There are no NPCs that you can talk to nearby."
- Modes 2 to 4 are silent if the item has nothing to say.
- Talking makes the NPC the target (TARGET arrives).
- An NPC that does not know the message sends nothing.

**Life of a window**: the server closes it (empty INTERFACE) when the NPC is removed, or after 15 min plus 5 s per 50 characters of text (5 s to 5 min extra). When the player goes more than 2 tiles away, the server forgets the talk **without a packet**: close the window in the client, or let the answers fail. Send mode 6 when the player closes it.

### Shops, bank, post, auctions

All are plain dialogues; there is no shop packet.

| Service | Messages |
|---|---|
| Merchant | `buy NAME` shows it with quantity links, `buy N NAME` buys; `sell ...` likewise |
| Bank | links, or an input box with prefix `deposit ` or `withdraw ` |
| Post, auction, guild | links and input boxes with other prefixes |

Walk-in shops: goods lie on the floor with the unpaid flag (2). Pick them up, then leave over the shop mat to pay.

### BOOK S2C

`[book]NAME[/book]` + text, as one cstr. A signed book adds two more cstr, ≤127 each: signer and in-game date. Show those outside the text. Sent by applying a book. Not readable: only DRAWINFO ("You are unable to decipher the strange symbols.", "This book is beyond your comprehension.").

### QUESTLIST

C2S empty. The answer is a **BOOK** packet: `[title]No quests to speak of.[/title]`, or `[book]Quest List[/book][title]Incomplete quests:[/title]`, then per quest `[title]QUEST[/title]`, per part `[b]PART[/b]: text`, ` []done]` or ` []failed]`, `[x=10]Status: A/B`; then `[p]`, `[title]Completed quests:[/title]` and the same again. Quest progress is told by DRAWINFO.

### NOTIFICATION S2C: repeated u8 kind + data

| 0 | 1 | 2 | 3 |
|---|---|---|---|
| text cstr | action cstr, a command such as `/help basics_weight` | shortcut cstr, `?HELP` = the client's help key | u32 milliseconds to stay visible |

Only kind 0 is always there. A new one replaces the old **[inf]**.

### Signs

Applying or stepping on one gives DRAWINFO `00ffff`, sometimes a SOUND and a NOTIFICATION, or an INTERFACE if it has a script.

## 8. Target and combat

Sources: `socket/request.c`, `types/player.c`, `server/attack.c`, `types/bow.c`, `types/arrow.c`, `protocol/include/atrinik/protocol/target.h`. Layouts: world.md section 8.

### Target

- Select only what the last MAP showed, with its target id. Payload exactly 8 bytes, clear exactly 1; anything else is ignored without a reply.
- **There is no "next target" on the server.** Cycling = the client picks from the ids in MAP.
- TARGET S2C colour = difficulty against your level: gray, green, blue, yellow, orange, red, purple (easy to deadly). It is resent when either level changes. Self is `ffff33`.
- Target HP: STATS 31. HP of others: MAP extensions.
- When the target dies, leaves sight or is gone: TARGET "self" arrives by itself. **Combat stays on.**
- If something attacks you and you have no active target, the server targets it and **turns combat on**.

### COMBAT C2S: u8 combat, u8 force

| Sent | Result |
|---|---|
| combat 1, force 0 | attack hostile targets |
| force 1 (was 0) | also turns combat on; friendly NPCs count as enemies |
| combat 0 | both off |

The answer is TARGET with both flags; trust those. A guard arresting the player switches both off.

### Melee

Automatic. Each tick the server strikes when: combat on, target not self and not a friend, target on the same or one of the 8 neighbouring tiles, action timer over (STATS 36). The client's only work: select, turn combat on, walk next to the target and follow it. A swing does not need the right facing. Walking into a monster does not attack it.

### FIRE C2S: u8 direction, u32 id, u32 epoch, exactly 9 bytes

| id | Fires |
|---|---|
| 0 | the readied ranged weapon, or readied throwing ammunition |
| id of the readied ranged weapon | that |
| id of a spell or skill in the inventory | casts or uses it |

- Direction 0..8 (larger is cut to 8); **0 = toward the current target**, or the player's facing without one. Another direction does not override a selected target. Firing turns the player.
- Bows need matching ammunition readied (slot 100): arrows or a quiver.
- One action at a time: melee, shots and spells share the timer (STATS 36).
- Refusals, white, not more than one per second: "You don't have that spell or skill.", "You have nothing readied to fire.", "You lack the skill to use that.", "You are still recovering." (**only with a nonzero id**; with id 0 the shot is dropped silently).
- Others: "You have no arrows left.", "Something is in the way.", "You don't have enough mana.", "Your target is out of range!", "You can't fire that at yourself!"

### Feedback

| What | How |
|---|---|
| Damage and kill numbers | MAP extension, world.md section 2 |
| Combat log | DRAWINFO type 2: "You hit X for N (M) with fire.", "You miss X!", "X hit you for N (M) impact damage.", "You killed X." |
| Experience | DRAWINFO "You got N exp in skill S."; STATS 11 |
| Level | red DRAWINFO "You are now level N." or "... in the skill S."; losing one starts with "-" |

### Death

1. HP reaches 0: "X died." to everyone, a gravestone, a sound.
2. Usually one or more stats drop by 1 ("depletion", shown in PLAYER_STATUS; a priest cures it), or "For a brief moment you feel a holy presence protecting you."
3. HP and mana are refilled, poison and disease removed, unpaid goods put back.
4. The player is moved to the last bed used (MAP type 1), then "YOU HAVE DIED." in white.

There is no death packet, no respawn button and no waiting. In a PvP area: "You have been defeated in combat!" and "Local medics have saved your life...", with no loss. Applying a bed sets the return place: "You save and your save bed location is updated."

**Resting, praying**: no command; HP and mana come back by themselves (STATS 28, 29).

## 9. Doors, exits, things on the ground

Sources: `server/move.c`, `types/door.c`, `types/exit.c`. Basics: world.md section 8.

| Click on | Do | Feedback |
|---|---|---|
| closed door | walk into it; walk again to pass (MOVE_PATH repeats itself) | the picture changes in MAP; neighbouring doors with the same lock open too |
| locked door, key carried | the same | "You open the D with the K." or "The D is opened for you." |
| locked door, no key | the same | the door's own text in `00ffff`; no fixed wording, may be empty |
| step-on exit | walk onto it | MAP type 1 or 2 |
| other exit, lever, altar, sign | walk onto it, then ITEM_APPLY with its id from the ground list, or `/apply` | text, or MAP |
| ground item | walk onto it, then ITEM_MOVE to the player id | ITEM |

- Nothing can be used from a distance: only the player's own tile and inventory.
- `/apply` without a name takes the first usable thing on the tile; with several, use the id.
- An exit that leads nowhere: "The X is closed." An exit may print a text (`00ffff`) before the move.
- A shop's exit pushes the player back while goods are unpaid and cannot be paid.

## 10. Other S2C packets

| Packet | Handle |
|---|---|
| SOUND | u8 kind, file cstr, i8 loop (-1 = forever), i8 volume change; kind 1 (effect) adds u8 dx, u8 dy, read as signed tiles from the player. Kinds: 1 effect, 2 background music, 3 absolute. Off with SETUP sound 0 |
| SOUND_AMBIENT | u8 x, u8 y (view cell), u32 old id, u32 new id; if new is not 0: file cstr, u8 volume, u8 range; repeated to the end. Ignore for now |
| PAINTING | resource cstr, name cstr, optional text cstr; picture from `resources/NAME` |
| RESOURCE | world.md section 7; ignore if not fetching |
| BOOK_EDIT | editor opened by a writing pen; ignore until the client can edit |
| REGION_EXPLORATION | explored parts of region maps, sent at login and while walking; ignore until there is a region map |
| CELESTIAL, CELESTIAL_STRUCTURE | sun, moon, sky openings for lighting; ignoring them only affects light |
| ACCESS_ADMIN_RESULT | operators only; ignore |
| FILE_UPDATE | only after REQUEST_UPDATE |
| IMAGE, ANIM, REGION_MAP, CONTROL | the server never sends them to players; ignore |

An unknown packet type is safe to skip: the frame length is known.

## 11. Not determined by the server

- How each markup tag looks exactly: default sizes, title style, outline width, page size for `[p]`.
- The order of preference when several living things share a cell, and the order for target cycling.
- Whether a `close` link with a DEST also runs DEST, and what "restore" keeps of links and input.
- What the shortcut `?HELP` was bound to, and how notifications stack.
- How long client-side emotes and other local commands of the help pages should live on; the server knows only `/me` and `/my`.
- Whether the text for a third wrong password or a ban reaches the client before the close.
- What the client shows for a refused move: the server sends only text, never a reason code or the refused id.
- Keys, chat tabs and which DRAWINFO types go where.
