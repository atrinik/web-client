# Working in this repository

- Read [PROVENANCE.md](PROVENANCE.md) first. Do not open Classic's `client/`
  sources for this work or copy its fixtures.
- `docs/GATEWAY.md` is the contract between `gateway/` and `web/`. Change both
  sides and the document together, and raise the mux version if old and new
  cannot talk to each other.
- The gateway serves one configured server, never a target from the browser. Do
  not log packet content, account names or client addresses.
- Treat every byte from the server or the gateway as untrusted: use
  `PacketReader`, check bounds, and test malformed input.
- What only Classic's servers need goes into `web/src/classic/`, and shared code
  must not import from there; a test checks it (`docs/SERVERS.md`).
- World drawing belongs in Tilewright as game-neutral features; this repository
  only maps a server's data into it.
- Players read the titles of `feat`, `fix`, `perf` and `revert` with the scope
  `web` or none as the list of changes: say what changes for them. Give work that
  they do not notice another type or scope, such as `deploy` or `gateway`.
- Do not edit `web/src/classic/protocol/commands.ts` by hand.
- Run the checks in the README. Commits and PR titles use Conventional Commits.
- The PR title becomes a release note and, with `!`, a major version
  (`docs/RELEASES.md`).
