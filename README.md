# Atrinik web client

Play Atrinik Classic in a browser. **Early development:** you can choose a
server, make an account and a character, walk around in the world, talk to other
players and to its inhabitants, carry and use things, read and fight. Day and night follow the server.
Places have their music when it is turned on in the settings; there are no other sounds yet.

| Path | What it is |
|---|---|
| `web/` | The browser client, TypeScript |
| `gateway/` | WebSocket-to-QUIC gateway that runs beside a Classic server, Go |
| `docs/GATEWAY.md` | The contract between them |
| `docs/DEPLOYMENT.md` | How play.atrinik.com is built and deployed |
| `docs/RELEASES.md` | How a merge becomes a version |
| `release/` | The tools for that |
| `docs/SERVERS.md` | How the client keeps Classic apart from what every server shares |
| `docs/wire/` | Facts about the game's packets |

## Try it locally

Needs Go 1.27, Node 26, Docker and a checkout of `atrinik/classic`.

```sh
# In classic: build and start a server on UDP 17300
tools/dev/run-local --server-only --port 17300

# Its server ID: the SHA-256 of its certificate
openssl x509 -outform DER -in "$(find build/integrated-linux-debug/run-local/default/state -name quic-identity.pem)" | sha256sum

# In gateway/
go run ./cmd/atrinik-web-gateway -server 127.0.0.1:17300 -server-id ID -origins http://127.0.0.1:5173

# In web/, once: pack the art of the server's content release
npm ci && npm run pack-art -- path/to/server/lib/atrinik.0

# In web/
npm run dev -- --host 127.0.0.1
```

Walls and roofs are drawn as shapes once `npm run fetch-materials` has put
the pictures of stone, wood and roofs, and the table that says where they go, into
`web/public/materials/`, which is not in Git. Without it they are the server's pictures.
The same command brings the pictures of grass, paving, sand and other ground, and of what grows on it.
They replace the old floors and their edges; a floor that the list does not know keeps its picture.

For music, run `npm run fetch-music` once in `web/`. It downloads 410 MB and keeps
the tracks whose licences are cleared, which are never committed.

Open <http://127.0.0.1:5173/>, choose "Local test server" and make a throwaway
account, such as the one in `web/test/local-account.json`.

The server list comes from <https://classic.meta.atrinik.org/index.json>. Until
servers can publish the address of their web gateway, `web/src/net/directory.ts`
holds the ones that are known; the others show as "Desktop client only".

Walk with the arrow keys or WASD, or click where to go; the wheel zooms. Click
an enemy to attack it. In the inventory a click tells about an item and a
second one uses it; on the ground and in containers the second click takes it.
What lies behind a wall or a tree, such as loot, shows through it with a golden
outline; a click there walks to it.
People and creatures behind walls, roofs, trees and rock show as a thin outline: yours
green, whoever is no friend (on the new server: whoever can be attacked) red, and all
others white. Lamps, plants and other small things do not count;
`web/src/world/covers.ts` says which those are.
A click on someone peaceful offers to talk; answers in the window can be clicked
or, where it has a box, typed. Where a link stands for a text command, the command
goes to the chat line first, to be looked at and sent with Enter.
**Sort by kind** in the inventory keeps weapons, armour, food and so on together;
this is remembered on the device.

**Smooth edges** in the settings draws walls, roofs and other shapes without steps at their edges. It is on at
first. Where drawing is too slow or fails, the page turns it off until it is opened anew (`web/src/slow.ts` says when).

**Effects** in the settings says how much moves for spells, hits and conditions such as poison: all of it, less, or without
motion. Where the system asks for less motion, they stand still. Where drawing
stays too slow without smooth edges, there are fewer particles. With all of it, spells also light up what is around them, and
there is snow and fog where the server says so.

**Rain, snow and fog** has a choice of its own on the new server, where its world has a calendar: as the effects, all, calm (less of it, and no
flashes) or off. As the effects means all of it with all effects, calm with fewer, and none without motion. Where effects have no motion there is none in any case. The time and the date stand
below the character's name. **Sounds of the weather** are rain, wind and thunder. The browser makes them from noise (`web/src/rumble.ts`), so there are no files.

Where the new server lets weather do something, the page says so. Fog and storms close in where one sees no further, whichever weather is chosen in the settings: whoever is behind that is not told to the page
at all. A snowflake beside the character panel tells how cold the character is, a boot how much slower deep snow makes, and a click on them what helps.
When somebody calls rain, snow or a clear sky with a scroll, a message tells everybody around who it was. Whoever cannot do so is told why, and how many minutes to wait if it is too early.

| Key | Does |
|---|---|
| Enter, / | type a message or a command |
| T | talk to the target, or to whoever is near |
| C | fight or stop fighting |
| X, Y | target the nearest enemy or friend; again for the next |
| R | shoot at the enemy under the pointer, or in its direction |
| Z | sit down to rest, or stand up, where the server knows resting |
| F | use what you stand on |
| G | take everything that lies here |
| 1 to 8 | use what is in a quick slot; a spell goes where the pointer is, too |
| Shift and 1 to 4 | show another row of quick slots |
| I, K, V, Q | inventory, skills and spells, character, quests |
| H | help |
| M | the map: this place as you have seen it, or the region |
| Esc | close the window, or drop the target |

A right-click on somebody makes them the target, without a step or a fight. Nothing waits: a shot or spell that comes too early does nothing. On Classic servers its key also ends the fight, since the next blow would always come before the spell; C or a click on the enemy goes on with it. On the new server you stop fighting first (C).

On a phone, tap instead of clicking; the buttons shoot and cast at the target, or else ahead. A finger held on somebody makes them the target. Elsewhere, one held on the world walks that way
until it is lifted, and sliding it turns; meanwhile another finger can press buttons.
Two fingers on the world change its size.
New messages show for a few seconds over the world, and a tap on them, or on
Chat, opens them all with the line for typing. More holds the other windows.

`?hour=22` stops the time of day there and `?backend=webgl2` avoids WebGPU. On a
local server `/settime 22` and `/celestial phase full` change the server's own.

Without packed art the page asks the server for every picture, which works but
is slow. The packed art goes to `web/public/art/`. It is not in Git, and
`npm run build` leaves it out, because some of it has no settled licence record
yet; only the build for play.atrinik.com has it ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)).

Humans and half-elves are put together in the browser from pictures of a body,
hair, clothes and gear. `npm run fetch-figures` gets those into `web/public/figures/`,
which is not in Git either. Without them these people have the old pictures. So have many creatures and townspeople, which are figures there as well.

Many items, such as swords, books and pots of dye, have new pictures of their own. `npm run fetch-items` gets
those into `web/public/items/`, which is not in Git either. Only the new server shows them so far, so the build for play.atrinik.com leaves them out.

### The new server

Atrinik's new server ([`atrinik/server`](https://github.com/atrinik/server)) has its own protocol and world.
So far people can make an account with an invite code and up to 16 characters, walk through the world, see each other and the creatures in it, carry and wear things, fight, shoot, throw and cast, talk to people who have quests for them, trade, and dye what they wear. It answers on its own computer
only, and the page offers it only while developing and when the address names it.

```sh
# In content, at the release whose art is packed below: make the world
python3 -m tools.world_conversion --output build/world --tilewright path/to/tilewright

# In server: make an invite code and start; both use the same state directory
go run ./cmd/atrinik-server invite add -accounts 2
go run ./cmd/atrinik-server serve -pack path/to/build/world/pack/*.twpack -art-release v1.46.0 -allow-origin http://127.0.0.1:5173

# In web/: pack the art of the same content release, once, and serve the page
npm run pack-art -- path/to/atrinik-content-1.46.0-classic-runtime/lib/atrinik.0
npm run dev -- --host 127.0.0.1
```

Open <http://127.0.0.1:5173/?server=ws://127.0.0.1:13327/v1/play> and choose "New test server".
"New account" takes the invite code. For two players, open the page in two browsers, or in one and its private window.
To fight, look for the rats in the sewers of Brynknot and click one. To talk, click Melanye in the tavern of Brynknot, who has a quest. To trade, click Conbran the smith, in the south-west of the town, or Conuld the priest, in the north-east. Conbran also sells bows and arrows, and Feldain, north-east of Conbran, teaches spells. Make a bow ready in the inventory and press R, or put things and spells into the quick slots at the bottom. `-art-release` lets the page warn when its pictures are from another release. A
picture that is missing shows as a grey block, and the messages say how many are.

## Checks

```sh
cd gateway && go vet ./... && go test -race ./...
cd web && npm ci && npm test && npm run build && npm run build:watch
cd release && npm ci --ignore-scripts && npm test

# As play.atrinik.com, without deploying; needs Docker
cd web && npm run build:site && npm run deploy -- --dry-run
```

With the server, gateway and page of the section above running, and Chrome
installed, `npm run e2e` in `web/` plays for half a minute: it targets a
creature, walks to an item and a door, crosses the edge of a map, and takes
screenshots. The account needs the server's operator commands, which a local
server gives.

`npm run e2e:play -- chromium` plays as somebody new: it makes an account and a
character, walks across the edge of a map, chats, drops, picks up and wields a
weapon, uses a bank and a merchant, beats an enemy, shoots, climbs stairs, opens a door, and comes back after a lost
connection. The page needs its music (`npm run fetch-music`). The run takes about
a minute, also with `firefox` or `webkit`, which
`npx playwright-core install firefox webkit` gets; on Linux WebKit may need more
system libraries. All three can run at once.

`npm run e2e:effects -- chromium` casts spells at a kobold on a local Classic server and expects each to show as an effect, and then a condition.
It needs a server that gives operator commands, and takes pictures and a film.

`npm run e2e:phone -- chromium` plays with the fingers on a small screen, upright
and on its side: it holds to walk, taps, pinches, writes and opens every window.
Only Chromium lets a test really touch the screen; `firefox` and `webkit` are
sent the events instead. It needs the music as well.

`npm run e2e:deploy -- chromium` plays through a deployment. It needs the server
and the gateway, and a page built with `npm run build:site`, which it serves
itself. It takes the old version's files away, cuts the connection, and expects
the game to come back and to offer the new version.

`npm run e2e:new -- chromium` plays on the new server of the section above:
it makes two accounts and characters, one of them with the keyboard alone, walks with keys and the mouse, meets the other player and reads
their name, opens the windows, cuts the connection, expects to be back without the password, and changes characters.
`ATRINIK_INVITE_FILE` names a file with an invite code for at least two accounts. On a server without a list of characters,
`ATRINIK_NAME` and `ATRINIK_OTHER_NAME` name two accounts instead and `ATRINIK_PASSWORD_FILE` a file with the
password of both. Nobody else may be near. It tells how long the town took to show, how much was loaded and how long frames take
while walking, and fails if the server has to correct a step. Where the browser and the server have WebTransport, it starts with that and
comes back over a WebSocket as well.

`npm run e2e:items -- chromium` plays with things on the new server: a new character takes off its armour, drops it, walks away, picks it
up with a click and wears it again, and has all of it after a cut. It needs `ATRINIK_INVITE_FILE` as well. `ATRINIK_RESTART` can hold a command
that starts the server again with the same state, puts a sack among what the character carries and the character
beside a chest with something to take. Then the run also expects everything back after that, and uses the sack and the chest.

`npm run e2e:fights -- chromium` fights on the new server: two people strike rats in the sewers, each learns from it and opens the corpse, one
is made to wait while leaving, and one dies and wakes up weak, all of it also after a cut. It needs `ATRINIK_INVITE_FILE` and `ATRINIK_RESTART`,
whose command puts all characters beside rats. The run adds one more word to it: `sewers`, or `weak` if they should have hardly any health.

`npm run e2e:talks -- chromium` does a quest on the new server: two people, one of them on a small screen with a finger, talk to Melanye in the tavern,
read the journal, take her stick from the treant, each their own, and bring it back, also over a cut and a new start of the server. It needs the same two,
and the command gets the word `treant`, for near the one with the stick and strong enough to win, or `tavern`, for beside Melanye.

`npm run e2e:trade -- chromium` trades on the new server: two people, one of them on a small screen with a finger, buy a sword from the smith Conbran, sell loot, have
something identified, let the priest Conuld end a weakness, and learn a spell from Feldain, also over a cut and a new start of the server. It needs the same two, and the command gets the word
`smith`, `priest` or `teacher`. The head of `e2e/trade.ts` says what the characters are to have then.

`npm run e2e:shots -- chromium` shoots, throws and casts on the new server: two people, one of them on a small screen with a finger, fill their quick slots, shoot rats with a bow,
a wand and spells, throw daggers, read a scroll, drink a potion and heal each other, also over a cut and a new start of the server. It needs the same two, and the command gets the word
`archers`, `again` or `hurt`. The head of `e2e/shots.ts` says what the characters are to have then.

`npm run e2e:gear -- chromium` dresses two people on the new server, who see each other in it, change clothes, shoot and come back after a cut. The server's world needs looks,
and the page `npm run fetch-figures`. It needs the same two variables, and the head of `e2e/gear.ts` says what the command is to put on whom.

`npm run e2e:dyes -- chromium` dyes things on the new server: two people, one of them on a small screen with a finger and with keys, look at a dye on
themselves, dye a cloak and see it on each other. The server's world needs dyes, and the page `npm run fetch-figures` and `npm run fetch-items`. It needs the same two
variables, and the head of `e2e/dyes.ts` says what the command is to give everybody.

`npm run e2e:fitting -- chromium` looks at goods on the new server before buying them: two people, one of them on a small screen with a finger and with keys, see armour and
dyes for sale on themselves. It needs the same as `e2e:dyes`, and the head of `e2e/fitting.ts` says beside whom the command is to put everybody.

`npm run e2e:looks -- chromium` lets two people choose how they look, one of them on a small screen with a finger: they make a character, see each other, go to a barber and log in again.
The server's world needs a barber beside where new characters begin, as the head of `e2e/looks.ts` says, and the page `npm run fetch-figures`. It needs `ATRINIK_INVITE_FILE` only.

`npm run e2e:rest -- chromium` lets two people on the new server sit down and stand up again, by the key, the button, a walk and a hit, and over a cut. It also checks that they are drawn sitting, for which the page needs `npm run fetch-figures`.
The server has to know resting. It needs the same two variables, and the command puts everybody beside rats in the sewers.

`npm run e2e:weather -- chromium` stands in the rain on the new server: the date, day and night, rain that begins, a dry house, the sounds and each choice in the settings, a cut, and
somebody who comes later. The head of `e2e/weather.ts` says how to start the server.

`npm run e2e:winter -- chromium` stands in deep snow and fog there: why one is slow, walking ahead at that speed, somebody who goes off into the fog, and getting cold and warm. The head of `e2e/winter.ts` says how to start the server.

`npm run e2e:island -- chromium` lets two people on the new server play the island where new characters begin, from waking up on the ship to Brynknot, one with mouse and keys
and one with a finger, except that the test itself chooses where they walk. The server needs a world with triggers. Since its version 1.55 new characters begin there by themselves; an
older one needs `-start=deserted_tutorial_island.ship_lower_deck,0,1,2`. It takes some minutes, and needs `ATRINIK_INVITE_FILE` only. All the other runs on the new server begin in Brynknot,
for which a newer server needs `-start=overworld,0,36,1651`.

The gateway's `-record DIRECTORY` keeps what a local server sends, for decoder
tests. Use it with throwaway accounts only.

After a Classic protocol change, regenerate the command IDs with
`npm run generate -- path/to/game-commands.json`.

MIT licensed; see [PROVENANCE.md](PROVENANCE.md).
