# pi-box-profile

A working [Strands Box](https://github.com/strands-agents/box) profile for the [pi coding agent](https://pi.dev):
the document that lets a sandboxed pi reach your model providers and GitHub, sign its own commits, and keep
your keys out of the box.

```sh
curl -fsSL https://raw.githubusercontent.com/sven1103-agent/pi-box-profile/main/bin/bootstrap.sh | sh
```

That is the whole install. It needs no checkout, writes four paths under your home, then asks Box to resolve
the profile — if Box refuses, the message names the key to fix.

It expects **macOS**, **Box**, **pi from npm**, and one keychain item per provider you route. The install
succeeds without the last one; the first run then stops with `B0113`. See [create the keychain
items](#create-the-keychain-items).

## What this is, and what it is for

A **profile** is how you tell [Strands Box](https://strandsagents.com/box) what one agent may execute, read,
write and reach. It is a self-contained document: the deny lists, the network routes, the agent command, the
storage. This repository is one such document, written for pi, **plus the check suite that proves it still
holds**.

That second half is not decoration. Every failure of a profile is silent — Box happily accepts one that
reaches no host, starts pi with no models, or denies a path for writing while leaving it readable. The suite
exists because reading the document cannot tell you which of those you have.

Take this repository if you want a boxed pi you can point at your own providers and repositories, with your
credentials staying on the host — and you would rather see the evidence than trust the document.

## What it protects

Three layers do the work, and none of them is re-implemented here:

```
  YOU ──────────► ~/.agent/agent.keychain-db    one item per routed provider: written once,
                                                never readable from inside the box

  THE HOST ─────► keychain-secret               Box runs this outside the sandbox; it reads
                                                the item and hands Box the value

  THE BOX ──────► pi's environment              a PLACEHOLDER under the route's variable
                                                name, never the value itself

  THE GATEWAY ──► the outgoing request          a request carrying the placeholder gets the
                                                real token; any other request to that host
                                                is refused, not sent
```

**Box confines, the profile governs, the plugin injects.** Nothing in this repository re-implements any of
it.

### Closed to everything in the box

`[filesystem] deny` in [`profile/profile.toml`](profile/profile.toml) is enforced through the mount view, so
it binds the agent's own file tools as well as the shell:

| Closed | Why that path |
| --- | --- |
| `~/.ssh` | the whole folder, as a directory — a list of key names fails open on the next key |
| `~/.gitconfig`, `~/.gitattributes`, `~/.config/git` | credential helpers, and an attributes file that can name a filter driver |
| `~/.config/gh`, `~/.cache/gh`, `~/.local/share/gh`, `~/.local/state/gh` | the GitHub CLI's config, cache and state |
| `~/.npmrc` | commonly holds a registry token |
| `~/.agent`, `~/Library/Keychains` | your keychain; the reader runs on the host, and this deny is what makes that true rather than incidental |
| `~/.pi/agent/auth.json`, `~/.pi/agent/models.json` | the host's real credentials — the profile projects its own two files, with placeholders, instead |

Writing is closed to `~/.ssh`, `~/.agent` and `~/.pi/agent` on top of that. The one key a box does get is a
**copy** of the agent's signing key at `~/.local/share/pi-box-profile/signing/`, mode `0600` — a copy, because
a grant cannot reach into a denied credential store, and `0600`, because `ssh-keygen` refuses a key anyone
else can read.

### Everything else is refused

There is no route without a line in [`projection/routes.toml`](projection/routes.toml). A host that is not
below is unreachable, the model included:

```
  WHO          REACHES                       CREDENTIAL
  ───────────  ────────────────────────────  ───────────────────────────────────────
  pi           llm.mlcloud.uni-tuebingen.de  keychain://litellm
  pi           openrouter.ai                 keychain://openrouter
  pi           opencode.ai                   keychain://opencode-go-private
  git, gh      github.com                    keychain://gh:github.com (basic auth)
  gh           api.github.com                keychain://gh:github.com (token header)
  gh           codeload.github.com           none, anonymous
  npm          registry.npmjs.org            none, anonymous
  MCP servers  loopback, ports 3100-3199     none, local only
```

A route with no credential is reported at start-up (`! route npm: … open to every program in the box`) rather
than hidden, because that is the honest state of a host a box reaches anonymously.

## Before you start

| What | Why | Install |
| --- | --- | --- |
| macOS | the reader calls `/usr/bin/security`; Box on Linux reads no keychain | — |
| Node ≥ 22.19 | `engines` in `package.json`; the scripts and checks are ESM | — |
| Strands Box | it resolves and runs the profile | `brew install --cask strands-agents/tap/box`, or [the installer](https://github.com/strands-agents/box#install) |
| pi, from npm | `@box/pi` runs `<root>/cli.js`. The managed installer puts a `/bin/sh` launcher there instead, and the pack then stops at `agent.command.2` | `npm install --global @earendil-works/pi-coding-agent` |

`bin/install.sh` refuses to start without these and names the one that is missing.

## Create the keychain items

Each route with a credential names one item in `~/.agent/agent.keychain-db`, and nothing here creates them:

```sh
for service in litellm openrouter opencode-go-private; do
  security add-generic-password -s "$service" -a "$(whoami)" -w "<value>" ~/.agent/agent.keychain-db
done
```

This is the step that is easy to skip, because the install succeeds without it: the installer resolves the
secret *source* and reads no secret. The miss shows up later as a run that stops with `B0113`.

**GitHub is different, and the difference is the point.** Both GitHub routes read the item `gh:github.com`,
which `gh auth login` already created on a machine set up for the agent account. Nothing here creates it,
because that item is a token with an expiry and a scope `gh auth login` maintains and a `security
add-generic-password` copy would not. It is optional on purpose: without it the box still starts, and the two
GitHub routes then have no item to read.

```sh
gh auth login    # as the agent account
security find-generic-password -ws 'gh:github.com' ~/.agent/agent.keychain-db >/dev/null \
  && echo 'present' || echo 'absent: git push and the GitHub API stay unauthenticated in a box'
```

If that file does not exist yet, create one first, so provider keys stay out of your login keychain:

```sh
security create-keychain -p "$(openssl rand -base64 24)" ~/.agent/agent.keychain-db
security set-keychain-settings ~/.agent/agent.keychain-db   # no auto-lock timeout
```

It locks on reboot; `security unlock-keychain ~/.agent/agent.keychain-db` unlocks it, once per boot rather
than once per session. Keys kept elsewhere: set `PI_BOX_KEYCHAIN` to an absolute path and the reader uses that
file instead. Unset means `~/.agent/agent.keychain-db` — never your login keychain, which would put a password
dialog in front of every provider lookup.

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/sven1103-agent/pi-box-profile/main/bin/bootstrap.sh | sh
```

It downloads the tree at `main`, runs the installer from it, and removes the download. **Read it first** —
`curl … | sh` is a command you should be able to justify, and this one only fetches an archive, refuses
anything that is not a `pi-box-profile-*` folder, and execs `bin/install.sh`. It has no layout of its own, so
the two paths cannot drift.

From a checkout, the same installer with more control:

```sh
bin/install.sh --print             # render and print everything it would write; writes nothing
bin/install.sh                     # write it, then ask Box to resolve it
bin/install.sh --run               # ...then `box run pi-box-profile -- --continue`
bin/install.sh --name other-name   # install under another profile name
bin/install.sh --no-verify         # skip `box profile show`
```

Through the bootstrapper those flags go after `-s --`, which is `sh`'s own separator between its flags and the
script's:

```sh
BOOT=https://raw.githubusercontent.com/sven1103-agent/pi-box-profile/main/bin/bootstrap.sh
curl -fsSL "$BOOT" | sh -s -- --print             # what would be written
curl -fsSL "$BOOT" | sh -s -- --ref <tag>         # a tag or commit, rather than main
curl -fsSL "$BOOT" | sh -s -- --name other-name   # under another profile name
```

`--ref` is the bootstrapper's own flag: pin a tag if you would rather not take whatever `main` is today. And
`--print` still applies the macOS, `/usr/bin/security` and `pi` guards, so it is not a way to inspect the
profile on Linux.

It writes four places, all yours:

| Path | What |
| --- | --- |
| `~/.strands/box/profiles/pi-box-profile/` | the profile and its policy |
| `~/.strands/box/plugins/keychain/` | the secret source |
| `~/.local/bin/keychain-secret` | the reader Box runs on the host |
| `~/.config/pi-box-profile/projection/` | `models.json` and `auth.json` |

Re-running it overwrites the profile's two files, and that is the point: this repository **is** the profile, so
re-running it is how a change here reaches your machine. Edit the files here, never the copy under
`~/.strands`.

### The model a session starts on

`bin/render.mjs` writes `litellm/deepseek-ai/DeepSeek-V4.1-Flash-1017` into `agent-args`, because `@box/pi`
drops `defaultModel` and `enabledModels`, and a boxed pi would otherwise take the first model in `models.json`.
If that endpoint is not yours, change it before installing:

```sh
node bin/render.mjs --model provider/model    # or --no-model, and pi takes the first in models.json
node bin/render.mjs --projection DIR          # point the storage sources somewhere else
node bin/render.mjs --name other-name         # render under another [profile] name
```

`agent-args` is appended to the pack's own arguments, and `box run <profile> -- ...` after that, so a model
named here is a default you can still override per run.

## Run a session

```sh
box run pi-box-profile                  # start pi inside the box
box run pi-box-profile -- --continue    # ...with pi's own flags after `--`
box profile show pi-box-profile         # resolve it for this directory, start nothing
```

`box run` reads each route's secret before it starts the workload, so a missing keychain item stops the run
there, naming the reference — better than an authentication error from a provider later. Anything that
launches Box for you passes the profile **by name** in the same way; this repository is the profile, not the
launcher.

## Test it in a box

Every check in this repository reads a **resolved profile** or drives the reader on the host. None starts a
session, so none can tell you whether `git` runs, whether `gh` is admitted, or whether the credential GitHub
receives is the one the reader returned. `bin/selftest.sh` closes that gap by running the questions **inside a
real box** — either straight from the repository, or without a checkout:

```sh
sh bin/selftest.sh                    # from a checkout
curl -fsSL https://raw.githubusercontent.com/sven1103-agent/pi-box-profile/main/bin/selftest-remote.sh | sh
```

It installs a **throwaway** profile — same packs, routes, plugin and storage as the real one, so the same
grants and the same credential — swaps in [`checks/selftest/inside-box.sh`](checks/selftest/inside-box.sh),
runs it, then removes the profile. Each property prints `PASS` or `FAIL`, and a `FAIL` names the fix:

```
PASS  git: /opt/homebrew/Cellar/git/2.56.1/bin/git (git version 2.56.1)
PASS  git identity: sven1103-agent <sven1103-agent@users.noreply.github.com>
PASS  GH_TOKEN: placeholder present (52 chars, gateway substitutes on the way out)
PASS  github: authenticated as sven1103-agent
ALL CHECKS PASSED
```

The exit status is the number of failed properties. `--print` shows the profile it would run without starting
anything, and `--keep` leaves it installed to rerun by hand; the remote script takes `--ref <tag>`.

**It must run from a plain terminal**: a box cannot be created from inside an existing sandbox (Seatbelt does
not nest), and the script checks for that first and says so.

The last line matters most — `github: authenticated as …` is the only check where the token leaves the box and
GitHub answers, so it is the only one that proves reader, route, gateway and scopes together.

## The check suite

```sh
npm run check:static    # static and render: offline, any OS, from a fresh clone
node checks/prepare.mjs # stage the profile into /tmp for the checks that need Box
npm run check:host      # host and exec: needs box, pi and a keychain
node checks/run.mjs     # every kind
```

`host` and `exec` skip until `checks/prepare.mjs` has staged the profile. A skip on a machine that has Box is
usually that, not a missing tool — each skip prints its reason.

| Kind | Needs | Answers |
| --- | --- | --- |
| `static` | nothing | does the repository contradict itself |
| `render` | node | does the renderer produce what the checks assume |
| `bootstrap` | node, macOS, `sh` | does the install a reader types write all four locations, and clean up after itself |
| `host` | `box`, a keychain, a staged profile, `pi` for one check | does Box agree with the profile, does a real run read every key, and is a boxed commit signed |
| `exec` | `box`, a staged profile | does Box still *refuse* the profiles this repository avoids writing |
| `runner` | node | is the runner itself honest — do repeated `--kind` flags accumulate, does a typo fail loudly |

84 checks: 40 static, 9 render, 8 bootstrap, 18 host, 5 exec, 4 runner. A check's `why` field says what
breaks silently when it stops holding, and a skip is counted separately from a pass: a run where everything
skipped prints *"Nothing was verified"* rather than passing quietly.

```
node checks/run.mjs --kind host     one kind; repeat --kind to select several
node checks/run.mjs --only routes   ids and titles containing a substring
node checks/run.mjs --list          what exists, without running it
node checks/run.mjs --json          machine-readable, for CI
```

## Change the profile

| I want to | Edit |
| --- | --- |
| close another path on the host | `[filesystem] deny` in [`profile/profile.toml`](profile/profile.toml) |
| let a session reach another host | a new `[egress.<name>]` in [`projection/routes.toml`](projection/routes.toml) |
| let a program an MCP server starts run | `[mcp.<name>.filesystem]` in [`profile/profile.toml`](profile/profile.toml) — an agent grant does not reach a server's sandbox |
| give a session another provider | `projection/models.json` and `projection/auth.json`, then a route |
| keep another pi setting past the pack's filter | the `keep` list in `profile/profile.toml` |
| change what the box's shell may do | [`profile/policy.dw`](profile/policy.dw) |

A path deny belongs in `[filesystem]`, never in `policy.dw` — a rule there binds only the box's shell, so it
would confine a shell nobody uses while the agent's own file tools stayed open. Two checks refuse that
mistake. When you change a file, add or update a check that can fail, then re-run the suite; see
[CONTRIBUTING.md](CONTRIBUTING.md).

## Git and GitHub in a box

A session can commit, push and use `gh`. Four pieces make that work:

- **Identity, from the agent tree.** A boxed commit is authored by the **agent identity** read from
  `~/.agent/gitconfig` (or `$PI_CENTRAL_AGENT_ROOT/gitconfig`), never from your `~/.gitconfig`. Getting this
  wrong is silent: `git config --global` reads the *human's* file in a plain terminal, so every commit would
  have succeeded under your own work name and address. The renderer reads that tree read-only and never writes
  it; an empty identity is refused rather than defaulted to the pack's `Box Workload`.
- **Push over HTTPS.** `@box/git` rewrites `git@github.com:` to HTTPS before SSH is considered, and `~/.ssh` is
  denied. The token is the one `gh auth login` already stored, read on the host by the plugin — nothing is
  exported and no token is written into any file here.
- **The `@box/gh` pack**, without which there is no `[tool.gh]` table and therefore no spawn permit: every
  `gh` call is refused with `No permit policy matched`, which reads as a policy to widen rather than as a pack
  that is missing.
- **The wrapper, decoded.** `gh auth login` stores `go-keyring-base64:<base64>`, so the reader decodes it —
  otherwise the box sends the wrapper and gets a 401. Provider keys are plaintext and pass through untouched.

### Commit signing

Boxed commits are signed with the agent identity's key, the one `~/.agent/gitconfig` names as
`user.signingkey`. `bin/install.sh` copies it and its `allowed_signers` to
`~/.local/share/pi-box-profile/signing/` at mode `0600`, and the profile grants the git tool that directory.
Three traps, each of which reports something other than its cause:

| Trap | What you see |
| --- | --- |
| the key sits in the box's **storage** | `dropped … from tool git: not on this host`, then `Couldn't load public key …: No such file or directory` |
| the copy is **group-readable** | `Permissions 0644 for 'key' are too open`, reported as a failed commit |
| `ssh-keygen` is **not granted** | `cannot run ssh-keygen: No such file or directory`, on a tool whose `PATH` names `/usr/bin` |

The identity is stated twice and has to be: `GIT_AUTHOR_NAME` and friends decide what a commit *carries*,
because git reads the environment before any config, but `git config --list` omits command-line config
entirely — so a session's `user.name` looked absent while commits were authored correctly. `GIT_CONFIG_GLOBAL`
therefore also points at a real file the installer writes. Do **not** write `GH_TOKEN` or `GIT_GITHUB` into
`[agent.env]`: a literal there replaces the placeholder Box provisions across the whole box, and the gateway
then gets a literal string instead of a token.

Not given: SSH **transport**. A box cannot carry it — the gateway handles HTTP/HTTPS only, and the SSH key is
used for signing, not for connecting.

### MCP servers

Box declares the servers in **your own** `~/.pi/agent/mcp.json`; the profile only turns the import on with
`pi.import-mcp = true`. That key is not decoration — the pack's input defaults to false, so a profile without
it starts pi with no servers and reports nothing. The profile also carries one `[[storage.files]]` row copying
that file to where pi actually reads it, because the import writes to the pack's directory (ADR-0003).

A server that binds a port needs the loopback permit in `policy.dw`: **`localhost`, `127.0.0.1` and `::1` on
ports 3100–3199**, and nothing else on loopback. Box forbids loopback at every other level, so this is a
deliberate narrow exception. Playwright binds `::1` rather than `127.0.0.1`, which is why all three names are
there. The browser a server launches is permitted by `[mcp.playwright.filesystem]`, on the server's own table:
a stdio server runs in its own sandbox, and an agent grant does not reach it. To change the band, edit the one
rule in [`profile/policy.dw`](profile/policy.dw) and re-run `bin/install.sh`.

## When Box refuses the profile

`install.sh` ends with `box profile show <name>`, and Box's message names the key or the path. It is usually
one of these:

| The message names | Cause | Fix |
| --- | --- | --- |
| the box home, or the workspace | a host program or a storage source in a place a box can write | `install.sh` avoids both; you edited a copy under `~/.strands` by hand |
| `lie in the box home` on a storage source | a projection left inside `~/.strands/box` | re-run `install.sh`; the projection belongs in `~/.config/pi-box-profile/projection/` |
| `holds a placeholder; a value is literal` | `[options]` was given a `${{ home }}/...` value | name the reader in the plugin's `search` list instead |
| an unknown key in the *next* table | a bare key written below the first `[table]` | move `plugins`, `packs`, `policies` and `agent-args` to the top |
| `sync = true` works only on a row without | a `[[storage.files]]` row combining `sync` with `keep` | drop one of the two |

`box profile show` resolves a profile *for a directory* and refuses `$HOME` itself, so run it from a project
folder.

## What is in here

```
profile/profile.toml      what is closed, what is open, how pi is configured (a template; render.mjs fills it)
profile/policy.dw         the Dogwood rules: the box's shell, /dev/null, and one loopback band
plugin/keychain/          the secret source; reads one keychain item on the HOST
projection/models.json    the providers a boxed pi can see, as placeholders
projection/auth.json      one credential entry per route that carries a secret
projection/routes.toml    seven [egress.<name>] routes
bin/render.mjs            fills the placeholders, the model line and the git identity
bin/install.sh            installs under paths you own, then asks Box
bin/bootstrap.sh          fetches the tree and execs install.sh, for `curl | sh`
bin/selftest.sh           runs the questions inside a real box
checks/                   the suite: static, render, bootstrap, host, exec and runner
```

The projection is a separate artifact from the profile because `@box/pi` copies neither `models.json` nor
`auth.json`, and its `settings.json` filter drops the provider and the model.

Not in this repository: **the keychain items** (you create them; the checks verify a lookup resolves and print
only a byte count), and **a provider's model list** captured from its endpoint — `projection/models.json` is
hand-kept.

## Where the reasoning lives

- [`docs/TRAPS.md`](docs/TRAPS.md) — every hard limit this profile is shaped around, with the command that
  produced it. If a session fails in a way that looks like a missing grant, look here first; Box's own message
  usually names a socket or a key rather than the cause.
- [`docs/decisions/`](docs/decisions/) — one file per shape a future reader would otherwise re-derive.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — a change needs a check that can fail.
- [`CHANGELOG.md`](CHANGELOG.md) and [`docs/RELEASING.md`](docs/RELEASING.md) — what changed, and how a release
  is finished.

## License

MIT.
