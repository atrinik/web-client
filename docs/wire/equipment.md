# Atrinik Classic wire facts: worn equipment (protocol 1085)

Facts-only note for a clean-room client. Nothing under `client/` was opened. Read at server commit `07283a9fc` with the content installed under `server/runtime/content`. It was written from the sources alone. The agent that wrote the client then ran most of the commands of section 6 on a local server with a new character: each item went into the slot named here, throwing daggers into 113, a talisman into none; one ring alone was the left one, and with two on, taking off the left one first replaced it. Unmarked = read in server or content source; **[inf]** = inferred; **[OBS]** = the server does not decide it. Extends play.md sections 3 and 4.

**In short**
- STATS 100..116 gives 17 slots; the order in play.md is **correct**. The server fills them from the worn flags; a client never chooses a slot.
- Equip, take off and swap are all ITEM_APPLY with the item's id. A taken slot is swapped automatically. There is no cost in time and no cooldown.
- The flag change (ITEM_UPDATE) comes first; the slot numbers follow in the STATS at the end of the tick.
- Nothing structured about armour, damage or bonuses is on the wire. Only EXAMINE text has them.

## 1. The slots
Sources: `libatrinik/socket.h`, `server/living.c`, `socket/request.c`, `include/object.h`.

| STATS | Slot | Item type (u8 in ITEM) and condition |
|---|---|---|
| 100 | ammunition | 13 not made for throwing; or 122 with subtype 3 (quiver) and a kind of ammunition set |
| 101 | amulet | 39 |
| 102 | weapon | 15 |
| 103 | shield | 33 |
| 104 | gauntlets | 100 |
| 105 | right ring | 70, the second one found |
| 106, 107, 108 | helm, body armour, belt | 34, 16, 113 |
| 109, 110 | trousers, boots | 35, 99 |
| 111, 112 | cloak, bracers | 87, 104 |
| 113 | ranged weapon | 14 bow (also crossbow, sling), 3 rod or horn, 109 wand, 29 spell, 43 skill, 13 made for throwing |
| 114 | light | 74 |
| 115 | left ring | 70, the first one found |
| 116 | skill item | 52, except the writing pen: applying it opens the writing window and wears nothing |

- Subtypes matter only for the quiver. **The wire does not tell a throwing weapon from an arrow** (both type 13): learn it from the slot it lands in.
- Slot 113 holds **one** thing: readying a spell removes the bow, and so on. A bow and its ammunition (100) go together. Melee weapon (102) and ranged weapon (113) are worn side by side.
- FIRE with a spell's or skill's id does not need slot 113 and does not change it. Rods, wands, bows and throwing weapons must be in 113 to be fired.
- A mismatch of bow and ammunition is not refused when readying; the bow then finds no ammunition.
- A readied stack of arrows or throwing weapons is one slot entry with the whole stack. When the last one is used, the item is deleted and the slot becomes 0.
- FIRE id 0 with "readied throwing ammunition" (play.md section 8) is in practice slot 113: throwing weapons never reach slot 100.

**Worn flag (1) but in no slot**

- 45 talisman (trinket): worn, gives its bonuses, **any number at once**. Needs its own place in the client: [OBS]
- 122 other containers: flag 1 = readied, several possible.
- Effects (types 105, 114 and other effect types): hide them, see effects.md.
- A second worn light: rare; the slot names the brighter one.
- A spell or skill has flag 1 only while it is in slot 113.

## 2. When the slots are sent
- Compared once per tick; only slots whose id changed are sent, u32, 0 = empty. In the packet they come after the other stats and the protections, only gender follows.
- **Login and relogin**: PLAYER, ITEM (flags included), then STATS at the end of the tick. **Empty slots are not sent at login** (the server's memory starts at 0): reset all 17 to 0 on every login. Item ids are new after each login **[inf]**; ring sides stay the same, as the inventory order is kept.

| Event | Order |
|---|---|
| Equip | [stack split, below]; DRAWINFO; ITEM_UPDATE flags with 1; STATS with the slot |
| Take off | ITEM_UPDATE flags without 1; DRAWINFO; [merge, below]; STATS |
| Swap | old: ITEM_UPDATE, text; new: text, ITEM_UPDATE; then **one** STATS with only the final state |
| Drop or put away | as take off, then ITEM_DELETE or the move |
| Destroyed, burnt out, last arrow | ITEM_DELETE; STATS with 0 |
| Death | nothing is taken off or lost, no slot changes. Exception: a worn "lifesaving" item is destroyed instead of dying |

- **Split**: equipping one from a stack that is not marked stackable (and any light) takes 1 off: ITEM_UPDATE count on the old id, ITEM with a **new id** (placed first), then the flag on the new id. Follow the slot, not the id you clicked.
- **Merge**: arrows and throwing weapons taken off may join an equal stack: ITEM_UPDATE count there, ITEM_DELETE of the id taken off.
- Between ITEM_DELETE and STATS a slot can briefly name an id you no longer have: draw it empty. After a swap the old slot id can briefly lack flag 1. **[inf]** from the order.
- At the end of a tick a slot always names an item directly in the inventory with the worn flag. Two rare exceptions: an item with the invisible flag is not in ITEM (none among the wearable basic types; made items not checked), and a third worn ring loses its flag on the server without an ITEM_UPDATE.
- So: flag 1 says "worn", the slot says where. Prefer the slot for the picture, the flag for the list. [OBS]

## 3. Rings
- Left and right are not stored. At each recalculation the first worn ring in inventory order (newest received first) is **left (115)**, the next is **right (105)**. One ring alone is always left.
- A client cannot choose. Taking off the left ring moves the other from right to left. Putting on a second ring that lies earlier in the inventory pushes the first one from left to right. Expect both slots to change at once.
- Both full: the ring on the **right** is taken off, the left one kept; then sides are assigned anew. To replace the left ring, first take it off with ITEM_APPLY, then apply the new one.
- If the right ring is cursed, the third ring is refused, even if the left one is not cursed.

## 4. Applying
Sources: `server/apply.c`, `types/common/apply.c`, `types/light_apply.c`, `types/container.c`, `types/player.c`.

| Condition | Result (white DRAWINFO unless noted) |
|---|---|
| Unpaid, not worn | refused: "You should pay for it first." |
| Needed level above yours | refused: "The item's level is too high to apply." Compares with the level **in the item's skill** if it has one, else the character level. **Also blocks taking off** with ITEM_APPLY (after losing levels); dropping or swapping still works |
| Quest item | "You feel you should turn it in first..." |
| On the ground or in a container | "You must get it first!" (a light on the ground is lit instead) |
| Worn, cursed or damned | "No matter how hard you try, you just can't remove it!" Same for dropping, putting away and swapping. Only lifting the curse helps. The thrower's text: "The X sticks to your hand!" |
| Spell above the wizardry level | "Your wizardry spells skill is too low to use X." |
| Body or race | "You can't use X." Never happens to players: all 8 races may use weapons and armour |
| Item or map script | may stop it, with any text or none |

- **Not** checked: combat, action timer, condition 0, being unidentified, item power, strength. Every character owns all skills, so a missing skill does not occur.
- **The old item goes off before the last checks**: a spell that is refused for its level still empties slot 113.
- Success texts: "You wear X.", "You wield X.", "You ready X.", "You apply X." (lights, skill items) and "You unwear / unwield / unready / unapply X.". A bow adds "You will now fire R with X." Then lines about changed protections and stats may follow. Do not parse them.
- **Cursed items** can be put on without warning: afterwards "Oops, it feels deadly cold!" An unidentified item shows its cursed or damned flag only while worn. Permanently cursed items become cursed again each time they are put on or taken off.
- **Two-handed and shield**: no refusal and no swap. Both stay worn, with flag and slot, but **the shield gives nothing** while a two-handed item is in slot 102 or 113. No text says so. Two-handed = ITEM flag 256. Nearly every bow is two-handed, so a readied bow switches the shield off even in melee. A client may grey the shield. [OBS]
- **Time**: applying costs no movement and does not start STATS 36.
- **Paralysis**: like all commands, held until it ends.
- **Lights**: applying lights and wears it in one step ("You light the X.", "You apply X."); again puts it out and off. A lit light in the inventory that is not worn is just put on. A burnt-out lamp stays worn and dark; a torch is replaced by a new, unworn item, slot 0. A cursed light goes out but stays on.
- **Quiver**: 1st apply = readied (slot 100), 2nd = opens, 3rd = closes and is off the slot.
- **Item power**: worn items add up; more than 1 per character level gives "You feel the combined power of your equipped items begin gnawing on your soul!" and now and then harm. Not refused.
- **Condition** scales positive protections, attack types and weapon damage. Quality does not count by itself. The server code read here never lowers condition; whether anything else does is unknown.

## 5. Comparing items
- On the wire per item: type, subtype, quality, condition, needed level, skill id, weight, flags, and "+N" in the name. Unidentified: quality 255 and nothing after it.
- Wearing sends flags only: name and quality are not sent again, although the server now knows more for its texts.
- **No** armour, damage, speed, protection or bonus fields. The effect of worn items as a whole is in STATS (armour, damage, protections, maxima): a client can show the difference after a swap, not before it.
- **EXAMINE** answers with DRAWINFO type 2 lines without the item's id. First line: "That is NAME (status) (part) (part)...". Bonuses are listed only if the item is identified or **has been worn once**; else the name with " (unidentified)".
- Parts appear only when not 0, for example: `(speed cap 1.20)`, `(delay+0.6s)`, `(range+4)`, `(wc+4)` attack class, `(dam+4)`, `(ac+3)` armour, `(2.00 sec)` per swing, `(Str+1)`, `(hp reg.+0.4)`, `(sustenance+1)`, `(speed+1)`, `(block+1)`, `(absorb+3%)`, `(stealth)`, `(slay X)`, `(Attacks: slash +100%)`, `(Protections: impact +5%, ...)`, spell paths, `(hp+10)`, `(mana+10)`, `(item power+2)`.
- The numbers are the bare item: **without** its "+N", condition or your level. Lines after it, if identified: "It needs a level of N in SKILL to use.", "Qua: N Con: M.", material, weight.
- Rings, amulets and talismans show the parts only if they have a title ("of ..."). Lights, skill items and spells never show them.
- A tooltip from this text is possible but fragile: ask once, match the next "That is " line. **[inf]** Texts are not a contract.

## 6. Test commands (derived from script and content; the introduction says what was run)
Send as PLAYER_CMD on the local server; items land identified in the inventory. Then ITEM_APPLY. All are free of a level need.

| Slot | Command |
|---|---|
| 100 | `/create arrow nrof 50`; `/create quiver` |
| 101 | `/create amulet_generic title "of Testing" str 1` |
| 102 | `/create shortsword`; two-handed: `/create shortsword two_handed 1` (real two-handed weapons need level 10 or more) |
| 103, 104, 106 | `/create buckler`; `/create gloves` or `gauntlets_leather`; `/create helm_leather` |
| 105 + 115 | `/create 2 ring_generic title "of Testing" str 1` (two single rings); a third: `/create ring_generic title "of Three" con 1` |
| 107, 108, 109 | `/create leather_armour`; `/create girdle`; `/create pants_blue` |
| 110, 111, 112 | `/create sandals` or `low_boots`; `/create cape` or `robe`; `/create bracers_ac` |
| 113 | `/create bow_short`; throwing: `/create t_dagger nrof 10`; `/create rod_light`, `/create wand` (no spell in them: for the slot only, do not fire) |
| 114, 116 | `/create torch` or `mithril_lamp` (never burns out); `/create constr_build` |
| none | `/create talisman_generic title "of Testing" str 1` |

Refusals: `/create gloves cursed 1` (sticks; to get rid of it use a throwaway character), `/create gloves item_level 50`, `/create shortsword item_condition 0` (wearable). New characters start with padded armour, sandals and trousers or a skirt, worn.

## 7. Verified, inferred, unknown
- **Read in the source**: slot order and types, sending order, ring rule, refusals, texts, two-handed rule, EXAMINE contents. **Inferred**: what is marked, and the test commands that were not run.
- **Unknown**: whether maps or scripts lower condition or often block applying; real packet timing; how the desktop client shows any of this (not looked at, on purpose).
