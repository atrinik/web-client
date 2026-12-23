# Atrinik Classic wire facts: spells, skills, firing, quick slots (protocol 1085)

Facts-only note for a clean-room client. Nothing under `client/` was opened; no server was contacted. Read at server commit `07283a9fc`; content `b9657299a` (its spell and skill archetypes equal those of the installed release 1.40.0). Extends [play.md](play.md) sections 3 and 8, [effects.md](effects.md) sections 4 and 5, [equipment.md](equipment.md), [world.md](world.md) section 8.

**Confidence.** Unmarked = read in the source or content. **[inf]** = inferred. **[OBS]** = needs a running server. Texts are DRAWINFO type 2, white, unless noted. 1 tick = 125 ms.

**In short**
- Spells and skills are inventory items (types 29 and 43). FIRE with their id works at once; nothing has to be readied.
- **A selected, visible target beats the direction** for bolts, bullets, cones, arrows and throws. Direction counts only without a target.
- A spell's needed level, damage, duration, range and cast time are **not on the wire**. The cost is, but without the path bonus.
- One quick slot belongs to one item. The server says nothing when a slot becomes empty.
- A FIRE sent too early is lost. In melee the next swing starts the timer again in the very tick it runs out.
- A new character has all 17 skills and **no** spell.
## 1. Spell items
Sources: `socket/item.c`, `include/{spells,spellist}.h`, `server/spell_util.c`, `socket/request.c`, `libatrinik/common.h`.

| Field | Content |
|---|---|
| type, subtype | 29, 0 |
| quality | 255 (never identified), so condition, level and skill id are absent. One made with `/create` is identified: then they come, level and skill id 0 |
| name, face | spell name in lower case; face `icon_NAME` |
| flags | 1 = readied in slot 113 |
| cost u16 | mana at your wizardry level, **without** path bonus or malus |
| path u32 | exactly one bit, list below |
| spell flags u32 | below |
| text cstr | description; at most 255 bytes, may be empty |

**Spell flags**: 1 allowed in towns (no-harm areas), 2 direction, 4 self, 8 friend, 16 enemy. Combinations that occur:

| Value | Spells | Needs |
|---|---|---|
| 2 | bolts, bullets, cones, swarms, destruction | target or facing; destruction neither |
| 3 | probe; and the ones that aim at nothing: party heal, rain of healing, transform wealth, word of recall, recharge, consecrate, create food | nothing, but probe is aimed |
| 5 | strength self, identify, remove depletion | nothing; always yourself |
| 13 | healing, cures, protections, remove curse and damnation | friend as target, else yourself |
| 16 | finger of death, magic missile | an enemy as target |
| 4 | town portal | does nothing |

Bolt, cone, ball or swarm is **not told**; only name and text hint at it. **Paths**: bit 0 protection, 1 fire, 2 frost, 3 electricity, 4 missiles, 5 self, 6 summoning, 7 abjuration, 8 restoration, 9 detonation, 10 mind, 11 creation, 12 teleportation, 13 information, 14 transmutation, 15 transference, 16 turning, 17 wounding, 18 death, 19 light. Names in this order also in `settings.zz`. This confirms play.md's [inf].

- STATS 40 attuned: mana × 0.8, damage × 1.25. 41 repelled: mana × 1.25, damage × 0.7. 42 denied: cannot be cast. Attuned and repelled together: multiply both. **Real cost = sent cost × factor, rounded down.** The server compares the real cost with your mana, so a button must do so too.
- Denied and mana count only for your own casts, not for wands, rods, scrolls and potions. No content item denies a path; about ten rings and amulets attune or repel.
- Base cost: B × (1 + level ÷ G), rounded down; G = "growth" in section 7, "-" = constant. Level = wizardry spells skill.
- **Resend**: ITEM_UPDATE bit 1024 for every spell when the wizardry level changes, also once after login. Path changes send only STATS 40..42 and texts such as "You feel your magical powers attuned towards the path of Fire." (gains and new handicaps white, ends grey).
- Damage: base × (0.75 + level ÷ 4) × path × Power bonus; a hit does 80 to 100 % of it. STATS 37 has the full value, 39 the cast time, **for the readied spell only**.
## 2. Casting
Sources: `socket/request.c`, `server/object_methods.c`, `server/spell_util.c`, `server/spell_effect.c`, `types/spell.c`, `types/common/projectile*.c`, `types/monster.c`.

FIRE: u8 direction, u32 id, u32 epoch. No target field, combat state or facing: the server uses its own selection. Combat mode need not be on. The effect is immediate; the wait comes **after** it.

1. Direction 0 with a visible target other than yourself = toward it; without one = your facing. The player turns that way. Confusion makes the direction random.
2. **Any direction**: if a visible target is selected, projectiles, cones and disease spells start toward the target, also up or down; a friendly target too. Swarms spread around the direction, but each part flies to the target. So for "shoot that way", clear the target first; for "shoot my target", send 0.
3. Only magic missile keeps following the target. Others fly straight on. Projectiles and cones pass friends without harm.

| Target | Self only (5) | Self or friend (13) | Enemy (16) | Direction (2, 3) |
|---|---|---|---|---|
| none | yourself | yourself | "You can't cast that spell on yourself!" | facing |
| friend, or neutral NPC | yourself, * | the friend | "You can't cast that spell on X!" | toward it |
| enemy | yourself, * | yourself, * | the enemy | toward it |

\* also "You auto-target yourself with this spell!" So a heal with an enemy selected heals you. With COMBAT force on, NPCs count as enemies, so a heal then goes to you as well.

- **Range** is checked for flags 8 and 16 only: heals and protections 3, cures 4, curse spells 2, finger of death 5, magic missile 9 tiles (the larger of dx, dy, level difference). "Your target is out of range!" costs nothing. **Line of sight**: a solid thing between you and such a target = no cast, **no text**.
- Bolts and bullets fly about 7 to 12 tiles **[inf]**, bolts further with level; cones reach about 6.
- A failed cast costs no mana and sends STATS 36 = 0.125. A larger value means it worked, so 36 is the only success signal. Useless healing still costs mana; a cure without its illness does not.
### Refusals
| Text | When |
|---|---|
| "You don't have that spell or skill." / "You have nothing readied to fire." / "You lack the skill to use that." / "You are still recovering." | before the cast; together at most one per second, and one per running cooldown; no STATS 36 |
| "Your wizardry spells skill is too low to use X." | cast or ready; the spell stays in the list |
| "It is denied for you to cast that spell." / "You don't have enough mana." | own casts |
| "Powerful countermagic cancels all spellcasting here!" / "...all harmful magic here!" | map without magic / town, spells without flag 1 |
| "Something blocks your spellcasting." / "Something blocks the magic of your X." / "There is too much magic in motion to cast that spell." | tile without magic / the same for a device / server limit |
| "You need to be in a party to cast this spell." / "You need to mark an object to cast this spell." / "You can only cast this spell on wealth objects." / "You don't see a way to transform X." | party heal / the rest transform wealth |
| red "You need to mark the wand you want to recharge." / red "The X cannot be recharged." | recharge |
| "You can't reach anything unidentified in your inventory." / "No one caught anything!" / "You are not standing over an altar!" | identify, diseases, consecrate |

Successes: "The spell heals you for N hp!" ("X" for others; the other player: "Y casts minor healing on you healing N hp!"), "Your protection to fire grows.", "You recast the spell while in effect.", "You don't grow stronger but the spell is refreshed." Attack spells say nothing except the combat log.
### Learning and forgetting
Sources: `types/book_spell.c`, content `maps/python/Merchant.py`.
- **Spell sellers** (dialogue): Feldain Goodwin in Brynknot sells the three first spells, five sellers in one tower the others marked S. They show the needed level in green or red, but sell below it too. **Quest** Lost Memories gives cause light wounds and minor healing.
- **Spellbooks** (type 85, ITEM_APPLY): "You succeed in learning X." Refusals: "You already know that spell.", "You need to be level N in wizardry spells to learn this spell.", "Try as hard as you might, you can't quite make sense out of the symbols..." (literacy more than 15 below), "You are unable to read while blind." On an identified book the ITEM level is the spell's level.
- Cursed books: red "The X was cursed!" and a bad effect; a damned one may burn a known spell: red "The wild magic burns the spell X out of your mind!" Reading while confused also misfires, in red.
- Learned = an ordinary ITEM record for the new spell; forgotten = ITEM_DELETE. No other way to forget; death takes none. Spells cannot be dropped.
## 3. Skills
Sources: `include/{skills,skillist}.h`, `server/{skills,skill_util,exp,rune}.c`, `skills/*.c`, `socket/item.c`.
- Item type 43, quality 255. Extra: u8 level, i64 **total** experience, cstr text. The server has **no categories**; group them yourself.
- **Progress**: table T from `settings.zz`, as for the character: (exp − T[level]) ÷ (T[level+1] − T[level]). Maximum level 115; there is no bar then. **Construction and meditation have level 0** and never gain. Show no bar.
- Gain: "You got N exp in skill S.", then ITEM_UPDATE bit 1024 for that skill. One gain gives at most a quarter of the present level. Level: red "You are now level N in the skill S.", loss "-You are now level N in the skill S.", with sound `event01.ogg` and an effect on the map. Loss: "You lost N exp in skill S."
- Character experience = sum of the skills, traps at a fifth; literacy, inscription, construction and meditation do not count.
- ITEM_APPLY on a skill only **readies** it in slot 113 (and takes the bow out). FIRE uses it.

| Skill (archetype `skill_` + name) | Use |
|---|---|
| find traps | **FIRE**, no aim: your tile and the 8 around. "You spot a X (lvl N)!", "You detect trap signs!", "You can't detect any trap here." |
| remove traps | **FIRE**, no aim, one known trap. "You successfully remove the X (lvl N)!", "You fail to remove...", "In fact, you set it off!", "There is no trap to remove nearby." |
| construction | **FIRE** with a direction, on the next tile. Needs a worn skill item: builder (plus marked raw material and a destroyer carried) or destroyer. "You need to apply a skill item to use this skill." and others |
| inscription | FIRE only prints how to write; use the pen |
| all others | by themselves: weapon skills and unarmed in melee; archery and throwing when firing; wizardry spells for spells and scrolls; magic devices for wands, rods, horns, potions; literacy when reading a new book; meditation (HP and mana return faster the longer you are out of combat) |

FIRE on any other skill: "This skill is not usable in this way." Opening a trapped chest tries both trap skills by itself. In the server but without archetype, so no player has them: alchemy, bargaining, karate, two-hand mastery, polearm mastery. **Skill item** (type 52): construction builder (subtype 2), construction destroyer (1), writing pen. Worn in slot 116 by ITEM_APPLY; only construction looks at it. The pen opens the writer instead.
## 4. The cooldown: additions to effects.md
Sources: `socket/request.c`, `types/player.c`, `server/main.c`.
- Values, starts and what is blocked: effects.md section 4, confirmed. **No per-item, per-spell or per-skill cooldown.** Rods have charges instead.
- Too early: dropped. With an id "You are still recovering.", once per running cooldown; with id 0 silent. A dropped FIRE costs nothing and does not prolong the timer, so trying again is harmless.
- **Keeping one press is possible**: send it when ready. Without melee: at arrival + value; a late one loses nothing.
- **In melee that is too late.** In each tick the server first runs the waiting commands, then swings if the timer is over. The FIRE must be there at the start of the ready tick; one that arrives after the swing waits for the next one. Aim at arrival + value − round trip, and repeat about every 100 ms, a few times, until STATS 36 or 3 answers **[inf]**. Or send COMBAT 0 first, cast, then turn it on again **[inf]**. A hit on the player turns it on again and makes the attacker the target (`server/attack.c`, `attack_player_retarget`): answer that TARGET by choosing the old target, then another COMBAT 0.
- Keep only the last press; drop it on a target change or death. During paralysis and for about 3 ticks after a heal the server **does** queue commands. Repeats of a spell then run in one tick: the first starts the cooldown, the others are refused.
- CLEAR for FIRE cancels waiting shots with **id 0 only**; casts by id cannot be called back except with the empty CLEAR.
## 5. Quick slots
Sources: `socket/item.c`, `server/object.c`, `loaders/object.l`, `include/player.h`, content `PostOffice.py`, `auctions/clerk.py`.
- **32 slots.** The number is stored **in the item**, saved with the character. S2C 0-based, once at login if any is set; C2S 1-based. Never sent again, no answer.
- Ids are new at each login: the login packet has the new ones. Never store ids; an own store would need name and type. Two packets for the same login slot: let the last win **[inf]**.
- **One item, one slot**: setting it elsewhere moves it. Setting a slot frees it from its old item. **No type limit**: anything directly in your inventory. An id not found there (in a container, on the ground) **still empties the slot**.

| Event | Server's slot |
|---|---|
| Part of a stack used, dropped or shot; stack grows; worn or taken off | stays, same id; also through death and map changes |
| Last one used, dropped, put into a container, sold | gone. Taking it back, or getting a new stack, does not restore it |
| Merged into another stack | gone with the id that vanishes (ITEM_DELETE); the remaining stack keeps its own slot |
| One taken off a stack to be worn (not stackable when worn) | both parts carry the number; at the next login the slot comes twice **[inf]**. Set it again |

- So on ITEM_DELETE, or an ITEM record elsewhere: empty the slot. To refill it, the client must find the same type and name and send QUICKSLOT with the new id.
- An item in a slot cannot be **posted or auctioned**: "You must first remove that item from your quickslots." Clear slots on the server, not only on screen.
## 6. Using things from a slot
Sources: `types/{wand,rod,bow,arrow,scroll,potion}.c`, `types/common/apply.c`, `server/item.c`.

| Item | Press | Aim | Replies |
|---|---|---|---|
| Spell 29, usable skill 43 | FIRE id | section 2 | |
| Wand 109, rod or horn 3 | ITEM_APPLY once (readies, slot 113), then FIRE id | as its spell | "The X says poof." (empty wand), "The X whines for a while, but nothing happens." (empty rod), "The X is impossible to handle for you." (rod level over wizardry + 10), "The X is broken." |
| Bow, crossbow, sling 14 | the same, with matching ammunition or quiver applied (slot 100) | target or direction | "You have no arrows left." (or "crossbow bolts", "sling stones"), "Something is in the way." (wall on the next tile) |
| Thrown weapon 13 | ITEM_APPLY (slot **113**), then FIRE id; each throw takes one from the stack | same | "You can't throw X.", "The X sticks to your hand!", "The gods won't let you throw that." |
| Arrows, bolts 13 | ITEM_APPLY (slot 100) | | |
| Scroll 111 | ITEM_APPLY | selected target, else facing | "The scroll of X turns to dust.", then the spell. **Used up even if the cast is refused** |
| Potion 5 | ITEM_APPLY | spell potions: self spells yourself, others as scroll | |

- FIRE with the id of a wand, rod, bow or thrown weapon that is **not** in slot 113: "You don't have that spell or skill." So "ready and fire" = ITEM_APPLY and FIRE in one go; they run in order. ITEM_APPLY on a readied item takes it off: look at flag 1 first. Alternative for casters: FIRE by id leaves slot 113 alone, so a bow stays ready while spells are cast from slots.
- Rods, wands and scrolls cast at **their own** level, "(lvl N)" in the name; no mana, no needed level except for rods. Charges: only EXAMINE of an identified wand: "It has N charges left." Rods never tell; light ones have 3 to 6, heavy 6 to 12, one back in about 3 s **[inf]**; horns have no limit.
- An identified wand, rod or scroll is called "wand of magic bullet (lvl 5)"; its spell flags are not on the wire. To know whether it is aimed, match the name with a known spell or a list of your own.
## 7. All spells and skills
52 spells in the server, 17 skills (section 3). Archetype = `spell_` + name with `_`. Cost = base / growth. Wait = seconds of STATS 36. Get: S seller and book, B book only. Needs: T target or direction, E enemy, F friend or self, S self, - nothing.

| Spell | Path | Lvl | Cost | Wait | Needs | Get | Does |
|---|---|---|---|---|---|---|---|
| magic bullet; cause light wounds | missiles; wounding | 1 | 4/9 | 1.125 | T | S | single projectile |
| minor healing | restoration | 1 | 4/- | 1.125 | F | S | small heal |
| strength self | self | 1 | 5/- | 1.125 | S | B | Str +1, recast up to +2 |
| probe | information | 1 | 2/- | 1.125 | T | B | ball that tells about a monster |
| cure confusion | restoration | 1 | 5/- | 1.125 | F | B | ends confusion |
| greater healing | restoration | 10 | 6/- | 1.125 | F | B | bigger heal |
| firestorm; icestorm | fire; frost | 15 | 5/9 | 1.125 | T | S | cone |
| cure poison; cure disease | restoration | 15 | 5/- | 1.125 | F | B | cures; disease may resist |
| transform wealth | transmutation | 15 | 18/- | 5.125 | - | S | turns marked copper or silver into better coins, for a fee |
| firebolt; frostbolt | fire; frost | 20 | 5/9 | 1.125 | T | S | piercing line |
| lightning | electricity | 20 | 5/9 | 1.125 | T | S | line that bounces off walls |
| finger of death | death | 20 | 7/15 | 1.625 | E | B | direct hit; not on undead |
| rain of healing | restoration | 20 | 6/- | 2.375 | - | B | heals friends beside you, not you |
| party heal | restoration | 20 | 6/- | 2.125 | - | B | heals party members on the map, and you |
| forked lightning | electricity | 25 | 5/9 | 1.125 | T | S | lightning that branches |
| meteor; asteroid | fire; frost | 30 | 5/8 | 4.125 | T | S | ball that bursts into fire or ice |
| destruction | wounding | 30 | 20/24 | 2.625 | - | S | hits all enemies around you |
| protection from cold, fire, electricity, poison (4) | protection | 30 | 22/- | 12.625 | F | B | raises one protection for a time |
| holy word | turning | 35 | 6/9 | 1.625 | T | B | cone, harms undead only |
| magic missile | missiles | 40 | 3/9 | 1.125 | E | S | projectile that follows |
| restoration | restoration | 40 | 10/- | 1.625 | F | B | heals, and cures poison, confusion, disease |
| bullet storm (3); bullet swarm (5) | missiles | 50; 65 | 4/9; 5/9 | 10.875 | T | S | that many bullets |
| meteor swarm; frost nova | fire; frost | 70 | 5/6 | 5.375 | T | S | 3 meteors; 3 asteroids |

**Not obtainable as a spell in the content** (19; `/create` only). Level, cost, wait, flags:
- identify 1, 5/-, 1.125, 5 and recharge 16, 50/-, 12.625, 3 (scrolls of both exist); remove depletion 1, 5/-, 1.125, 5; remove curse and remove damnation 1, 5/-, 1.125, 13; word of recall 12, 5/-, 3.125, 3 (takes you to your bed after a delay); create food 1, 30/-, 1.125, 3; consecrate 1, 10/-, 8.875, 3; negative energy bolt 1, 5/9, 1.125, 2; cause cold 10/7, flu 12/7 (6.375), leprosy 14/7, smallpox 16/7, pneumonic plague 18/7 (7.375), all level 1, flags 2, hit the first creature within about 5 tiles.
- Paths: identify information; recharge and consecrate transmutation; remove depletion restoration; curse spells turning; recall teleportation; food creation; negative energy bolt and diseases death.
- **Do nothing** (a sound, no text, no mana, 0.125 s): confuse, summon golem, town portal, create bomb, poison fog.
## 8. Testing on a local server
Every character is an operator there (world.md). There is no `/learn`. Sources: content `maps/python/commands/{create,addexp}.py`. All **[inf]** until run. Also `/tgm` (no mana check, no damage), `/create constr_build` and `constr_remove`.

| Command | Expect |
|---|---|
| `/create spell_magic_bullet`, then FIRE with its id | ITEM type 29, flags 2, path 16; cost 4; STATS 36 = 1.125. Twice = two items: avoid |
| `/addexp NAME wizardry spells 20 levels` | texts, skill ITEM_UPDATE, costs of all spells again. NAME with a space in quotes |
| `/create spell_minor_healing`, with no target, an enemy, a player; `spell_finger_of_death` without a target | you; you and "auto-target"; the player; "You can't cast that spell on yourself!" |
| `/create spell_firestorm`, FIRE away from a selected kobold (`/create 1 kobold`) | the cone goes to the kobold |
| `/create ring_generic of ring_ice`, wear it | STATS 40 = 4; frost costs less, sent cost unchanged |
| `/create wand sp 13 food 20 level 5` / `/create rod_light sp 13 level 5` | wand or rod of magic bullet; `sp` = place in the server's list (2 minor healing, 13 magic bullet, 47 firebolt) |
| `/create 5 scroll_generic of scroll_identify`; `/create t_dagger nrof 10`; `/create bow_short` | section 6 |
| QUICKSLOT 1 = item; drop it; take it back; log in again | slot 1 missing |
## 9. Corrections, and what is open
- play.md 3: an unknown id in QUICKSLOT is not ignored as a whole: the slot is emptied. effects.md 5: compare mana with the cost **after** the path factor.
- play.md 8: a direction other than 0 does **not** override a selected target. Id 0 fires slot 113 only; the "throwing ammunition" case cannot occur, thrown weapons are in 113. "You can't fire that at yourself!" cannot occur for players: direction 0 becomes the facing.
- world.md 8: CLEAR for FIRE cancels only shots with id 0.
- Tried: COMBAT 0, wait for its TARGET, FIRE when the timer is over, COMBAT 1 at once: one FIRE per press, also with 240 ms more delay. Aiming ahead of the swing instead depends on knowing the delay.
- **[OBS]**: duplicate login slots; real ranges on screen; how the desktop client groups skills or marks unaffordable spells (not looked at, on purpose).
