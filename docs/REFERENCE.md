# Reference

Every value this profile sets, in one place. Neutral description, not instruction: for the steps, read
[`INSTALL.md`](INSTALL.md); for why a value is what it is, read [`ARCHITECTURE.md`](ARCHITECTURE.md) and
[`TRAPS.md`](TRAPS.md).

## Install locations

| Path | Mode | Contents | Written by |
| --- | --- | --- | --- |
| `~/.strands/box/profiles/<name>/profile.toml` | 644 | the rendered profile | `bin/install.sh` |
| `~/.strands/box/profiles/<name>/policy.dw` | 644 | the Dogwood rules | `bin/install.sh` |
| `~/.strands/box/plugins/keychain/plugin.toml` | 644 | the secret-source declaration | `bin/install.sh` |
| `~/.strands/box/plugins/keychain/keychain-secret` | 755 | a second copy of the reader | `bin/install.sh` |
| `~/.local/bin/keychain-secret` | 755 | the reader Box runs on the host | `bin/install.sh` |
| `~/.config/pi-box-profile/projection/models.json` | 644 | the provider projection | `bin/install.sh` |
| `~/.config/pi-box-profile/projection/auth.json` | 644 | one credential entry per routed provider | `bin/install.sh` |
| `~/.local/share/pi-box-profile/signing/github_login_ed25519` | **600** | the agent's signing key, copied | `bin/install-signing.sh` |
| `~/.local/share/pi-box-profile/signing/allowed_signers` | 644 | the signers file the copy is checked against | `bin/install-signing.sh` |
| `~/.local/share/pi-box-profile/signing/gitconfig` | 644 | identity and signing settings, read via `GIT_CONFIG_GLOBAL` | `bin/gitconfig.mjs` |

The default profile name is `pi-box-profile`; `--name` changes it, and it must be lowercase letters, digits
and dashes, because it is also a directory name.

## Environment variables

| Variable | Read by | Default | Effect |
| --- | --- | --- | --- |
| `PI_BOX_KEYCHAIN` | `keychain-secret`, `plugin.toml` | `~/.agent/agent.keychain-db` | names the keychain **file**; must be absolute. Unset never means the login keychain |
| `PI_CENTRAL_KEYCHAIN` | `keychain-secret` | — | **refused** with a message. The old name, not honoured, because a fallback would read a different secret under the same service |
| `PI_CENTRAL_AGENT_ROOT` | `bin/render.mjs`, `bin/install-signing.sh` | `~/.agent` | the agent tree, holding `gitconfig`, `ssh/` and the keychain |
| `PI_BOX_SIGNING_DIR` | `bin/install-signing.sh` | `~/.local/share/pi-box-profile/signing` | where the signing copies land |
| `KC_SECURITY_UNDER_TEST` | `keychain-secret` | — | absolute path to a stand-in `security`, for the checks only |
| `PI_CODING_AGENT_DIR` | pi, set by the pack | the pack's `agent` storage | redirected by this profile to its own `pi` directory |

`GH_TOKEN` and `GIT_GITHUB` must **not** be written into `[agent.env]`. A literal there replaces the
placeholder Box provisions across the whole box, and the gateway then receives a literal string.

## `profile.toml` tables

| Table | What it carries here |
| --- | --- |
| top-level `plugins`, `packs`, `policies`, `agent-args` | one plugin, five packs (`@box/pi`, `@box/git`, `@box/gh`, `@box/npm`, `@box/npx`), one policy file, the model flag and the appended box-notes system prompt. All must precede the first table |
| `[options]` | `pi.import-mcp = true` — without it the pack starts pi with no MCP servers and reports nothing |
| `[profile]`, `[project]` | the name, and `access = "write"` for the project |
| `[filesystem]` | `deny` and `deny_write` — see below |
| `[tool.git.filesystem]` | `read` on the signing directory, `read_file` on `/usr/bin/ssh-keygen`; plus `read` and `write` on every parent `.git` listed in `~/.config/pi-box-profile/git-dirs`, so git resolves and commits in a linked worktree |
| `[tool.git.env]` | the four `GIT_AUTHOR_*`/`GIT_COMMITTER_*` variables and `GIT_CONFIG_GLOBAL` |
| `[storage]` | three directories: `agent` (the pack's), `tmp`, `pi` (ours) |
| `[[storage.files]]` | nine rows: agent files, settings with a `keep` list, `mcp.json`, the two projection files, `gitconfig`, the box's `extensions/brave-search.ts`, and the host's `models-store.json` (model catalogs the box cannot fetch, because @box/pi sets `PI_OFFLINE` and pi then skips the pi.dev catalog) |
| `[agent.env]` | `PI_CODING_AGENT_DIR = ${{ storage.pi }}` |
| `[agent.filesystem]` | `read_file` on node's OpenSSL configuration, two Homebrew layouts, macOS only |
| `[mcp.playwright.filesystem]` | `read` on `/Applications/Google Chrome.app`, macOS only |
| `[egress.*]` | appended by the renderer from [`projection/routes.toml`](../projection/routes.toml); plus `[egress.brave]`, a keychain-backed route for `api.search.brave.com` (`X-Subscription-Token`, placeholder `BRAVE_SEARCH_TOKEN`) |

## Closed to every process in the box

| Path | Why |
| --- | --- |
| `~/.ssh` | the whole folder, as a directory; a list of key names fails open on the next key |
| `~/.gitconfig` | credential helpers |
| `~/.gitattributes` | can name a filter driver |
| `~/.config/git` | further git configuration |
| `~/.config/gh`, `~/.cache/gh`, `~/.local/share/gh`, `~/.local/state/gh` | the GitHub CLI's config, cache and state |
| `~/.npmrc` | commonly holds `//registry.example/:_authToken` |
| `~/.agent` | the agent's keychain and identity; the reader runs on the host, outside the box |
| `~/Library/Keychains` | the login keychain |
| `~/.pi/agent/auth.json` | the host's real credentials |
| `~/.pi/agent/models.json` | the host's provider definitions |

`deny_write` closes `~/.ssh`, `~/.agent` and `~/.pi/agent`. It takes **folders**: a path naming a file is
refused at start-up, and an absent folder denies nothing.

## Egress routes

| Route | Destinations | Credential | Placement |
| --- | --- | --- | --- |
| `litellm` | `llm.mlcloud.uni-tuebingen.de` | `keychain://litellm` → `LITELLM_API_KEY` | env placeholder |
| `openrouter` | `openrouter.ai` | `keychain://openrouter` → `OPENROUTER_API_KEY` | env placeholder |
| `opencode-go-private` | `opencode.ai` | `keychain://opencode-go-private` → `OPENCODE_GO_PRIVATE_API_KEY` | env placeholder |
| `bifrost-local` | `bifrost.derfilli.de` | `keychain://bifrost-local` → `BIFROST_LOCAL_API_KEY` | env placeholder |
| `github` | `github.com` | `keychain://gh:github.com` → `GIT_GITHUB` | `basic_auth`, `inject = "always"` |
| `github-api` | `api.github.com` | `keychain://gh:github.com` → `GH_TOKEN` | header, prefix `token ` |
| `npm` | `registry.npmjs.org` | none | anonymous, reported at start-up |
| `codeload` | `codeload.github.com` | none | anonymous |

A route is the only way out. No route, no connection — including to the model. `inject = "phantom"` is the
default: the credential is added only to a request carrying the placeholder, and any other request to those
destinations is refused.

Two shapes exist and they are not interchangeable:

```toml
[egress.<name>]          # a destination you are adding
destinations = ["host"]
secret.ref   = "keychain://item"
secret.env   = "NAME_API_KEY"

[egress.<name>.secret]   # a PACK owns this route; override only its secret
ref = "keychain://item"
env = "NAME_API_KEY"
```

The bare form **replaces** a pack's destinations rather than adding to them. A nested form written for a
destination that is not a pack's own leaves the session reaching no host.

## Keychain references

`keychain://<service>` reads with `security find-generic-password -ws <service>`. `keychain://<service>/<account>`
narrows to `-s <service> -a <account>`; it is a different lookup, not stricter spelling.

The reader's exit codes separate four outcomes:

| `security` status | Reader's message |
| --- | --- |
| 44 | no item for that service (and account) |
| 51 | the keychain could not be read — denied, or a sandbox |
| other non-zero | `security exited <n>`, with its own stderr |
| 0 with an empty value | the item exists and is empty |

An item holding `go-keyring-base64:<base64>` is decoded before Box sees it. `gh auth login` stores that
wrapper, and passing it through produces a 401 that names no cause. A plaintext item passes through untouched.

## `policy.dw` rules

| Rule | Grants |
| --- | --- |
| `shell_commands` | `shell:exec` |
| `dev_null` | `fs:read` and `fs:write` on `/dev/null` |
| `urandom_read` | `fs:read` on `/dev/urandom`, so the Shell's `mktemp` can generate a distinct name |
| `loopback_mcp_range` | `net:connect` to `localhost`, `127.0.0.1` or `::1` on ports 3100–3199 |
| `loopback_request_range` | `http:request` to the same hosts and ports; the gateway asks this after the connect |

No path deny belongs here: a rule in this file binds the box's shell and its Monty interpreter, not the
agent's file tools. The one path *permit* besides `/dev/null` is `/dev/urandom`: Box grants that read to the
agent and to each tool but not to the Shell, and without it every name `mktemp` generates is `aaaaaa`, so the
second call fails with `File exists`. No hand-written `net:connect` permit belongs here either — a route is what lets the agent
reach a host, and Box generates that permit itself. The two loopback rules are the one exception, and they are
the **client** side of it: an agent reaching a service no route declares needs both decisions. A loopback
*destination* renders as a route and is refused at the connect anyway, so no provider here uses one —
[TRAPS](TRAPS.md) has the three commands.

**A local server cannot bind a port.** Its sandbox has no `network-bind`, and no profile key grants one;
`contain_egress = false` gives outbound reach and still no bind. `[[agent.ingress]]` is the supported way
to serve on a port — the agent listens and the box relays in. See [MCP servers](MCP-SERVERS.md).

## Check kinds and their counts

| Kind | Count | Needs |
| --- | --- | --- |
| `static` | 44 | nothing |
| `render` | 18 | node |
| `bootstrap` | 8 | node, macOS, `sh` |
| `host` | 18 | `box`, a keychain, a staged profile, `pi` for one check |
| `exec` | 5 | `box`, a staged profile |
| `runner` | 4 | node |

97 in total.

## npm scripts

| Script | Command |
| --- | --- |
| `check` | `node checks/run.mjs` |
| `check:static` | `node checks/run.mjs --kind static --kind render` |
| `check:host` | `node checks/prepare.mjs --clean && node checks/run.mjs --kind host --kind exec` |
| `check:version` | `node bin/check-version.mjs` |
| `render` | `node bin/render.mjs` |
| `install-profile` | `sh bin/install.sh` |
| `prepare` | `node checks/prepare.mjs --clean` |
| `verify` | `npm run check:version && npm run check:static` |

## Flags the scripts parse

| Script | Flags |
| --- | --- |
| `bin/install.sh` | `--print`, `--run`, `--no-verify`, `--name` |
| `bin/bootstrap.sh` | `--ref`, `--name`, and every installer flag it forwards |
| `bin/render.mjs` | `--model`, `--no-model`, `--projection`, `--name` |
| `bin/selftest.sh` | `--print`, `--keep` |
| `bin/selftest-remote.sh` | `--ref`, `--print`, `--keep` |
| `bin/check-version.mjs` | `--print` |
| `bin/install-signing.sh` | reads `PI_CENTRAL_AGENT_ROOT` and `PI_BOX_SIGNING_DIR` |

## Repository layout

| Path | What it is |
| --- | --- |
| [`profile/profile.toml`](../profile/profile.toml) | **a template**, not a profile: the renderer fills it |
| [`profile/policy.dw`](../profile/policy.dw) | the Dogwood rules |
| [`plugin/keychain/`](../plugin/keychain/) | the secret source: `plugin.toml` and `keychain-secret` |
| [`projection/models.json`](../projection/models.json) | the providers a boxed pi can see |
| [`projection/auth.json`](../projection/auth.json) | one credential entry per routed provider |
| [`projection/routes.toml`](../projection/routes.toml) | the egress routes |
| [`bin/render.mjs`](../bin/render.mjs) | fills the template: name, model, identity, signing paths, routes |
| [`bin/gitconfig.mjs`](../bin/gitconfig.mjs) | writes the git config the box reads |
| [`bin/install.sh`](../bin/install.sh) | installs, then asks Box to resolve |
| [`bin/install-signing.sh`](../bin/install-signing.sh) | copies the signing material to a grantable path |
| [`bin/bootstrap.sh`](../bin/bootstrap.sh) | fetches the tree and execs `install.sh` |
| [`bin/selftest.sh`](../bin/selftest.sh) | runs the in-box questions from a checkout |
| [`bin/selftest-remote.sh`](../bin/selftest-remote.sh) | the same, without a checkout |
| [`checks/`](../checks/) | the suite: six kinds, one directory each |
| [`docs/`](.) | this documentation |
