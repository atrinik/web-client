# Web gateway

A browser cannot open Classic's QUIC connection (ALPN `atrinik/2`, a
self-signed certificate identified by its SHA-256). The gateway accepts a
WebSocket and carries its streams to **one configured server**. The browser
never chooses the target.

## Mux protocol, `atrinik-web.v1`

The browser connects to `/v1/connect` and must offer the subprotocol
`atrinik-web.v1`. Every message is binary: `op` u8, `stream` u16 big-endian,
payload.

| Op | Name | Direction | Payload |
|---|---|---|---|
| 0 | HELLO | to browser | mux version u8, now 1. Stream 0. Sent once the server is connected |
| 1 | OPEN | to gateway | stream kind u8: 1 game, 2 asset, 3 face batch |
| 2 | DATA | both | stream bytes, at least one |
| 3 | FIN | both | none; this direction is finished |
| 4 | RESET | both | error code u32 |

- The browser picks stream IDs from 1 to 65,535. An ID can be reused after the
  gateway has sent FIN or RESET for it.
- The gateway writes Classic's typed-stream preface itself; the bytes in DATA
  are exactly what follows it on the wire.
- One game stream per session, opened first, and at most three asset or
  face-batch streams at once. An asset request is limited to 4 KiB.
- Of the data waiting in the gateway, game data goes first. Asset data already
  handed to TCP, or queued in a proxy, still arrives ahead of it. A slow browser slows the server's
  streams through QUIC flow control; one that stalls past the write timeout is
  disconnected.
- The game stream must be opened within the connect timeout. When it ends, the
  session ends.
- A message to the gateway is at most 128 KiB.
- The server may answer an asset request before the browser sends FIN. The
  gateway then ends the request itself, and a late FIN is ignored.

| Close code | Meaning |
|---|---|
| 1000 | the browser closed |
| 1001 | the game server closed or was lost, or the gateway is restarting |
| 1008 | contract violation, or no login within the time limit |
| 1009 | message too big |
| 1013 | the game server is unreachable, or its certificate does not match |

With `-page DIRECTORY` the gateway also serves a built page at `/`, so that page
and gateway share one origin. It reads the directory once, at start: restart it
after replacing the page, which ends the sessions in progress. It leaves out
links and names that begin with a dot, lists no directories, and sends a content
security policy that lets the page talk to this origin and the server directory
only. `-origins` must still name the page's origin.

`GET /healthz` answers `ok` while the process runs; it does not test the game
server. Its header `Atrinik-Sessions` says how many sessions there are. `GET /v1/info` returns the server ID as JSON.

## Security

- Passwords and access codes pass through the gateway and whatever terminates
  TLS in front of it. The server's operator runs it, beside the server or, as for
  play.atrinik.com, on a host they trust ([DEPLOYMENT.md](DEPLOYMENT.md)). It
  must never be exposed without TLS outside a development host.
- It logs no packet content, account names or client addresses.
- The page's `Origin` must exactly equal one of the configured origins, scheme
  and port included.
- Limits cover total sessions, sessions not yet in the game (in total and per
  address), sessions per address (a /64 for IPv6) and new sessions per minute.
  They do not stop an attacker with many addresses; use the proxy for that. To know when a login is
  finished it reads packet types, and nothing else, until it sees PLAYER.
- Set `-client-ip-header` only when every request passes through the proxy that
  writes that header; otherwise clients can forge it. Without it, everyone
  behind a proxy shares one address and one allowance.
