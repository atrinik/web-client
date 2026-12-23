# Atrinik Classic wire facts: active effects and action cooldown (protocol 1085)

Facts-only note for a clean-room client. Nothing under `client/` was opened. Read at server commit `07283a9fc`, with the content package installed under that checkout's `server/runtime/content` (release 1.40.0, content commit `b76f17e26`; the older notes used `b9657299a`). It was written from the sources alone. The agent that wrote the client then ran a part on a local server, with a new character: `/create` of slowness, blindness, `disease_cold`, depletion, `poisoning`, the fire resistance potion, the cookie with strength and `spell_strength_self` gave the keys, names, texts and times below; `strength self` started a cooldown of 1.125 s, and a spell above the character's level one of 0.125 s.

Conventions and marks are those of [play.md](play.md): integers are big-endian, `cstr` = bytes ended by one NUL, tick = 125 ms. Unmarked = read in server, protocol or content. **[inf]** = inferred. **[OBS]** = the server does not decide it. This note extends play.md section 3 (PLAYER_STATUS, STATS 36).

**In short**
- PLAYER_STATUS gives a full list at login, then single changes. Each effect has a text key, a face, a name, a tooltip and whole seconds left. The client counts down; the server sends no ticks.
- Only REMOVE or a snapshot ends an effect. The number can reach 0 early or late: wait at 0.
- The wire does not say whether an effect is good or bad.
- There is **one** cooldown for everything: STATS 36, f32 seconds, sent when an attack, shot or cast happens. No spell has its own.

## 1. PLAYER_STATUS (S2C 28)

Sources: `protocol/README.md`, `protocol/schema/game-commands.json`, `socket/player_status.c`, `socket/item.c`, `libatrinik/packet.c`.

| u8 operation | Rest of the packet |
|---|---|
| 0 snapshot | u16 count (0..48), then that many entries. Replaces the whole list |
| 1 add or replace | exactly one entry. Same key = replace, else add |
| 2 remove | cstr key. A key you do not have is normal: ignore it |

**Entry**, in this order:

| Field | Type | Notes |
|---|---|---|
| key | cstr, 1..64 bytes | identity; compare exactly, case included |
| face | u16 | face id as in MAP and ITEM. Never an animation |
| name | cstr, ≤128 bytes | display name, no article |
| tooltip | cstr, ≤1024 bytes | may be empty; may contain line breaks |
| seconds left | i32 | -1 = no known end; otherwise 0 or more, rounded **up** |

- Limits exclude the NUL. Largest snapshot: 58,803 bytes with the operation byte. One operation per packet.
- Text cut at a limit is cut between UTF-8 characters, so decode as UTF-8 with replacement. [inf]
- Treat as malformed: other operations, count over 48, a string over its limit or without NUL, an empty key, seconds below -1, bytes left over. The server never produces these. A snapshot must be applied completely or not at all (protocol README). What to do with a bad packet: [OBS].
- A snapshot holds no key twice. If one ever does, let the last entry win. [inf]
- **Order**: a snapshot lists paralysis first, then the newest effect first. Changes carry no position. To avoid jumping icons, keep your own order: first seen, first shown.

### When it is sent

| Event | Packets |
|---|---|
| Entering the game | always a snapshot, right after the full inventory ITEM, also when empty (count 0) |
| Effect begins | add. Blindness and confusion send two at once: first 1 second, then the real time |
| Effect refreshed or changed by its cause | add or replace, same key |
| Effect ends or is cured | remove; or replace, if another effect with the same key is still running (section 2) |
| 48 or more effects | snapshots instead of single changes. Beyond 48 the rest is not shown |
| Operator toggles `/tsi` | snapshot |
| Every second, map change | nothing. Keep the list and keep counting |

A single change may arrive before the first snapshot of a login. [inf] Accept it; the snapshot corrects it.

**Relogin.** Clear the list on disconnect; the snapshot fills it. Saved effects do not run while the character is offline. [inf] Keys that contain an object id (below) are different after a relogin, so never store them. The `/stuck` effect is not saved, and paralysis is over after a relogin.

**Death.** Poison, all diseases, paralysis and `/stuck` are removed, each by a remove. **Everything else stays**: potion, food, spell buffs, blindness, slowness, confusion. Above level 3 a death can add or deepen "depletion". Defeat in a PvP area does the same without depletion. Do not clear the list yourself.

## 2. What an entry looks like

Sources: as above, `types/potion.c`, `types/food.c`, `server/spell_effect.c`, `server/attack.c`, `commands/player/stuck.c`, content `lib/archetypes`, `maps/python/Jail.py`, `maps/python/items/smoking_pipe.py`.

| Effect | Key | Face name | Name | Tooltip | Time |
|---|---|---|---|---|---|
| Poison | `poison:ID` | `poisoning.101` | poison | empty | about 42 to 50 s at first; each new hit adds 8.3 s, up to about 92 s |
| Disease | `disease:ARCHETYPE`, e.g. `disease:flu` | one per disease | cold, flu, ... | one or a few lines | -1 |
| Paralysis | `condition:paralysis` | `paralysis.101` | paralysis | fixed sentence | at most 7 s |
| Blindness | `effect:ID` | `blindness.101` | blindness | sentence | up to 22.5 s; longer with some blindness protection |
| Confusion | `effect:ID` | `confusion.101` | confusion | sentence | up to 72.5 s |
| Slowness | `effect:ID` | `slowness.101` | slowness | sentence | 10 s; each new hit adds 2.5 s, no upper limit |
| Depletion (death, drain) | `effect:ID` | `depletion.101` | depletion | sentence, line break, lost stats with amounts | -1; ends when cured |
| Soul depletion (items too powerful for your level) | `effect:ID` | `soul_depletion.101` | soul depletion | sentence, without numbers | varies |
| Spell buff: strength self, protection from cold, fire, electricity, poison | `effect:ID` | the spell's icon | the spell's name | the spell's description | 62.5 s and up, longer with skill level |
| Potion | `potion:` + 16 hex digits | the potion's picture | the potion's name | list of changes | 62.5 s per unit; the minor resistance potions 125 s |
| Food with an effect | `food:` + 16 hex digits | the food's picture | the food's name | list of changes | 60 to 600 s |
| Pipeweed | `consumable:pipeweed` | the pipeweed's picture | its name | list of changes | 62.5 s |
| Word of recall | `spell:word_of_recall` | the spell's icon | word of recall | fixed sentence | about 21 s at level 1, shorter with level |
| `/stuck` | `command:stuck` | `force.101` | stuck recovery | fixed sentence | 10 s |
| Jail | `condition:jail` | `jail.101` | jail sentence | fixed sentence | the sentence, or -1 for life |

- ID = the effect's object id in decimal. Scripts in the content can publish more kinds with any key, so treat keys as opaque and draw every entry the same way.
- Face names are for tests only; the wire carries the id. Get the picture as for any other face.
- **Tooltip of potions and food**: parts joined by `, `, such as `Str +2`, `max hp +5`, `fire attack 10%`, `fire protection 25%`. Negative values have a minus sign. If nothing changes: a general sentence. Cursed ones have `cursed ` or `damned ` in front of the name.
- **The same key can stand for two running effects.** Two equal potions both work, but only one entry is shown, with the time of the latest. When one ends, the other's time comes as a replace.
- Eating the same food again gives a remove and an add in the same tick, often with the same key. Draw once per frame, or the icon flickers.
- Hunger is disabled and gives no effect. Being encumbered, resting and skills give none either.
- Disease symptoms are not listed separately; the disease is.

### Counting down

- On arrival: end = now + seconds × 1000. Show the rounded-up rest, not below 0. For -1 show no number.
- **At 0 keep the icon until the remove.** Known differences:
  - The value is rounded up, so the real end is up to 1 s earlier.
  - A new poison can end up to 8 s before the number says. A hit that prolongs slowness or confusion can announce up to 2.5 s too much.
  - Cure confusion sends nothing at once; the remove comes with the effect's next step, up to 2.5 s later.
  - A slow server runs late, because effects count ticks.
- There is **no total duration** on the wire. For a ring or bar, use the largest value seen since the key appeared, and start again when a replace brings more. After a relogin the true total is unknown.

### Good or bad

Not on the wire. The keys give a safe guess for a colour; everything else should stay neutral:

| Guess | Keys |
|---|---|
| harmful | `poison:`, `disease:`, `condition:` |
| neutral | `spell:word_of_recall`, `command:stuck`, unknown |
| unclear | `effect:` covers strength as well as blindness; `potion:` and `food:` may be cursed or harmful by nature |

### Effects in the inventory

Poison, blindness, confusion, slowness, depletion, soul depletion and spell buffs also arrive as ordinary **ITEM rows** (types 105 and 114). Hide both types from the item list. Potion, food, disease and the scripted ones are hidden objects and come only in PLAYER_STATUS, unless `/tsi` is on. **Use PLAYER_STATUS alone for the effects bar.** Paralysis has no object at all.

## 3. Producing effects on a local server

On a `tools/dev/run-local` server every character is an operator (world.md). Send as PLAYER_CMD. `/create` puts the object straight into your inventory; use a throwaway character, because permanent ones are saved.

| Command | Expect |
|---|---|
| `/create poisoning` | add, `poison:ID`, 42 to 50 s; health drops |
| `/create slowness applied 1` | add, `effect:ID`, 10 s, then a remove |
| `/create blindness applied 1 food 5` | 10 s; the view goes dark |
| `/create confusion applied 1 food 9` | 20 s |
| `/create disease_cold` | `disease:disease_cold`, -1; does a little damage |
| `/create depletion applied 1 con -3` | -1, tooltip with the lost stat |
| `/create potion_generic of potion_minor_res_fire`, then ITEM_APPLY | `potion:...`, 125 s, a fire protection tooltip. Twice = the shared-key case |
| `/create cookie str 2`, then ITEM_APPLY | `food:...`, about 60 s |
| `/create cookie attack_paralyze 100`, then ITEM_APPLY | paralysis, up to 4 s |
| `/create spell_strength_self`, then FIRE with its id | buff and cooldown together |
| `/create 50 force_effect applied 1` | 50 permanent effects: snapshots with 48 |
| `/stuck` | 10 s; not in combat, and once per 5 minutes |

The keyword `applied 1` matters: without it blindness, slowness, confusion, depletion and `force_effect` are not published. Poison and diseases need no keyword. Potions need the magic devices skill, spells the wizardry skill; whether a new character has them was not checked. The commands were derived from the `/create` script and the loader **[inf]**; the introduction names those that were run.

## 4. Cooldown

Sources: `socket/request.c`, `types/player.c`, `server/main.c`, `types/{spell,skill,rod,wand,bow,arrow}.c`, `include/{spellist,skillist}.h`.

| STATS id | Type | Meaning |
|---|---|---|
| **36** | f32 | seconds from this packet until the next action is possible; always a multiple of 0.125 |
| 19 | f64 | seconds per melee swing |
| 39 | f32 | seconds per shot of the readied ranged weapon, or cast time of the readied spell; 0 without either, and also 0 for rods, wands, throwing or a bow without ammunition |
| 17 | f64 | movement speed; nothing to do with the cooldown |

There is no other cooldown entry: no skill delay, no per-spell time, no total.

- **When**: in the STATS of the same tick in which the action happened, also if the value is the same as last time. **Never sent when it runs out**, and there is no 0 for "ready". Ready = the time has passed.
- At login nothing is sent for 36: treat a missing value as ready, and reset it on every login.
- Do not restart the timer when another STATS packet arrives without entry 36. Because an equal value can come twice, **react to the entry's arrival, not to a changed number**.

**What starts it**

| Action | Ticks (÷ 8 = seconds) |
|---|---|
| Melee swing at a target in reach | weapon speed, as STATS 19, rounded down to whole ticks |
| Spell | the spell's time + 1. Most are 9 (1.125 s); protection spells 101 (12.6 s); others lie between |
| Cast that fails after the checks (no mana, no target, level too low) | 1 (0.125 s) |
| Bow, crossbow, sling | bow + arrow, as STATS 39. The plain ones take 4 to 8 |
| Throwing | the weapon's delay + 1 |
| Rod, horn, wand | the item's delay + 3: wand 15, rods 38 and 48, horn 43. Also after a failed cast; 3 if empty or too hard to use |
| Usable skill (find traps, remove traps, construction, inscription) | 0: nothing is sent |
| Bow without ammunition or against a wall | 0: nothing is sent |

**What it blocks**

| Blocked | Not blocked, and does not start it |
|---|---|
| melee swings; FIRE of any kind: spells, shots, throwing, rods, skills | walking, applying items (potions, food, **scrolls**), changing equipment, talking, commands |

- A FIRE that comes too early is **dropped, not queued**. With an id the player is told "You are still recovering."; with id 0 nothing is said. Messages: play.md section 8.
- Melee continues by itself when the time is over. In combat the timer therefore restarts all the time, and a spell must catch the gap. A client may hold one press and send it when ready; whether to do so: [OBS].
- **Count down** from arrival: ready at now + value × 1000. The network delay makes the client a little late, which is safe. The total for a ring is the value itself.
- A short, unannounced pause exists besides this: successful healing and cure spells also hold the caster for about 3 ticks. **[seen on a local server]** Now and then a heal was still refused 1.4 s after a cooldown of 1.125 s, the second time without a word. The cause is not known; ticks that take longer than 125 ms would explain it. Paralysis likewise holds back all commands; the server keeps them and runs them afterwards. During paralysis, do not send repeated presses.

## 5. Spells and skills on buttons

- The timer is shared, so **grey out every spell, skill, rod and ranged slot together**. Do not grey out potions, food, scrolls or equipment.
- Item type 29 is a spell, 43 a skill. A spell's extra data is mana cost, path, flags and description (world.md section 8). **The cast time is not on the wire**; do not promise it in a tooltip. For the readied spell STATS 39 has it, without the extra tick of 0.125 s.
- Which slot started the timer is not told. The client may remember its last FIRE and mark that slot; if a melee swing came first, the mark is wrong. [inf]
- Mana is a second reason for a dead button: compare the cost, **after** the factors of the path (spells.md), with STATS 3. The server resends the costs when the wizardry level changes.
- A buff cannot be matched to its spell by id: the key has only the effect's object id. Name and face are the same as the spell item's, which is enough for a mark on the button. [inf]
- Recasting an active buff keeps the key and sends the new time.

## 6. Verified, inferred, unknown

- **Read in the source**: layout, limits, order of sending, keys, names, texts, start and effect of the cooldown.
- **Calculated from source and content**: all durations. A content release can change them, so never put them in the client.
- **Inferred**: everything marked, the test commands that the introduction does not name, and the saving of effect time.
- **Unknown**: behaviour under real delay and packet timing; how the desktop client sorts, colours or warns (not looked at, on purpose).
