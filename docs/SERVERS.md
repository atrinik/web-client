# One client, more than one kind of server

The client is made to play on servers that speak different protocols, as
[walking around the new server](https://github.com/atrinik/server/blob/main/decisions/0006-walk-around.md)
plans it. There are two kinds: Classic in `web/src/classic/`, and the new server in
`web/src/atrinik/`, each with its tests in the folder of the same name in `web/test/`.
Everything else is shared: drawing, sky, light, sound, controls and windows.

## The interface

| File in `web/src/` | What it says |
|---|---|
| `servers.ts` | Which kinds there are. Each is loaded only when the list of servers has one of them that can be played |
| `server.ts` | `Part` connects and logs in; `Connection` makes and names characters, takes one into the game, and out of it again; `Events` is what it tells |
| `play/play.ts` | `Play`, a character in the game: what every server has, and the abilities that only some have |
| `play/quick.ts` | `QuickSlots`, `Crafts` for spells and skills, and `Shooting` |
| `play/talk.ts` | `Talk`, what somebody says to the player and the answers to it; `Reading`, the pages that Classic's server writes; `Notice`, a hint |
| `play/trade.ts` | `Trade`, the window for goods and services: what there is, what it costs, and what would happen for how many |
| `play/journal.ts` | `Journal`, the quests with their parts, and which of them have news |
| `play/inventory.ts` | `Inventory`, what one carries, wears and can reach, and what can be done with it, as the windows show it |
| `world/source.ts`, `world/map.ts` | `WorldSource`, what there is to draw |
| `controls.ts` | `Moving`, what walks where the player pushes and clicks; with `aim`, a held mouse button or finger points in any direction; with `choose`, the right button or a held finger makes somebody the target |
| `assets/files.ts` | `Files`, where pictures and lists come from |

An entry in the list of servers (`net/directory.ts`) names its `protocol`.

**Accounts.** `signUp` in `servers.ts` says where players make accounts from the page, and
whether that takes an invite code. `lists` of a `Connection` says whether an account has a list of
characters. Without one the login leads straight into the game, with the account's one character. What a
new character can be comes with `rules` or, on a server without those, with `making`.

**Leaving.** With `leave` a character goes back to the list on the same connection. That may take a while, and `waiting`
says how long, until `stay` ends it, the list comes, or the character has entered; without `leave` the page connects again.

**Ends.** `closed` tells how a connection ended. After `cut` the character still waits in the
game, so the page comes back at once, and with growing pauses if that fails. After
`lost` it always pauses first. At the list it also comes back after `cut`, but `lost` leads to the login. After the others it waits for the player.

**A steady start.** A `WorldSource` with a promise `ready` shows nothing until that is
kept and the pictures of the first view are there, for at most 15 seconds.

**Windows ask.** A window, button or key shows only with the abilities it needs:
`has(play, 'crafts')`. The table of windows in `ui/menu.tsx` lists them, and
the help names only the keys that do something.

**Things.** The windows know no kinds of items and no rules. A server's part gives shelves with things, each with its picture,
its facts in words and its deeds; the first deed is what a second click does, unless it is `isRash`, such as dropping. A shelf can have places for bags. `near`
is what is open and what lies around, `money` and `refused` are for servers that have a purse and give reasons. A
thing with `study` can ask its server for more, once somebody looks at it.

**Talks and quests.** An `Answer` with `give` is a button with a number; without it the text brings links of its own, as in Classic. `waits` is true
while the server has not answered, and `refused` says why an answer led nowhere. Texts are never HTML: `play/markup.ts` reads the
marks it knows, drops the others and checks colours. A server has either `journal` or, as Classic, `quests` of `reading`.

**Fights.** `condition` gives level, health, mana and experience, and the lines of the character window in sections, so the page needs no table of
levels. `combat` has the target with its colour, its health and a few words about it; what a click on somebody means is the server's part's. An effect
says itself whether it `isHarmful`. The numbers of a fight come as `hits` of a map update, for those between tiles with fractions. 

**Shots, spells and quick slots.** `shooting` is what the button and the key to shoot do. The keys pass on what the player points at (`pointed` of the view), and the buttons pass nothing.
`crafts` are the spells, and skills, as the window shows them. `slots` are the quick slots, wherever they are kept: what is in one, what a press of it does,
and what is put into it. `cooldown` is the time until the character can act again. Whom a request is aimed at is the server's part's. Nothing waits: a press that comes too early (`isEarly`) does nothing.

**People.** Whoever has the animation of a human or a half-elf is put together from pieces, whichever server says so. `world/people.ts` gives them
their pictures just before each frame. What they look like is a `Look` (`assets/figures.ts`): a body, the parts on it, and colours. It follows from
the name, and for the own character also from what it wears.
The page begins with the lists only. The files of a body (`assets/bodies.ts`) come when somebody in sight has it, or when it is among the choices for a look, and its
pictures as looks need them. Until then a stranger shows nothing for half a second, and then the old picture; at once if the files cannot be loaded, which is tried again after a minute. Whoever takes
another body goes on in the old one until the new one is there. The game waits for the bodies of those in sight before it begins (`expect`, since others come into the world only with the first frame). In a running game one body is opened in a frame, since that takes several milliseconds.
A clothes list in `outfits.json` makes a body known. `bodies.json` says how high the head is and how it sits (`assets/builds.ts`), and a body that is missing there keeps the old pictures.
It can also name the pieces that cover enough by themselves (`whole`): with one of them on, the page leaves out the plain clothes. `barefoot` says how much lower somebody without shoes sits. Underclothes show only while nothing is worn at body and legs.
Files for those who sit (`BODY.sit.json`) or have a bow in the hand (`BODY.shoot.json`) come when the first of them is seen. Bodies without the second shoot as they strike. `aims` and `casts` of a `MapObject` say when somebody draws, lets go or casts; a source that does not know leaves them out.
Whether somebody walks or runs follows from how fast they come on, not from what a server says.
Some creatures are figures too, on both kinds of server: `creatures.json` names them by their animations, with their colours, the height of the head and how far a round of steps leads (`assets/creatures.ts`).
Such a body has no pieces, never sits, and takes the times of its deeds from its file. It shows when it is hit (`hurts` of a `MapObject`) while it stands, and falls when it dies (`falls`). All others keep their old pictures.
Grown people of the world are under `adults` in `people.json`, by their animations: their body, what a player would have chosen for them, and what they wear and hold (`assets/adults.ts`). From there on they are drawn like players, with the same
choices and things, but their look does not follow from their name, nor from what a server says that they wear. They are hit, fall and lie there like creatures. That is so on both kinds of server, but on Classic nobody is seen to be hit or to fall: it only tells on which tile.

**What people wear.** `play/worn.ts` reads it from the outfit: each place on the body that others can see has a `slot` there, and its item a picture. On the new server the outfit also has a `figure`, and its places say on which page of the window they are and on which side of it (`at`). Without one, as on Classic, the window is a plain grid.
`assets/looks.ts` finds that picture in the content's list of items, which gives named parts with colours, and turns the parts of somebody into pieces to draw.
That does not care who tells of the parts, so a server that tells what others wear can hand on a `Gear` too. Its magic and conditions are no pictures: they show as effects, see below. An item that the list does not know draws nothing. `shot` of the world is when the player last shot: the bow then shows instead of the weapon for a while.
Classic does not tell of shots, so there each one that is sent counts, also if the server refuses it.
The own character shows something new only when all pictures of it have arrived, and what it wore before until then.

**Effects.** `magic` of the world (`world/magic/magic.ts`) says what is magical in it: `told` gets each update, `lasting` gives what goes on, such as a bolt on its way or
somebody poisoned, and `happened` what began since the last frame, such as a hit. Each names a `Look` and where it is: at somebody, or at a
place in the world, never on the screen; where something flies follows from its places. `world/magic/looks.ts` says which effect files of Tilewright a look has, and `stage.ts` puts them into the world, within its limits.
The picture of a spell with an effect is not drawn, so whatever `told` learns of as a spell has to show;
only what is beyond the limits, hundreds at once, shows neither. A server's part tells only what its server told the player: nothing from tiles in the fog, and not whose spell it was. `classic/magic.ts` reads it from pictures and animations;
`atrinik/magic.ts` has it from the server's messages. Without a `magic` there are no effects.
What is `on` somebody's weapon or bow lies along it: the figure files say for each picture where it begins and ends, and it shows only while that thing is in the hand.

**Light of spells.** `world/magic/lights.ts` says which looks give light. It hangs on what already shows as an effect, on ground that the player sees now, and is at most
eight lights, two of them moving, because the renderer works out the shadows of a light anew when it moves. So hits and blasts stand still and fade by their colour.

**Weather.** `weather` of the world is the name that the server has for it, or is not there if the server says nothing; nothing is made up then. `world/magic/weather.ts` knows
`snow_light` and `fog`, the only names that Classic has in places that players come to. Snow falls under the open sky only, and fog lies on the player's level. Both are on fixed squares of the map, so they
do not go along with whoever walks. Light of spells and weather show with all effects only: not with fewer, without motion or without any.

A server that tells the weather of areas, as the new one does, has `skies` instead: for each frame it gives the `Air` of each tile, how much rain, snow, fog and wind there is, and whether something keeps it dry. `world/magic/skies.ts`
draws that in five steps of strength on the same kind of squares, and lets it fade between two areas. What falls is drawn in front of everything, roofs and walls too, because that is faster; splashes, haze and fog are between things. If there is no room for all of it, splashes and haze far away go first. `flashes` gives each lightning once. `clouds` in the `time` of a source cover the sky: they dim sun, moon and
colours. The `outside` of a `Play` tells the date, and what one hears of the weather (`rumble.ts`).
Its `sight` says how far one sees in fog or a storm. `world/mist.ts` closes in there with one veil over the finished picture, which costs nothing for each tile. The source itself leaves out what is further away.

**Between tiles.** An object, and the player, belongs to its nearest tile, and `off`
says how far from the middle of it it is. Without `off`, as in all that Classic sends,
it stands in the middle. A source with `own` says for each frame where the player is; the character and
the view then follow that, and the height of the ground smoothly. The scene draws objects, their lamps and the view there; the
maps in the corner and in the window still show the nearest tile. A tile holds seven
objects of each kind, one for each sub-layer. A source with `others` gives everybody else for each frame, too,
apart from the tiles, so the world is not composed anew when somebody walks. Arrows and the like are among them: whatever `flies` is so high above the ground, and there and gone at once. A `key` of the others that is new fades in, and
one that is missing fades out where it was.

**Names.** A figure of `others` with a `label` has it above its head, and so has the player if `own` gives one. `world/names.ts` writes them as text of the page, not into the picture, so they
are sharp and as large as the player chose. Five times a second it moves those that would cover each other up by up to four lines, the nearest to the player last; one without room
waits. In between they only follow their heads. With `health` there is a bar as well (`world/bars.ts`).

**One tile, several frames.** A frame at a new tile has the most to do. A source with `rest` says that `fill`
left some of it for the next frame: the new server's far edge of the world follows the player like that. Where
the edge could be seen, on a large screen with a small picture, nothing is left for later. The scene compares the
changed tiles of each update by itself (`world/changes.ts`), whichever server it is from. If somebody only walked,
no light is worked out again. If new land and its light are well off the screen (`scene.screen`), the light comes with
the next frame, or the one after it if more land comes meanwhile. Whatever is on the screen changes at once,
together with its light.

`test/boundaries.test.ts` fails when shared code or a shared test imports from a
server's folder, types included. Only `servers.ts` may, with `import()`.

## The new server

`web/src/atrinik/` follows [`spec/play.md`](https://github.com/atrinik/protocol/blob/v2.46.0/spec/play.md). People
can make characters and walk through the world so far, see each other and the creatures in it, carry and wear things, fight, shoot, cast spells, talk, do quests, trade and dye things, by day and night and in all weathers. Snow and water on the ground are worked out (`climate.ts`) but not drawn yet.
It is offered only while developing, by an address given by hand ([README](../README.md#the-new-server)).

| File | What it does |
|---|---|
| `index.ts` | One connection: the login, the characters, signs of life, coming back with the token, and why it ended |
| `words.ts` | What the server refuses, and who has called the weather, in plain words |
| `transport.ts` | WebTransport in the form of a `WebSocket`: one stream, and datagrams for steps and positions |
| `pieces.ts` | Fetches the listed pieces of the world, near ones first, and checks each against its name. The browser's ordinary cache keeps them |
| `atlas.ts` | Lays the pieces side by side and turns what is on each tile into `Tile` and `MapObject` |
| `weather.ts` | The protocol's rules for date, temperature, weather and the ground, in whole numbers as on the server |
| `climate.ts` | What the server has told of calendar and weather, and what follows from it at a tick |
| `hardship.ts` | What the weather does to the character, as signs with words: the cold, and the snow that makes slower |
| `sight.ts` | The server's rule for what one sees |
| `world.ts` | The `WorldSource`: which tiles show, dimmed or not, and where the player stands |
| `walk.ts` | Makes the player's steps at once, by the server's rule, and goes on from what the server answers |
| `standstill.ts` | When the own character stands because it draws, shoots, throws or casts, by the server's rule |
| `bow.ts` | What somebody does with a bow, from what the server tells of a drawing and a shot |
| `others.ts` | Everybody else, people and creatures: where they are drawn between the server's positions, and whether they walk |
| `found.ts` | What lies or stands around to be taken or opened: where it is drawn, and what is within reach |
| `belongings.ts` | The `Inventory`: what the character carries and has open, and what the player asks for |
| `own.ts` | How the character is: health, experience, skills, effects |
| `magic.ts` | The `Magic`: spells on their way, hits, deaths, healing, and the magic and conditions of whoever is in sight |
| `combat.ts` | Whom to fight, and walking after them |
| `talks.ts` | Talking: walking there, the text that is open and the answers to it |
| `trades.ts` | Buying, selling and services: the open window, put together from its messages, and the requests for it |
| `dyes.ts` | The `Dyeing`: which pot, thing and part are chosen, what that would look like, and why something cannot be dyed |
| `fitting.ts` | The `Trial` of something for sale: what it would look like on the player |
| `models.ts` | The figure that a window shows: the character with a thing on, without what would cover it |
| `quests.ts` | The `Journal`: what the server tells of quests, put together, and what is new in it |
| `facts.ts` | What the page says about an item, in plain words |
| `way.ts` | `findWay`, the way to a place that was clicked, and `Way`, which walks it. A better search can take the place of `findWay` |
| `steering.ts` | The `Moving`: where keys, the pointer and clicks lead |
| `pack.ts`, `blocks.ts` | Pictures by name, and the grey block for one that is missing |
| `play.ts` | The character, with only what this server can do |

**Two ways.** If the browser has WebTransport, the page asks `/v1/info` before each connection whether the server offers it, and for the
fingerprints of a certificate that no authority has signed, and tries it first.
Without an answer to the question or then from WebTransport within three seconds each, or with an error, a WebSocket takes its place. When that one opens, the page keeps to it for this server
until it is loaded again. The messages are the same, and coming back works from one way to the other. Over
WebTransport a lost message holds up no newer position. No step is sent while the last message has not left: each holds
the last five, and older ones come too late anyway.

**Characters.** The page asks for one thing at a time (`#wish`), and only the answer with its number ends that; a list that comes in between only replaces the
list. After the list a new `World` begins, whose steps are counted on from those of the last one, so a late answer cannot be
taken for one of its own. A character that has left meanwhile enters again after a cut. If the line breaks before the
answer to a new account, the next try logs in first, since the account may exist by then. A server without the feature `FEATURE_CHARACTERS` lets
the account's one character in, and the page has nothing to choose.

**What shows.** Everything under the open sky and the walls beside it, near or far; the rest only
once it was in sight. What is out of sight is darker on the small map; the view fades by distance only, as in Classic. Tiles below the player show only where
nothing lies above them, and under a wall at the far edge of such an opening. The server sends hidden rooms only to whoever is inside. Where a
listed piece is missing, the world is dark and solid. A chunk that is listed anew keeps its old pieces until the new
ones are there.

**Walking.** `Walk` makes a step every 50 ms and sends it with the four before it. It keeps those that the
server has not confirmed. Every answer sets the character to where the server has it and makes the waiting
steps again, which normally ends in the same place. If not, the character glides there within 150 ms, or is there at once if it is
more than two tiles away. After 20 steps without an answer it stands still and sends the last five again every 0.2 seconds, since those or the answers may be lost. `corrections` and `furthest` count
what went wrong; while somebody just walks they stay 0. If the server wants to know, it hears once a minute how many there were, by size. `Atlas.walk` says what stops people; doors that a step touched count as open
until the server confirms that step. The server tells of exits in sight that take along whoever steps on them; a clicked way leads around them, unless
one was clicked itself, and is looked for again when another comes into sight. Where there is no other way, it ends before the exit. Keys and a held button lead anywhere. Of other exits
the page is not told, so it asks to use whatever was clicked or is underfoot (F), and the server ignores the rest. After an exit the old picture stays, and goes dark (`veil.ts`) if
the new place is still loading, until its pictures are there, too.

**Others.** They are drawn 0.1 seconds after the quickest messages of the last second or two, so one that is lost or that much late does
not show. One that comes later makes them glide for 150 ms, but on another level, or put more than two tiles
away, they fade out and in. With `gone` or `Arrived` all that was known is forgotten at once; only the
picture that fades remains, for a quarter of a second. Their pictures and names come from the server.
Ones without a name, as on a server without the list, all look the same. The names of creatures show only under the pointer. Whoever is seen also makes the ground under them known.

**Creatures.** They are kept and drawn like other players, but with the picture and the name that the server gives them, and
they stop nobody. They are slower, so the page learns the pace of each from its positions. Those that stand close
together are pushed apart. The server does not say so, so the page tells it by the speed and by where they face, and they do not
move their feet, unless they are pushed roughly ahead: that looks like a slow walk. How long each picture of an animation shows is not told either: it is half a second, as for nearly all creatures in the
content. The page knows of a creature only while it is in sight. One that dies of a blow and has pictures of that falls and stays there: a corpse whose `animation` names such a creature is drawn as the creature itself (`falls` and `remains` of a `MapObject`), and a click on it opens it.
Where the pictures do not come, it has the `image` of the corpse. A creature that leaves no such corpse lies there for three and a half seconds, only as a picture.

**Gear.** With `FEATURE_FIGURES` the server says what each player wears and in which state they are, also of the own character. `atrinik/gear.ts` makes `Gear` of it, which goes along
with the `MapObject`, the same object for as long as nothing changes, and `world/people.ts` draws it. Of the own character that counts instead of the inventory, so everybody sees the same. Without the feature
others wear plain clothes, and the own character what the inventory says. Whoever comes into sight shows plain clothes if the pictures of the rest take longer than
half a second. For three seconds after a shot people hold what they shoot with. Magic and conditions are kept, but not drawn yet.

**Dyes.** `play/dyeing.ts` is what the window needs, `ui/dyeing.tsx` the window, and `atrinik/dyes.ts` says what is in it, from the inventory and from what
the server answers about each thing (`ItemDetails.look`). The look of a thing has numbered colours, and one pot is for one of them: nothing on the page says which
part of a body that is, or from which side it shows. One request is under way at a time, and a click right after an answer does not count. A dyed thing can have another number,
which the choice follows. The figures in the window are drawn by the renderer of the world, just before a frame, and copied from its canvas (`pose` of the `WorldView`), each only once
until something about it changes or a picture of something worn, which was missing, can be loaded.

**Looks.** With `FEATURE_CHOICES` players choose the body, the skin and the hair of their character. The list of what there is comes with the pictures
(`figures/choices.json`, read by `assets/choices.ts`), and the server says which of it is offered. The page shows what is in both and has a picture, and draws the groups from the
list, so a new option of a kind that it knows needs no code; other kinds are left out. What nobody has chosen follows from the name and the animation, as before, and so does what this page
does not know: that is no reason to refuse anybody's look, and a barber leaves it as it is. A choice goes along in `Gear.chosen`, and `Figures.look` makes one object of the same look.
A people there can have a `description`, which the window for a new character shows; Classic tells its own with the races.
`play/choosing.ts` is what a window needs, `ui/look.tsx` shows it, for a new character and at a barber, who is a service in the trade window. Trying sends nothing, and
paying is possible only once the figure looks different, and has shown the chosen hair without a hat, with all of its pictures there (`Choosing.seen` hears it from `pose`). A colour that follows another one, such as that of a beard, is that of the hair until one is chosen. One with a `usual` value, such as that of horns, has that one. What has several areas to dye takes a colour for each (`coloured_by`, `also_coloured_by`): ears with fur that of the skin and that of the hair. `areas` says that a shape has fewer of them, so that no colour is offered that nobody can see. Before there is a game, a small renderer of its own draws the figures (`Studio` in `posing.ts`), also those in the list of characters,
which wear plain clothes there. It rests while nothing changes. Without it, or once it breaks, one can still choose, by the names, and the list shows the old pictures.
Options with the same colours share one list, with a button for each of them above it, since hair has up to four colours and a beard one. Streaks, tips and shadows are the `layers` of a
style: pictures that lie over it and only colour it. `layersOf` names only those that the files of the body have, since the library takes a longer unknown name for the shape itself and would dye
all of the hair. They need a chosen style, so picking one of them chooses the style that somebody's own hair is like. Where there is none, or a style lacks a layer, `Choosing.lacking` says so.

**Files of a body.** The figure file of a body may leave worn things, hair and beards to parts (`parts` in Tilewright's `docs/FIGURES.md`), which are loaded when somebody has one on; whole files work
the same. `placesOf` in `assets/figures.ts` knows the pieces of all parts at once. A part, or a picture of something only worn, that does not come is asked for again and again, and counts as not
worn until it is there. What everybody needs has to stay in the first file: the body, what it `wears`, the plain clothes of `outfits.json` and `hair`. So does a style with the same pictures as
the `hair` of the body, since the page finds equal pictures only within the first file, and would else sell people the hair they have. Before anybody can pay for a look, `Figures.lacking` loads all of its
chosen pieces, also what shows only while they run or fight.

**Trying on.** "See it on you" in the trade window shows what somebody offers on the player's own figure before anything is paid. `atrinik/fitting.ts` makes a `Trial` of each offered
pot of dye, and of whatever else the server has told a look of: clothes take the place of what is worn there, and a dye is tried on the player's own things, beginning with what is worn and shows most, with a `Dyes` of its own that can use up nothing.
It asks only `Examine`, and it draws only the `look` in the answer. For a thing that is not identified that is the look of its plain kind, so the figure tells no more than the picture
of the item does, and the window says that it may look different. The figures themselves are in `ui/mirror.tsx`, for this window and the one for dyeing.

**Pictures of items.** `assets/items.ts` has the new ones, which take the place of older ones with the same name. They have two pixels for each of the world's and a file of half
the size. A plant has another picture in the bag (`inBag`) than where it grows. The world still names old pictures, such as `axe.101`: `kinds` in the list says which new one stands
for each, everywhere, and `bags` those of what stands on a map as something larger and has a new picture only for bags. In windows `fitItem` shows the smaller file where the larger does not fit.
If a new picture does not come, the old one stays.

**Resting.** With `FEATURE_RESTING` the character sits down with Z or the button, and stands up the same way or by walking. The page first ends whatever would make it stand up again at
once, and names its last step. Whether somebody sits is only what `sitting` says, not the answer to the request, which comes before. A small sign above the head shows it, faint until
they are down. If a hit and standing up come with the same tick, the page says that the character does not strike back by itself.

**Sitting.** People who rest are drawn sitting. `world/poses.ts` says which action and picture, only from the name, the two ticks in `sitting` and the tick of now: a pose that is drawn by
chance, another one every 20 to 40 seconds, and the way between. So every page shows the same, and whoever comes later, too; other clients of this world count the same way. A source tells who
sits with `seats`. The pictures are in files of their own, which are loaded when somebody in sight sits for the first time; until then, and with older content, people stand. `People` plays
them one picture at a time. Sitting down keeps the server's time, and catches up in small steps if the pictures come late. Standing up is the same way back in 0.4 seconds, only for show: a step
or a blow ends it at once. The next pictures are asked for two seconds before they show. Names and signs come down with the head.

**Things.** All that is carried comes after each arrival in the world, in parts that show together, and then what has changed. What is open is only
what the server's messages say, in their order; a window that is closed goes at once, but the messages count until the
answer. At most 9 of these requests wait, since the server allows 16 of all kinds: one each is for choosing a target, for sitting down and for talking, two are for trading, one for a shot or spell and one for quick slots. Six of the 9 are for looking things up, which happens once for each thing that is
chosen. Its buttons wait for that for half a second at most, since the description would push them from under the pointer; after a change the last one stays until the new comes. A refusal shows for six seconds where the player looks, and stays among the messages. Of the things on a tile the server tells only the newest and
how many others there are; opening it shows all. A click on a thing walks there and takes or opens it once it is
within 1.5 tiles with nothing solid between and the server has answered the last step, since a request may overtake steps, and G takes all that is, opening each heap unseen for a moment. Chests and furniture are listed only
while the inventory is open, since a house is full of them. The numbers of items are counted apart from those of things in the world.

**Things used on the world.** A barrel at a lake or a saw at a tree is used by itself, and the server looks for what it fits on the tiles beside the player. It does not tell which things
can be used so, so tools, materials and quest items all have the button, unless they are bags, cannot be used or have another use. `on_tile` and `on_thing` are not sent yet. What comes of it is told
by the world in words, which show among the messages like all that nobody in the world says, and right after using or taking something also where refusals do, since the inventory of a phone covers the messages;
and by the items and the journal. Hints that point to a page of the help are left out, since there are no such pages. Heaps may look different to each player, so nothing about them is shared
between characters.

**Fights.** The server strikes by itself while the target is in reach; the page only says at whom, one request at a time, and shows what `Targeted` says.
A click on an enemy also walks after it (`follows` of a goal): the way is looked for anew when it gets to another tile, and the player stands once it is within 1.2 tiles,
until it is out of reach. A key or another click ends the walking, not the fight. The server turns a standing character only, so the page
turns the player to whom they strike while that is within two tiles. `Fight` is for showing only: numbers rise where somebody was hit, and whoever strikes shows it for up to 0.75 seconds,
with the pictures of a strike if the animation has 25 facings and those differ from standing, or else with a short jump forward. All that is known of the character comes again after each
arrival at a new connection. Whoever dies sees two seconds of darkness and then the safe place.

**Talks.** One request is on its way at a time. `Speech` shows at once and the answers to it count from its number, so none can answer another text, and a new text
takes none for 0.4 seconds, since a second click was meant for the one before. Closing the window while a request is on its way ends the talk
after the answer. `Arrived` and a new connection end every talk without a word; what is said after a trip comes as a new text. Whoever is clicked is followed until they are
within 2.5 tiles and in sight; the server allows three. They may be out of sight on the way and get another number, so the page goes to where they were last and looks for the same name there.
What others say aloud is among the chat and for a few seconds above their heads. Whoever can be talked to has a small sign there (`world/signs.ts`),
and a click on it means them, also where a wall is before them. A click on the wall itself does not.

**Trade.** The server opens the window, mostly after a talk, and ends it; the page only asks to close it. A window in parts shows with its last one. One purchase, sale or service
is on its way at a time, and names the price for one that showed when the button was drawn, so the server refuses if it has changed; the new price comes with the
refusal, and the page never tries again by itself. The page works out the sum as the server does, in whole numbers: up to the next copper coin for what the player pays, down for what
they get. The button takes no click for 0.4 seconds after an answer, another price or a new window. A thing without a price is not in the list of what can be sold, and the page does not say why, since a reason could
tell what the player does not know about it. After a cut the window is closed, and the page says that it does not know whether a purchase on its way has worked.
The window has the inventory's place and waits while another one is open there. On a phone it lies over the text that opened it.

**The journal.** All of it comes after each arrival at a new connection, perhaps in several messages of which only the first is marked. So nothing within two seconds of that one is
news. After that each change is told in a line and marks the quest until the player opens the journal. After a cut, what is not as it was before is marked, too. A quest that begins again has another number.

**Speed.** Whoever carries too much gets slower. The server names the first step with the new speed; `Walk` keeps the
changes and makes the waiting steps again, each with its own speed, so nothing has to be corrected.

**Pictures.** The server names pictures and animations; the files come with the page.
`npm run pack-art` also writes `animations.json`, which only this part loads. The outline of a thing behind a wall is cut out of the packed picture again, since there is no server to ask for the file.

## Taking Classic out

1. Delete `web/src/classic/` and `web/test/classic/`, its line in `web/src/servers.ts`,
   and its name in `web/test/boundaries.test.ts`.
2. Give `web/src/net/directory.ts`, the servers that `web/src/app.ts` offers without the
   list, and the test server in `web/src/main.tsx` another source; all are Classic servers.
3. Delete what is only about its packets and its gateway: `gateway/`, `docs/GATEWAY.md`,
   `docs/wire/`, `docs/WATCH.md`, `web/vite.watch.config.ts`, `web/tools/pack-watch.mjs` and
   their part of the release, `web/tools/generate-commands.mjs`, and the gateway's part of the deployment.
4. Tidy what shared code still has in Classic's form: the numbers in `play/stats.ts` and
   `play/items.ts`, the lists that `assets/` reads, and the browser runs in `web/e2e/`.
