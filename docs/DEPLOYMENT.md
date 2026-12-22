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
- The game server sees all web players under Cloudflare's addresses, so an
  address ban there would hit all of them. The gateway's own limits use the
  visitor's address.
- Passwords pass through Cloudflare and the gateway in plain text. Neither the
  Worker nor the gateway logs them, or addresses.

## Every merge deploys

Cloudflare's GitHub integration (Workers Builds) builds each push to `main`:

| Setting | Value |
|---|---|
| Production branch | `main` |
| Root directory | `web`, for previews too |
| Build command | `npm run build:site`, for previews too |
| Deploy command | `npm run deploy` |
| Preview builds | on |
| Preview command | `npx wrangler preview` |

The API token of the build needs, besides what Cloudflare gives it by default,
**Containers: Edit**.

`npm run build:site` gets the art from the content release pinned in
`web/tools/fetch-art.mjs`, checks its SHA-256, packs it and writes the credits
beside it. Raise the version and the hash there for new art; the page asks the
server for pictures it does not have. If a build fails, the deployment before it
stays; after a failed deploy step, look at what is live.

The page changes at once. The gateway changes a few minutes after nobody is
connected any more, or after four hours at the latest, which ends the sessions
then. Until then a new page talks to the old gateway, so a change that breaks
that needs a new mux version (`docs/GATEWAY.md`). To put a changed gateway in
place at once:

```sh
cd web && npm run build:site && npm run deploy -- --durable-objects-code-update-mode immediate
```

## Previews

Each push to another branch builds that branch's page, at an address of its own
under workers.dev, which Cloudflare adds to the pull request. Anybody who has
the address can open it.

A preview plays on the real game server, through the live gateway: Cloudflare
gives previews no container of the kind that we use. So a preview shows changes
to the page and the Worker, but not to the gateway.

Preview code is not reviewed yet, but it runs with a build token and handles the
passwords that people type into the preview. Pushes to this repository start
one; Cloudflare does not say whether a pull request from a fork does. Give the
previews' build token no more than they need, and log in to a preview with a
test account.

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
