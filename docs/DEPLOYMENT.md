# play.atrinik.com

One Cloudflare Worker, `atrinik-web-client`, serves the page as static files and
passes `/v1/connect` to the gateway, which runs in a Cloudflare Container beside
it. There is no server of ours and no tunnel in between.

```
browser ──HTTPS──▶ Worker ──▶ page (static files)
                     └─ /v1/connect ──▶ container: gateway ──QUIC──▶ game server
```

- `web/wrangler.jsonc` holds the whole configuration, the game server's address
  and certificate included. `web/deploy/worker.ts` starts the container and
  forwards connections to it; `gateway/Dockerfile` is its image.
- There is one container, near the east of North America. It starts with the
  first visitor, which takes about four seconds, and stops some minutes after
  the last one has left. Cloudflare may also restart it at any time, which ends
  the sessions; the page offers to reconnect.
- Cloudflare does not count an open connection as activity, so the Worker asks
  the gateway for its number of sessions and stays awake while there are any.
- Only `/v1/connect` is passed on, not the gateway's other addresses.
- Plain HTTP is sent to HTTPS, because the gateway accepts the HTTPS page only.
- The game server sees all web players under Cloudflare's addresses. That does
  not matter to it: `/ban` goes by player and account name, and the server has no
  address bans or per-address limits. Do not block Cloudflare's addresses in a
  firewall in front of it. The gateway's own limits use the visitor's address.
- Passwords pass through Cloudflare and the gateway in plain text. Neither the
  Worker nor the gateway logs them, or addresses.

## Every merge deploys

Cloudflare's GitHub integration (Workers Builds) builds each push to `main`:

| Setting | Value |
|---|---|
| Production branch | `main` |
| Root directory | `web` |
| Build command | `npm run build:site` |
| Deploy command | `npm run deploy` |
| Preview builds | off: they would run unreviewed code with the token that deploys |

The API token of the build needs, besides what Cloudflare gives it by default,
**Containers: Edit**.

`npm run build:site` gets the art from the content release pinned in
`web/tools/fetch-art.mjs`, checks its SHA-256, packs it and writes the credits
beside it. Raise the version and the hash there for new art; the page asks the
server for pictures it does not have.

`web/tools/fetch-figures.mjs` gets the pictures of people from a pinned content
release in the same way, for each body that has a folder there, with the lists of what worn items look like and of what can be chosen for a look, and adds their
credits to `/art/credits.txt`.

A deployment takes away every file that it does not have itself, while pages opened before still ask for the files that their lists name. So the
build also gets the pictures and the parts of the figures from the release before (`BEFORE` there), which are named by their content and lie beside the new ones. **When you raise the
release of the figures, move the one that was there down to `BEFORE`.** A page that is older still, or that misses a file for another reason, says that there is a new version, with
its button to load it, as soon as the site answers 404 for a file of a figure, and asks for that file at most once a minute.

It gets the pictures of stone, wood and roofs, and the table that says what the pictures
of walls, roofs and cave slopes show, the same way with `web/tools/fetch-materials.mjs`;
raise the version and the hash there for new ones. That adds their credits to
`/art/credits.txt`. The page draws those as shapes, and the server's pictures without the
table or where a picture fails to load, so the build fails when it cannot get or read them.

The same tool gets the pictures of the ground and of what grows on it, and writes `ground.json`, which says
which old floor is which ground. `web/src/world/land.ts` checks that list as a whole: with a mistake in it, or without
it, the page draws the old floors. Which old edges of grass, sand and earth are drawn anew is in `web/src/assets/edges.ts`.

It also gets the new pictures of furniture, doors, trees and other things, and makes `objects.json` of the tables that come
with them. `web/src/world/objects.ts` checks that. Without it, or without one of the sheets, those things keep the pictures of the server.

It gets the music the same way with `web/tools/fetch-music.mjs`, from a pinned
release of [`atrinik/sound`](https://github.com/atrinik/sound). Only tracks whose
licence review there says `allowed` are put on the site, with the release's notice
for each and the licences in `/music/credits.txt`; the build fails when a notice
is missing. Places with other music stay silent. When a
review is withdrawn, raise the pin to a release that says so and merge: the next
deployment takes the track away.

If a build fails, the deployment before it
stays; after a failed deploy step, look at what is live.

The page changes at once. The gateway changes a few minutes after nobody is
connected any more, or after four hours at the latest, which ends the sessions
then. Until then a new page talks to the old gateway, so a change that breaks
that needs a new mux version (`docs/GATEWAY.md`). To put a changed gateway in
place at once, which ends all sessions:

```sh
cd web && npm run build:site && npm run deploy -- --durable-objects-code-update-mode immediate
```

### The version it shows

Players see the version, and what changed for them, under the server list and
the login, and in the settings. `web/tools/history.ts` works both out from the
tags and the titles on `main` when the site is built; a browser never asks GitHub.

- **The release comes first.** The merge starts the release and this build at the
  same moment. When the art is packed, the build waits for the tag of its own
  commit, which is usually there by then. There is one deployment, not two.
- **A failed release delays a deployment by four minutes, and never stops it.**
  The page then calls itself after the last release and its commit, such as
  `1.4.0+39d73ac`. A release made later shows from the next deployment on.
- The build does not wait when `main` has a newer commit, whose build replaces
  this one, or before the first release.
- It uses Git, not GitHub's API, which allows few questions without a token. If
  Git does not get through either, the page is named after its commit, and the
  list is short or empty until the next deployment.
- **What players read are the titles** of merges with `feat`, `fix`, `perf` or
  `revert`, with the scope `web` or none: `feat(web): show what is worn`. Other
  types and scopes are only in the GitHub releases, which the page links to.
- The version is in `index.html` and the list in `changelog.json`, not in the
  scripts, so that a merge without anything new on the page stays unnoticed by
  whoever plays (see below).

### Who plays meanwhile

- **The page** they have keeps working. A deployment takes the files of the
  version before away, so a page loads its renderer at the start and keeps the
  art that it shows in windows. Another way to draw, chosen in the settings after
  a deployment, has to wait for a reload. Art it still lacks comes from the game server.
- **It says that there is a new version**, with a button to reload. It looks at
  the site every ten minutes, when the player comes back to it, and after an
  error or a lost connection. It knows its own version by the names of its
  scripts and styles, so a merge that does not change the page says nothing.
- **When the gateway changes,** every session ends, also after a merge that
  changed documentation only. Unless the player turned that off, the page tries
  for about a minute to log in again, and returns to the character.

`npm run e2e:deploy` plays through this ([README](../README.md#checks)).

## Roll back or switch off

- **Earlier version:** in the Cloudflare dashboard, Workers > `atrinik-web-client`
  > Deployments. Revert the commit too, or the next merge brings it back.
- **Off:** remove the custom domain `play.atrinik.com` from the Worker.
- **Look at it:** `npx wrangler tail atrinik-web-client`, or Observability in the
  dashboard. The gateway writes when a session ends and how long it was.

## Art

526 art files have no matching licence record (`ATTRIBUTION_STATUS.md` in
atrinik/content). Zoey Rose decided on 2026-12-22 that they may be deployed and
that the records will be settled later. They are in the deployed page only, never
in Git.
