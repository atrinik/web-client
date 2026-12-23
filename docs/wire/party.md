# Atrinik Classic wire facts: parties (protocol 1085)

Facts-only note for a clean-room client. Nothing under `client/` was read; no server was contacted. Read at server commit `07283a9fc`, content release 1.40.0. Conventions: [play.md](play.md), [world.md](world.md).

**Confidence.** Unmarked = read in the source or content. **[inf]** = inferred. **[OBS]** = needs a running server.

**In short**
- No invitations: a player joins by exact name, with a password if one is set. Any player may form, join and list.
- A party exists only in server memory. Any logout, lost link or takeover leaves it; death does not.
- No packet carries the leader (except LIST), the loot mode, or "a member joined".
- "Update" comes about 8 times a second **for each member**, changed or not.
- A party name can act as **markup** inside chat text.

## 1. PARTY S2C (command 20): u8 kind, then
Sources: `server/party.c`, `include/party.h`, `commands/player/party.c`, `socket/server.c`, `socket/lowlevel.c`.

| Kind | Rest | Sent to | When |
|---|---|---|---|
| 1 list | repeated to the end: party cstr, leader cstr | asker | `/party list`. Newest party first. No parties: only the kind byte |
| 2 who | repeated to the end: member cstr, u8 HP, u8 mana | asker | `/party who`. Newest member first, you included; no leader mark |
| 3 joined | party cstr | you | after forming **and** after joining |
| 4 password wanted | party cstr | you | join without a password when one is set |
| 5 left | none | you | you left or were kicked. The kind does not say which |
| 6 update | member cstr, u8 HP, u8 mana | every member, the subject too | every server pass, see below |
| 7 member gone | member cstr | the remaining members | someone left, was kicked, or went offline |

- **HP and mana** are whole percentages, always 1..100: rounded down, then forced up to 1 and down to 100. 0 never occurs, also at 0 HP; above-maximum values show 100. There is no grace value, though the help mentions a grace bar.
- **Update rate.** The server means to send changes only, but never stores the value it sent. So every pass (125 ms by default) sends one packet per member to every member: with N members each client gets about 8 × N packets a second. Map and distance play no part. Compare before redrawing.
- **A new member** is announced to the others only by yellow text. Kind 6 with an unknown name follows within a pass: add that name. The joiner learns all others the same way, but `/party who` gives them in one packet.
- **The leader** is known only from: LIST; the answer to bare `/party`; the text to the new leader; the text to the old leader after `/party leader`. Other members are **not told** of a change.
- Kinds 1 and 2 are full replacements. A packet over 65,535 bytes would not be sent at all.
- Character names: 4 to 20 letters, digits, spaces, `'` or `-` (default settings), so no markup. Party names: section 2.

### What ends membership

| Event | You | The others |
|---|---|---|
| `/party leave` | text, kind 5 | text "X leaves party P.", kind 7 |
| Kick | kind 5, red text | kind 7, then text (the leader too) |
| Closed or lost link, idle limit, operator kick | nothing | "X left the game." (to everybody), then as for leave |
| Same character logs in again | the old link gets nothing; the new one starts with **no party** | as above |
| Death | stays a member; no party packet | only the HP change |
| Last member goes | the party, its password and loot mode are gone; the name is free | |

After reconnecting, clear all party state and join again by name; an old password is still needed if the party lives on.

## 2. Commands
Sources: `commands/player/party.c`, `gsay.c`, `server/commands.c`, `types/player.c` (input cleaning), `libatrinik/string.c`, `packet.c`.

All texts below are DRAWINFO **type 2**; only party chat is type 7. White `ffffff`, red `ff3030`, green `00ff00`, yellow `ffff33`, blue `0080ff`. P = party, X = player. "no party" = "You are not a member of any party."

| Command | Success | Refusals |
|---|---|---|
| `/party` | white "You are a member of party P (leader: X)." | white: no party, and "For help try: /party help" |
| `/party help` | 12 white lines | |
| `/party form P` | kind 3, white "You have formed party: P" | red "Invalid party name to form." (empty), red "You must leave your current party before forming a new one.", white "The party P already exists, pick another name." |
| `/party join P` | kind 3, green "You have joined party: P."; others: yellow "X joined party P." | white "You must leave your current party before joining another.", white "No such party." |
| same, password set | yellow "That party requires a password. Type it now, or press ESC to cancel joining.", then kind 4 | |
| `/party join P<TAB>PW` | as join | red "Incorrect party password." No penalty, no counter; send it again |
| `/party list` | kind 1, no text. Works without a party | |
| `/party who` | kind 2, no text | red no party; no packet |
| `/party leave` | white "You leave party P.", kind 5; others: yellow "X leaves party P.", kind 7 | white no party |
| `/party say T`, `/gsay T` | type 7, section 4 | white no party; empty text: silence |
| `/party password PW` | yellow to **all members**: "The password for party P changed to 'PW'." | red no party; red "Only the party's leader can change the password." |
| `/party loot` | white "Current looting mode: [green]MODE[/green]." Any member | red no party |
| `/party loot MODE` | yellow to all: "Party looting mode changed to 'MODE'." | red no party; red "Only the party's leader can change the looting mode."; unknown mode: white "Invalid looting mode. Valid modes are:" and 5 lines "[green]MODE[/green]: meaning." |
| `/party kick X` | yellow to those left: "X has been kicked from the party."; to X red "You have been kicked from the party 'P'." | red no party; red "Only the party's leader can kick other members of the party."; white "Whom do you want to kick from the party?"; red "You cannot kick yourself."; red "There's no player with that name in your party." |
| `/party leader X` | to X white "You are the new leader of party P!"; to you green "X is the new leader of your party." | red no party; red "Only the party's leader can change the leader."; red "No such player."; red "You are already the party leader."; red "That player is not a member of your party." |

- **Silence is a possible answer.** Unknown subcommands and `form`, `join`, `say`, `password`, `leader` without a following space give nothing. `help`, `leave`, `list`, `who` must match exactly, so a trailing space also gives silence. Subcommands are lower case only.
- **Whole command:** at most 255 bytes before the NUL. Do not send more: it is not cleanly refused.
- **Party name when formed:** `[` `]`, control and invisible characters and bad UTF-8 become spaces, runs of spaces become one, ends are trimmed. Any other UTF-8 stays. No own length limit: up to 243 bytes. Case matters.
- **Party name when joining:** compared byte for byte, without trimming or squeezing. Send the name exactly as LIST or kind 4 gave it.
- **Password:** only its first **8 bytes** (not characters) are stored, but the whole typed password is compared. So cut to 8 bytes before joining, or a longer one never fits. Case matters, spaces count, `[` `]` become spaces on both sides. No minimum. `/party password ` with one trailing space **removes** it. Leave trailing spaces alone when sending.
- Password on the wire: `/party join `, name bytes, one byte 0x09, password bytes, NUL. A tab in a password is possible; the first tab is the separator.
- X in `kick` and `leader` ignores case. `leader` takes X as typed, without trimming.
- **Rate:** no limit of its own. Each command costs one step's worth of time and waits in the queue meanwhile; `/party list` as a poll slows the player.
- No limits on number of members, level, distance or map were found.

**Leader leaves or goes offline:** the member at the head of the list, that is the **one who joined last**, becomes leader and alone gets "You are the new leader of party P!" (white).

## 3. Loot modes
Sources: `server/party.c`, `server/object.c` (corpse), `types/container.c`, `server/item.c`.

| Mode | Meaning |
|---|---|
| `normal` (at the start) | any member may open the corpse |
| `leader` | only the leader |
| `owner` | only the one who earned the kill, as without a party |
| `random` | on opening, each stack goes to a random member on the same map |
| `split` | on opening, items go round the members in turn; money is divided evenly, the remainder to the newest member present |

- Set by the leader. A joiner is not told: send `/party loot` and read the text, then follow the yellow "changed" text.
- `owner` is decided at the **kill**; the others at **opening**. A party corpse stays one after a change to `owner`, and then any member may open it.
- `random` and `split`: each receiver gets blue "You receive the X." or "You receive MONEY."; items arrive as ordinary ITEM records. Nothing tells who got what. What nobody can carry may stay in the corpse.
- "Same map" here and in section 4: the same map, a neighbouring tiled map, or one reached by an exit of those.
- Corpse name suffix: " (bounty of your party)", with ", searched" and ", empty" inside the bracket; " (bounty of another party)"; in owner mode " (bounty of X)".
- Refusals, white: "It's not your party's bounty.", "You're not the party's leader."; for a single player's corpse "It's not your bounty."

## 4. What else changes
Sources: `socket/info.c`, `socket/request.c`, `types/player.c`, `types/monster.c`, `server/attack.c`, `server/spell_effect.c`.

- **Chat:** DRAWINFO type 7, `ffff33`, to all members anywhere, the speaker too. Text: `[a=#charname]X[/a]: [P] X says: T`. The part after the link is cut at 255 bytes, possibly inside a UTF-8 character. The public-chat ban is not checked.
- **Markup hole:** `[P]` is not escaped. A party called `b` or `title` starts a tag; one called `a=url:...` makes a link; an ordinary name is an unknown tag, which a parser that drops unknown tags would swallow. For type 7, treat `[P] ` after the name link as plain text, with P known from kind 3. In other texts P has no brackets around it, but `&lsqb;` in a name would become a bracket under play.md's rule: decode it once only. In PARTY packets names are plain text: never parse them as markup.
- **Name colour in MAP:** members `00ff00`, your own name too while in a party; else `ff3030` where PvP is possible, `ffffff` otherwise. A party change **does not resend** the name: the old colour stays until that object is sent again for another reason. Better colour members from the member list. The MAP name can have suffixes such as ` [OP]` and ` [AFK]`; PARTY names have none.
- **Friendly fire:** members cannot harm each other, also in PvP areas, and count as friends there (MAP friend flag 1). Outside PvP areas no player can harm another anyway.
- **Experience:** a kill is shared among members on the same map who have the skill, weighted by skill level + 4. Each sees the usual "You got N exp in skill S." No party text or packet.
- **Spell** "party heal" (level 20): heals members on the same map; without a party, white "You need to be in a party to cast this spell."
- TARGET, STATS, PLAYER_STATUS and quests have no party field. Members' places are never sent.

## 5. In-game help, and tests
Sources: content `lib/hfiles` (topics `party`, `gsay`, `party list`), `server.cfg`, `maps/python/commands`.

- `party` lists the commands but not `leader`, nor the password when joining. It names `/party loot modes` for the list of modes; that works only because "modes" is no valid mode, and only for the leader.
- `gsay`: an alias of `/party say`. `party list` describes another client's window; it says that experience is shared with members nearby.
- A local server with the default `server.cfg` makes everybody an operator.

Two characters A and B (two accounts, or one: both may be online), names in place of A and B:

| Step | Expect |
|---|---|
| A `/party list` | kind 1 with nothing after it |
| A `/party form Test One`; B `/party join test one` | kind 3; "No such party." |
| B `/party join Test One`, `/party who` | kind 3; kind 2 with B before A; A gets text, then kind 6 for B |
| both stand still | kind 6 goes on, same values |
| A `/party password 123456789`; B leaves, joins with all 9 digits, then with 8 | "...changed to '12345678'."; incorrect; joined |
| A `/party form b`, `/gsay hi` (after leaving) | text 7 contains `[b] A says: hi` |
| A `/party leader B`; B closes the link | A: green text; later "B left the game.", yellow text, kind 7, "You are the new leader..." |
| A `/tphere B`, `/party loot split`; A `/create 1 kobold`, kill it, open the corpse | corpse name; blue texts on both sides |
| A and B in the city of Greyton, `/tpto /shattered_islands/world_10_68`, on a tile that allows PvP | red names; green after joining, once the name is resent |

## 6. Not determined
- Whether the stale name colour is visible for long, as moving or animating resends the object. **[OBS]**
- Actual kind 6 rate under load, and whether other servers run another tick length. **[OBS]**
- Which texts arrive in one frame batch; the order above is the order of sending.
