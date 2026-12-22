# Atrinik web client

Play Atrinik Classic in a browser. **Early development:** you can log in, create
a character, see the world and walk around in it. There is no inventory, chat
box, combat or sound yet, and the time of day stands still.

| Path | What it is |
|---|---|
| `web/` | The browser client, TypeScript |
| `gateway/` | WebSocket-to-QUIC gateway that runs beside a Classic server, Go |
| `docs/GATEWAY.md` | The contract between them |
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

Open <http://127.0.0.1:5173/>, enter the throwaway account from
`web/test/local-account.json`, tick "Create this account" and connect.

Walk with the arrow keys or WASD, or click where to go; the wheel zooms.
`?hour=22` sets the time of day and `?backend=webgl2` avoids WebGPU.

Without packed art the page asks the server for every picture, which works but
is slow. The packed art goes to `web/public/art/`, is not in Git and must not
be published with a build: some of it has no settled licence yet.

## Checks

```sh
cd gateway && go vet ./... && go test -race ./...
cd web && npm ci && npm test && npm run build
```

With the server, gateway and page of the section above running, and Chrome
installed, `npm run e2e` in `web/` plays for half a minute: it targets a
creature, walks to an item and a door, crosses the edge of a map, and takes
screenshots. The account needs the server's operator commands, which a local
server gives.

The gateway's `-record DIRECTORY` keeps what a local server sends, for decoder
tests. Use it with throwaway accounts only.

After a Classic protocol change, regenerate the command IDs with
`npm run generate -- path/to/game-commands.json`.

MIT licensed; see [PROVENANCE.md](PROVENANCE.md).
