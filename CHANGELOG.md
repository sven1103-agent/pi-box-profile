# Changelog

One line per change, and the issue number when one exists.

## 0.1.0


### Added

- A `bifrost-local` provider and route for a Bifrost gateway over HTTPS, with the virtual key held in the
  agent keychain; a loopback destination is refused at the sandbox, which `docs/TRAPS.md` records.

- The host's `models-store.json` is synced into the box, so the provider catalogs pi cannot fetch there
  (pi skips the pi.dev catalog while @box/pi sets `PI_OFFLINE`) are present — openrouter showed far fewer models than the host.

- Web search in the box: a `[egress.brave]` route backed by the `brave-search` keychain item, and a small
  `pi/extensions/brave-search.ts` that sends the placeholder — the Brave key never enters the box.

- A box-notes system prompt on `agent-args`, saying that node/npm/git/gh are shell tools resolved by name
  (not on PATH), and that GitHub API calls go through `gh` — a plain request to api.github.com is refused by
  the egress gateway.

- A parent repository's `.git` listed in `~/.config/pi-box-profile/git-dirs` is granted to the git tool for
  reading and writing, so a linked worktree can resolve, stage and commit; sessions started in the parent
  repository itself are refused while it is listed, because Box refuses a narrower write grant inside the
  project's grant.

- `@box/npm` and `@box/npx` packs, so `npm` and `npx` run in the box shell; without them the shell denies the
  npm program with `No permit policy matched this request`.

- The profile: `@box/pi` under Strands Box, the host's credential surfaces closed through
  `[filesystem] deny`, and pi's provider, model and tool settings carried past the pack's filter.
- A keychain secret source, so provider keys stay on the host and the box holds a placeholder.
- The keychain override is `PI_BOX_KEYCHAIN`; the old name is refused rather than ignored.
- A one-command install that needs no checkout, and a `bootstrap` check kind that runs both installers
  into a throwaway home.
- A `read_file` grant for node's OpenSSL configuration, without which a session exits before its first request.
- MCP servers from the host `mcp.json`, declared by the import and copied to the agent directory pi reads ([#1]).
- A loopback permit for ports 3100-3199, so a local MCP server can be reached from the box.
- A read grant for the browser bundle on the MCP server's own table, without which every `browser_*` tool
  fails on a blocked framework library.
- The `[mcp.playwright.mach]` grants Chromium's rendezvous service, which the bundle read alone does not
  reach: on macOS the browser aborts on its own Mach port with the bundle fully readable.
- A `shell:spawn` permit per browser engine, so `--browser chrome`, `chromium`, `firefox` and `webkit` all
  start, none of which any `[mcp.<name>]` table can grant.
- The host's agent gitconfig is copied into the box, so a boxed commit is authored by the operator
  instead of the pack's `Box Workload` fallback.
- `git push` and `gh` authenticate over HTTPS through two routes reading the host's `gh:github.com`
  keychain item, so no token is exported or written down.
- The keychain plugin protects its database file rather than the `~/.agent` folder, which had made git
  identity, the SSH key and `gh` unusable in a box.
- The check suite strips `node_modules/.bin` from the PATH it hands Box, so `npm run check:host` and a
  plain `node` run agree.
- A note that a profile enables `[[agent.ingress]]` by declaring the row, and is refused if it also sets
  `[experimental-features] ingress`, so the refusal is not read as "the feature is unavailable".
- Serving a page for the browser is documented as an upstream gap ([strands-agents/box#285]), with the
  host-side server as the shape that works today.
- Loopback is documented for what it is: the agent's own connections, not a listening server. A local MCP
  server cannot bind a port at all, and `[[agent.ingress]]` is the supported way to serve on one.
- `loopback_request_range`, because a loopback client is refused at `http:request` after `net:connect` is
  permitted, and the agent saw that as a 403 that read like a bad credential.
- The browser works: the Playwright MCP server gets native egress, because a gateway-contained Chrome cannot
  resolve a name or open a socket and ignores `HTTPS_PROXY`.
- `file://` pages are documented as needing both the server flag and a path the browser may read, which in
  practice means writing the page into the project.
- A temp directory the agent's shell can actually write: `TMPDIR` is Box's own storage, exported into the Shell
  by `shellCommandPrefix`, with an `fs:read` permit for `/dev/urandom` so `mktemp` stops returning `aaaaaa`.
- `npm run check:static` runs on a machine with no agent tree, so the offline kinds no longer die at
  start-up with "no agent gitconfig found" before checking anything.
- The `@box/gh` pack is listed, without which every `gh` call is refused as "No permit policy matched".
- The keychain reader decodes the `go-keyring-base64:` wrapper that `gh auth login` stores, so the box
  sends a real token to github.com instead of the wrapper.
- `bin/selftest.sh` runs git, gh and a real GitHub round trip inside a throwaway box, so a session is no
  longer the first place a broken credential is discovered.
- `bin/selftest-remote.sh` runs that self-test with no checkout, which the first instruction assumed.
- Thinking levels above `off`, and the real context windows, by stating them per model in the projection.
- A six-kind check suite: `static`, `render`, `bootstrap`, `host`, `exec` and `runner`, each stating
  what it needs and why a skip is a skip.
- A README that leads with the install command and opens with what the profile is for and what it
  closes, with the detail split into `docs/`: install steps, a reference, the architecture, and one
  guide each for the agent tree, git and GitHub, and MCP servers.
- The credential path and the reachable-host set are Mermaid figures, so both survive a rename of
  the prose around them and neither is a hand-drawn ASCII sketch.

### Fixed

- Models in `projection/models.json` declare `input = ["text", "image"]`, so a boxed session can paste
  images: pi defaults an undeclared model to text-only and the composer hides the affordance.

- The in-box self-test preserves Git's error output, rejects the placeholder identity, and reports which identity settings Git can read.
- The git identity is delivered through `[tool.git.env]`, which outranks the pack's own `GIT_AUTHOR_*` values; config and `-c` both lose to them.
- The self-test runs from a temporary directory, so a linked worktree beside the caller can no longer fail the identity check.
- Boxed commits are signed with the agent identity's SSH key, copied to `~/.local/share/pi-box-profile/signing/` by the installer, with `gpg.format`, `user.signingkey`, `commit.gpgsign` and `allowedSignersFile` set on the git tool.
- git uses HTTPS only: the pack's SSH-to-HTTPS rewrites are dropped so an SSH remote fails loudly instead of being carried.
- The self-test makes a signed commit in a scratch repository and reports git's own `%G?` verdict.
- The git tool is granted `ssh-keygen`, without which signing fails with "cannot run ssh-keygen".
- A boxed commit is authored by the agent identity from the agent tree's gitconfig, not by the operator's `~/.gitconfig`.

[#1]: https://github.com/sven1103-agent/pi-box-profile/issues/1
[strands-agents/box#285]: https://github.com/strands-agents/box/issues/285
