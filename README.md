# pi-box-profile

A working [Strands Box](https://github.com/strands-agents/box) profile for the [pi coding agent](https://pi.dev).

```sh
curl -fsSL https://raw.githubusercontent.com/sven1103-agent/pi-box-profile/main/bin/bootstrap.sh | sh
```

That is the whole install. It needs no checkout, writes four paths under your home, and then asks Box to
resolve the profile — if Box refuses, it says which key to fix.

Three things it expects: **macOS**, **Box**, and **pi from npm**. The provider keys it reads have to be in
your keychain already, one item per service — see [create the keychain
items](#create-the-keychain-items) if they are not. What the profile does is [below](#what-it-does).

[Strands Box](https://strandsagents.com/box) runs an AI agent in a sandbox that restricts what it can execute, read, write and reach on the network. A **profile** is how you tell it what this particular agent may do, and a Box profile is a self-contained document: the deny lists, the routes, the agent command and its storage. This repository is one such document, written for pi, with the suite that proves it still holds.

If you want to see whether a real Box profile is something you could run: the document is
[`profile/profile.toml`](profile/profile.toml), it resolves against box 0.3.3, and CI runs it on macOS against a real keychain.

A Box profile is also a document whose failures are all silent: Box accepts one that reaches no host, starts pi with no models, denies nothing for reading while denying it for writing, or carries a credential for a provider it has no route for. That is why the suite sits beside the profile, and why "make sure it still holds" below is not optional advice. For why the profile is shaped this way, read [`docs/TRAPS.md`](docs/TRAPS.md) and the records in [`docs/decisions/`](docs/decisions/).

## What it does

A session runs under [`@box/pi`](https://github.com/strands-agents/box/blob/main/resources/packs/pi/pack.toml), so pi runs inside a Strands Box. The profile closes the host's credential surfaces through `[filesystem] deny` — the one place Box enforces a deny for the agent's own file tools too.

Provider keys are never in the box. A route names a `keychain://` reference, and a small **plugin** — Box's word for a program that runs on the host, outside the sandbox, with your own sign-in — reads that item and hands Box the value. Inside the box the variable holds a placeholder, and in [Box's words](https://github.com/strands-agents/box/blob/main/docs/cli/profiles.md#hosts-and-credentials) *"the box puts the real token in its place as a request leaves."* This profile is what wires pi's providers into that mechanism.

That is the whole shape: Box confines, the profile governs, the plugin injects. Nothing here re-implements any of it.

## Before you start

| What | Why | Install |
| --- | --- | --- |
| macOS | the reader calls `/usr/bin/security`; Box on Linux reads no keychain | — |
| Node ≥ 22.19 | `engines` in `package.json`; the scripts and checks are ESM | — |
| Strands Box | it resolves and runs the profile | `brew install --cask strands-agents/tap/box`, or [the installer](https://github.com/strands-agents/box#install) |
| pi, from npm | `@box/pi` runs `<root>/cli.js`. The managed installer puts a `/bin/sh` launcher there instead, and the pack then stops at `agent.command.2` | `npm install --global @earendil-works/pi-coding-agent` |

`bin/install.sh` refuses to start without these and names the one that is missing.

## Create the keychain items

Each route with a credential names one keychain item, and nothing here creates them. This is the step
that is easy to skip, because installing the profile succeeds without it: `install.sh` resolves the
secret *source* and reads no secret. The miss shows up later, as a run that stops with `B0113` naming
the reference.

The routes name three services in `~/.agent/agent.keychain-db`:

```sh
for service in litellm openrouter opencode-go-private; do
  security add-generic-password -s "$service" -a "$(whoami)" -w "<value>" ~/.agent/agent.keychain-db
done
```

**GitHub is different, and the difference is the point.** The two GitHub routes read the item
`gh:github.com`, which `gh auth login` already created on a machine set up for the agent account.
Nothing here creates it, because that item is a GitHub token with an expiry and a scope that
`gh auth login` maintains and a `security add-generic-password` copy would not:

```sh
gh auth login                          # as the agent account
security find-generic-password -ws 'gh:github.com' ~/.agent/agent.keychain-db >/dev/null \
  && echo 'present' || echo 'absent: git push and the GitHub API stay unauthenticated in a box'
```

It is optional on purpose. A machine without it still installs and still starts a run: the two
GitHub routes then have no item to read. That is why they are the only routes whose absence is a
loss of capability rather than a refused start - `box run` stops on `B0113` for a route whose item
is missing, so a profile cannot ship one unconditionally.

If that file does not exist yet, create one first, so provider keys stay out of your login keychain:

```sh
security create-keychain -p "$(openssl rand -base64 24)" ~/.agent/agent.keychain-db
security set-keychain-settings ~/.agent/agent.keychain-db   # no auto-lock timeout
```

It locks on reboot; `security unlock-keychain ~/.agent/agent.keychain-db` unlocks it, once per boot
rather than once per session.

**Keys kept elsewhere.** Set `PI_BOX_KEYCHAIN` to an absolute path and the reader uses that file
instead:

```sh
export PI_BOX_KEYCHAIN=$HOME/.other/keychain-db
```

The reader names a file rather than consulting the search list, so an unset variable means
`~/.agent/agent.keychain-db` — never your login keychain, which would put a password dialog in front of
every provider lookup.

## Install the profile

No checkout needed:

```sh
curl -fsSL https://raw.githubusercontent.com/sven1103-agent/pi-box-profile/main/bin/bootstrap.sh | sh
```

It downloads the tree at `main`, runs the installer from it, and removes the download. **Read it first** —
`curl … | sh` is a command you should be able to justify, and what this one does is short: fetch an archive,
refuse anything that is not a `pi-box-profile-*` folder, exec `bin/install.sh` from inside it. It has no
layout of its own.

Because it runs the same `bin/install.sh` a checkout has, the two paths cannot drift: it is one installer,
and the bootstrapper only supplies the files.

From a checkout, the same thing with more control:

```sh
bin/install.sh --print             # render and print everything it would write; writes nothing
bin/install.sh                     # write it, then ask Box to resolve it
bin/install.sh --run               # ...then `box run pi-box-profile -- --continue`
bin/install.sh --name other-name   # install under another profile name
bin/install.sh --no-verify         # skip `box profile show`
```

Through the bootstrapper those flags go after `-s --`, which is `sh`'s own separator between its flags and
the script's:

```sh
BOOT=https://raw.githubusercontent.com/sven1103-agent/pi-box-profile/main/bin/bootstrap.sh
curl -fsSL "$BOOT" | sh -s -- --print             # what would be written
curl -fsSL "$BOOT" | sh -s -- --ref <tag>         # a tag or commit, rather than main
curl -fsSL "$BOOT" | sh -s -- --name other-name   # under another profile name
```

`--ref` is the bootstrapper's own flag: pin a tag if you would rather not take whatever `main` is today.

It writes four places, all yours:

| Path | What |
| --- | --- |
| `~/.strands/box/profiles/pi-box-profile/` | the profile and its policy |
| `~/.strands/box/plugins/keychain/` | the secret source |
| `~/.local/bin/keychain-secret` | the reader Box runs on the host |
| `~/.config/pi-box-profile/projection/` | `models.json` and `auth.json` |

`--print` still applies the macOS, `/usr/bin/security` and `pi` guards, so it is not a way to inspect
the profile on Linux.

Re-running `install.sh` overwrites the profile's two files. That is the point: this repository **is**
the profile, so re-running it is how a change here reaches your machine. Edit the files here, never the
copy under `~/.strands`.

### The model a session starts on

`bin/render.mjs` writes `litellm/deepseek-ai/DeepSeek-V4.1-Flash-1017` into `agent-args`, because
`@box/pi` drops `defaultModel` and `enabledModels`, and a boxed pi would otherwise take the first model
in `models.json`. If that endpoint is not yours, change it before installing:

```sh
node bin/render.mjs --model provider/model    # or --no-model, and pi takes the first in models.json
node bin/render.mjs --projection DIR          # point the storage sources somewhere else
node bin/render.mjs --name other-name         # render under another [profile] name
```

`agent-args` is appended to the pack's own arguments, and `box run <profile> -- ...` is appended after
that, so a model named here is a default you can still override per run.

## Run a session

```sh
box run pi-box-profile                  # start pi inside the box
box run pi-box-profile -- --continue    # ...with pi's own flags after `--`
box profile show pi-box-profile         # resolve it for this directory, start nothing
```

`box run` reads each route's secret before it starts the workload, so a keychain item that is
missing stops the run there, naming the reference. That is the intended failure: better than an
authentication error from a provider later.

Anything that launches Box for you passes the profile **by name** in the same way. This repository
is the profile, not the launcher, so there is nothing to install into an orchestrator beyond the
name `pi-box-profile`.

## Test it in a box, before trusting a session

Every check in this repository reads a **resolved profile** or drives the reader on the host. None of
them starts a session, so none of them can tell you whether `git` runs, whether `gh` is admitted, or
whether the credential GitHub receives is the one the reader returned. Those are the failures you meet
one relaunch at a time.

`bin/selftest.sh` closes that gap by running the questions **inside a real box**. It needs the
repository beside it — it renders the profile and copies the in-box script — so there are two ways in:

```sh
# no checkout (the way the profile was installed):
curl -fsSL https://raw.githubusercontent.com/sven1103-agent/pi-box-profile/main/bin/selftest-remote.sh | sh

# from a checkout:
sh bin/selftest.sh
```

The first downloads the tree at `main`, runs the same script from it, and removes it. There is one
self-test, not a second copy that could drift. Both take `--print` and `--keep`, and the remote one
takes `--ref <tag>`.

It installs a **throwaway** profile — same packs, routes, plugin and storage rows as the real one, so
the same grants and the same credential — replaces only the agent command with
[`checks/selftest/inside-box.sh`](checks/selftest/inside-box.sh), runs it, and removes the profile.
Each property prints `PASS` or `FAIL`, and a `FAIL` names the fix:

```
PASS  git: /opt/homebrew/Cellar/git/2.56.1/bin/git (git version 2.56.1)
PASS  git identity: sven1103-agent <sven1103-agent@users.noreply.github.com>
PASS  gh: /opt/homebrew/Cellar/gh/2.106.1/bin/gh (gh version 2.106.1)
PASS  GH_TOKEN: placeholder present (52 chars, gateway substitutes on the way out)
PASS  github: authenticated as sven1103-agent
ALL CHECKS PASSED
```

The exit status is the number of failed properties. `--print` shows the profile it would run without
starting anything, and `--keep` leaves the profile installed so you can rerun it by hand.

**It must run from a plain terminal.** A box cannot be created from inside an existing sandbox
(C1 — Seatbelt does not nest), and the error Box gives names a socket rather than the sandbox, so the
script checks for this first and says so.

The last line is the one that matters most: `github: authenticated as …` is the only check that proves
the whole chain — reader, route, gateway, scopes — because it is the only one where the token leaves
the box and GitHub answers.

## Make sure it still holds

```sh
npm run check:static    # static and render: offline, any OS, from a fresh clone
node checks/prepare.mjs # stage the profile into /tmp for the checks that need Box
npm run check:host      # host and exec: needs box, pi and a keychain
node checks/run.mjs     # every kind
```

`host` and `exec` skip until `node checks/prepare.mjs` has staged the profile. A skip on a machine
that has Box is usually that, not a missing tool — each skip prints its reason.

### The six check kinds

| Kind | Needs | Answers |
| --- | --- | --- |
| `static` | nothing | does the repository contradict itself |
| `render` | node | does the renderer produce what the checks assume |
| `bootstrap` | node, macOS, `sh` | does the install a reader types write all four locations, and clean up after itself |
| `host` | `box`, a keychain, a staged profile, `pi` for one check | does Box agree with the profile, and does a real run read every key |
| `exec` | `box`, a staged profile | does Box still *refuse* the profiles this repository avoids writing |
| `runner` | node | is the runner itself honest — do repeated `--kind` flags accumulate, does a typo fail loudly |

84 checks: 40 static, 9 render, 8 bootstrap, 18 host, 5 exec, 4 runner. A check's `why` field says what breaks
silently when it stops holding, and a skip is counted separately from a pass: a run where everything
skipped prints *"Nothing was verified"* rather than passing quietly.

### Runner flags

```
node checks/run.mjs                 every kind
node checks/run.mjs --kind host         one kind; repeat --kind to select several
node checks/run.mjs --only routes       ids and titles containing a substring
node checks/run.mjs --list              what exists, without running it
node checks/run.mjs --json              machine-readable, for CI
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

A path deny belongs in `[filesystem]`, never in `policy.dw` — a rule there binds only the box's shell,
so it would confine a shell nobody uses while the agent's own file tools stayed open. Two checks refuse
that mistake.

When you change a file, add or update a check that can fail, then re-run the suite. See
[CONTRIBUTING.md](CONTRIBUTING.md).

## Git and GitHub in a box

A session can commit, push and use `gh`. Three pieces make that work, and the first was broken in a
way nothing reported.

**Identity.** A boxed commit is authored by the **agent identity**, read from the agent tree's own
gitconfig (`~/.agent/gitconfig` by default, or `PI_CENTRAL_AGENT_ROOT`), never from your `~/.gitconfig`.

That distinction is the whole point, and getting it wrong is silent. The renderer first used
`git config --global`, which in a plain terminal reads `~/.gitconfig` — the **human's** file — so a boxed
commit was authored

```
Sven Fillinger <sven.fillinger@qbic.uni-tuebingen.de>
```

where the agent tree says `sven1103-agent`. Every commit would have succeeded with your work name and
address on it. `git config --global` also follows whichever `GIT_CONFIG_GLOBAL` a shell happens to
export, so the same checkout produced different identities depending on who ran it — the file is now
read by `--file` with a named path.

An **empty** identity in the agent gitconfig is refused rather than defaulted: the pack's
`Box Workload` is a valid commit by the wrong author, and nothing reports it.

The renderer reads the agent tree read-only; it never writes it (ADR-0010).

**Push, over HTTPS.** `git@github.com:` is rewritten to HTTPS by `@box/git` before SSH is ever
considered, and `~/.ssh` is denied, so the box pushes over HTTPS. The token is the one `gh auth login`
already stored, read on the host by the keychain plugin — nothing is exported and no token is written
into any file here.

**The GitHub API.** `gh` needs a second route shape for the same token, because the API wants
`Authorization: token <t>` while git wants a password pair. It also needs the **`@box/gh` pack** in
`packs`: without it there is no `[tool.gh]` table and therefore no spawn permit, and every `gh` call is
refused with `No permit policy matched` — which reads as a policy that needs widening rather than as a
pack that is missing.

**The token is wrapped.** `gh auth login` stores `go-keyring-base64:<base64>`, so the keychain reader
decodes it before Box sees it — otherwise the box sends the wrapper and gets a 401. Provider keys are
plaintext and pass through untouched. Do **not** write `GH_TOKEN` or `GIT_GITHUB` into `[agent.env]`:
a literal there replaces the placeholder Box provisions across the whole box, and the gateway then gets
a literal string instead of a token.

What this does *not* give you is SSH **transport**. A box cannot carry it: the egress gateway handles
only HTTP/HTTPS, and `@box/git` rewrites GitHub SSH remotes to HTTPS rather than trying. The SSH key is
still used — for **signing**.

**Commit signing.** Boxed commits are signed with the agent identity's key, the one `~/.agent/gitconfig`
names as `user.signingkey`. `bin/install.sh` copies it and its `allowed_signers` to
`~/.local/share/pi-box-profile/signing/` at mode `0600`, and the profile grants the git tool that
directory. Three traps, each of which reports something other than its cause:

| Trap | What you see |
| --- | --- |
| the key sits in the box's **storage** | `dropped … from tool git: not on this host`, then `Couldn't load public key …: No such file or directory` — grants resolve at start-up, storage folders are created later |
| the copy is **group-readable** | `Permissions 0644 for 'key' are too open`, which git reports as a failed commit |
| `ssh-keygen` is **not granted** | `cannot run ssh-keygen: No such file or directory`, on a tool whose `PATH` names `/usr/bin` |

The key is copied rather than granted in place because `~/.agent` is denied for every workload, and Box
refuses a grant that reaches a credential store. The self-test makes a real signed commit and reports
git's own `%G?` verdict.

**The identity is stated twice, and it has to be.** `GIT_AUTHOR_NAME` and friends in `[tool.git.env]`
decide what a commit *carries*, because git reads the environment before any config. But
`git config --list` **omits command-line config entirely**, so the same identity delivered only that way
is invisible to `git config`, to a hook, to a script and to `gh` — a session reported *"Notably absent:
user.name and user.email"* while commits were authored correctly. `GIT_CONFIG_GLOBAL` therefore points at
a real file, `~/.local/share/pi-box-profile/signing/gitconfig`, written by the installer:

```console
$ git config --list --show-origin
file:.../signing/gitconfig	user.name=sven1103-agent
file:.../signing/gitconfig	user.email=sven1103-agent@users.noreply.github.com
file:.../signing/gitconfig	user.signingkey=.../signing/github_login_ed25519
```

Both are set, they agree, and the environment still wins where they overlap.

## MCP servers

Box declares the servers in **your own** `~/.pi/agent/mcp.json` — the profile does not list them, and it
does not need to when you add one. What the profile does is turn the import on:

```toml
[options]
pi.import-mcp = true
```

That key is not decoration. The pack's input **defaults to false**, so a profile without it starts pi with
no MCP servers at all, and nothing reports a problem: `box profile show` prints `pi.import-mcp "false"
(default)` and simply lists no server, which reads the same as a machine that has none.

With it on, `box profile show <name>` prints each server and where it came from:

```
pi.import-mcp        "true"  (your profile)
copy ~/.pi/agent/mcp.json -> agent/pi/mcp.json (will copy)
mcp      playwright declared from ~/.pi/agent/mcp.json
```

**Both lines are needed, and they do different jobs.** The `mcp` line is Box's declaration: it writes the
whole `[mcp.playwright]` table — command, environment, npm cache inside the box's storage, filesystem
grants and the `deny` list. It does *not* put the file where pi reads it.

That is the second line. The pack's import has a fixed target, `agent/mcp.json`, which resolves to
`.../storage/<profile>/default/agent/agent/mcp.json` — while this profile redirects pi to `.../agent/pi`
(ADR-0003). pi reads its servers from **its own** agent directory, so without the copy row the box reports
the server as declared and the session starts with none. `pi mcp list` says so plainly:

```
$ PI_CODING_AGENT_DIR=/tmp/empty pi mcp list
No MCP servers configured. Add them to /tmp/empty/mcp.json or .pi/mcp.json.

$ PI_CODING_AGENT_DIR=/tmp/with-mcp pi mcp list
playwright: connected, 25 tools (codemode, global)
```

So the profile carries one `[[storage.files]]` row copying `~/.pi/agent/mcp.json` to `pi/mcp.json`. It is
still one source of truth — your file — and adding a server to it needs no edit here.

A static check cannot see this, because whether the file arrives is a property of Box's resolution.
`the-agent-directory-receives-an-mcp-json` resolves the profile and asserts the copy target lands inside
`PI_CODING_AGENT_DIR`, and that the server is still declared. It is a `host` check, so it skips without
`box` — which is the point: this defect was invisible to a suite that only read files.

### A server that listens on a port

Playwright MCP with `--port`, or any SSE bridge, binds a port on this machine and the agent connects back.
The box refuses that connection unless `policy.dw` permits it, and a route cannot — a route names a remote
host.

The profile permits **`localhost`, `127.0.0.1` and `::1` on ports 3100–3199**, and nothing else on
loopback:

```json
{ "mcpServers": { "playwright": { "command": "npx",
  "args": ["-y", "@playwright/mcp@latest", "--isolated", "--port", "3100"] } } }
```

Three measured points:

- **Playwright binds `::1`, not `127.0.0.1`.** On one run, `curl 127.0.0.1:<port>` returned nothing and
  `curl [::1]:<port>` returned 200. A permit naming only `127.0.0.1` reads as correct and never matches.
- **A port outside 3100–3199 is denied**, so pick from that band or widen the range deliberately.
- **Box forbids loopback at every level**, including its own maximally-permissive `open` policy. This is
  an explicit narrow exception, and `policy-grants-no-network` fails if it ever covers a non-loopback host
  or loses either bound.

To change the band, edit the one rule in [`profile/policy.dw`](profile/policy.dw) and re-run
`bin/install.sh`.

### The browser the server launches

An MCP server runs in **its own** sandbox. `[agent.filesystem]` grants do not reach it, and
`box profile show` does not list a server's grants, so a browser Playwright starts is permitted by
`[mcp.<name>.filesystem]` or by nothing.

Without that grant the server starts and answers, and then Chrome aborts before a page opens:

```
Library not loaded: @executable_path/../Frameworks/Google Chrome Framework.framework/
  Versions/<v>/Libraries/libaperitif.dylib
Reason: tried: '.../libaperitif.dylib' (blocked by sandbox)
```

Every `browser_*` tool then fails with `Target page, context or browser has been closed`, because they
all share one launch. The profile carries the grant, on the server's table:

```toml
[mcp.playwright.filesystem]
read = [
  { path = "/Applications/Google Chrome.app", optional = true, when = "macos" },
]
```

Four measured points:

- **`read` is the whole grant.** A server table takes six lists and refuses `exec` **by name** — *"a stdio
  MCP server runs its whole toolchain through broad exec on macOS, so it states no `exec` list"*. Writing
  one is a profile Box will not load, and `render-grants-the-browser-to-the-mcp-server-that-starts-it`
  refuses it first.
- **Putting it in `[agent.filesystem]` changes nothing.** A grant there looks right, resolves, and leaves
  the browser exactly as blocked — the server's sandbox is not the agent's.
- **A bare path grants nothing on a machine without Chrome, and Box says nothing.** An absent path in a
  server's `read` list resolves without a word, so `optional = true` is what keeps the entry honest:
  measured, an absent `optional` entry is dropped from the resolved table and a present one is kept.
  `when = "macos"` keeps a Linux run from carrying a macOS path.
- **The network side needs no table.** A stdio server is gateway-contained by default, so Box sets
  `HTTPS_PROXY` for it. Chrome is *not* configured from that variable — it reads a proxy from macOS
  network settings — so the profile asserts the default containment and does not claim more.
  `merged-mcp-server-holds-the-browser-grant-and-keeps-its-egress-contained` fails if a table turns
  `contain_egress` off, which would give the browser a direct connection with no decision and no record.

A different browser needs a different path in that list. Playwright's own `--browser` and
`--executable-path` flags are MCP *launch* options, so they are set in your `~/.pi/agent/mcp.json`, not
here.

## When Box refuses the profile

`install.sh` ends with `box profile show <name>`, and Box's message names the key or the path. It is
usually one of these:

| The message names | Cause | Fix |
| --- | --- | --- |
| the box home, or the workspace | a host program or a storage source in a place a box can write | `install.sh` avoids both; you edited a copy under `~/.strands` by hand |
| `lie in the box home` on a storage source | a projection left inside `~/.strands/box` | re-run `install.sh`; the projection belongs in `~/.config/pi-box-profile/projection/` |
| `holds a placeholder; a value is literal` | `[options]` was given a `${{ home }}/...` value | name the reader in the plugin's `search` list instead |
| an unknown key in the *next* table | a bare key written below the first `[table]` | move `plugins`, `packs`, `policies` and `agent-args` to the top |
| `sync = true` works only on a row without | a `[[storage.files]]` row combining `sync` with `keep` | drop one of the two |

`box profile show` resolves a profile *for a directory* and refuses `$HOME` itself. Run it from this
repository or any project folder. Full detail, with the command that produced each limit, is in
[`docs/TRAPS.md`](docs/TRAPS.md).

## What is in here

```
profile/profile.toml         the template: what is closed, what is open, how pi is configured
profile/policy.dw            the Dogwood rules: permits for the shell and /dev/null, nothing else
plugin/keychain/             the secret source; reads one keychain item on the HOST
projection/models.json       the providers a boxed pi can see, as $VAR placeholders
projection/auth.json         one credential entry per route that carries a secret
projection/routes.toml       five [egress.<name>] routes: three with a keychain reference, two open
bin/render.mjs               fills the placeholders and appends the routes
bin/install.sh               installs under paths you own, then asks Box
bin/bootstrap.sh             fetches the tree and execs install.sh, for `curl | sh`
checks/                      the suite: static, render, bootstrap, host, exec and runner
```

The projection is a separate artifact from the profile because `@box/pi` copies neither `models.json`
nor `auth.json`, and its `settings.json` filter drops the provider and the model. Those two files and a
second agent directory are what close that gap.

## Not in this repository

- **The keychain items.** You create them; the checks verify a lookup resolves and print only a byte
  count.
- **A provider's model list, captured from its endpoint.** `projection/models.json` is hand-kept.

## License

MIT.
