# Web search in the box

The box has no open internet: a program reaches only hosts named in an `[egress.<name>]` route. Web search
goes through Brave Search with the key kept on the host.

```
 pi (in the box)                 api.search.brave.com
   search tool  ── X-Subscription-Token: <placeholder> ──►  Box gateway  ── X-Subscription-Token: <real key> ──►  Brave
   reads placeholder from $BRAVE_SEARCH_TOKEN                 swaps using keychain://brave-search
```

- **The key** lives in the agent keychain as the item `brave-search`:

  ```sh
  security add-generic-password -U -a "$USER" -s brave-search -w '<key>' ~/.agent/agent.keychain-db
  sh bin/install.sh
  ```

- **The route** (`[egress.brave]` in `profile.toml`) names `api.search.brave.com` and takes its secret from
  `keychain://brave-search`, delivered in the header `X-Subscription-Token`. The box process only ever sees a
  placeholder in `BRAVE_SEARCH_TOKEN`.
- **The tool** is `profile/extensions/brave-search.ts`, copied by `bin/install.sh` to
  `~/.local/share/pi-box-profile/extensions/` and from there into the box's `pi/extensions/`, where pi
  auto-discovers it. It registers `search` with the placeholder and nothing else.
- **Measured on box 0.4.1:** the placeholder is 76 characters and does not start with the real key's prefix;
  a request with it to `api.search.brave.com` answers `HTTP 200` with results. Without the route the same
  request is `403 blocked by egress control`.

The host's own `@e9n/pi-brave-search` package keeps working on the host. It is not used inside the box: it
reads its key from `settings.json` (a literal key the profile does not copy), and its npm package is not
installed in the box's agent directory.
