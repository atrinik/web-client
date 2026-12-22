# Atrinik web client

Play Atrinik Classic in a browser. **Early development:** today it is a gateway
and a test page that logs in, creates a character and enters the game. It does
not draw the world yet.

| Path | What it is |
|---|---|
| `web/` | The browser client, TypeScript |
| `gateway/` | WebSocket-to-QUIC gateway that runs beside a Classic server, Go |
| `docs/GATEWAY.md` | The contract between them |

## Try it locally

Needs Go 1.27, Node 26, Docker and a checkout of `atrinik/classic`.

```sh
# In classic: build and start a server on UDP 17300
tools/dev/run-local --server-only --port 17300

# Its server ID: the SHA-256 of its certificate
openssl x509 -outform DER -in "$(find build/integrated-linux-debug/run-local/default/state -name quic-identity.pem)" | sha256sum

# In gateway/
go run ./cmd/atrinik-web-gateway -server 127.0.0.1:17300 -server-id ID -origins http://127.0.0.1:5173

# In web/
npm ci && npm run dev -- --host 127.0.0.1
```

Open <http://127.0.0.1:5173/>, enter the throwaway account from
`web/test/local-account.json`, tick "Create this account" and connect.

## Checks

```sh
cd gateway && go vet ./... && go test -race ./...
cd web && npm ci && npm test && npm run build
```

After a Classic protocol change, regenerate the command IDs with
`npm run generate -- path/to/game-commands.json`.

MIT licensed; see [PROVENANCE.md](PROVENANCE.md).
