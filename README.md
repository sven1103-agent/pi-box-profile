# pi-box-profile

A working [Strands Box](https://github.com/strands-agents/box) profile for the [pi coding agent](https://pi.dev).
It lets a sandboxed pi reach your model providers and GitHub, sign its own commits, and keeps your keys
outside the box.

```sh
curl -fsSL https://raw.githubusercontent.com/sven1103-agent/pi-box-profile/main/bin/bootstrap.sh | sh
```

That is the whole install. It needs no checkout, writes five locations under your home, and then asks Box to
resolve the profile — if Box refuses, the message names the key to fix. It expects **macOS**, **Box**, **pi
from npm**, and one keychain item per provider you route. `PI_BOX_KEYCHAIN` names the keychain file if your
keys live somewhere other than `~/.agent/agent.keychain-db`.

## What a profile is, and what this repository holds

A **profile** tells Box what one agent may execute, read, write and reach. It is a self-contained document —
deny lists, network routes, the agent command, its storage — and it runs nothing itself. Box confines the
session; the profile decides which of Box's decisions apply to this agent.

This repository holds four things:

| Path | What it is |
| --- | --- |
| `profile/profile.toml`, `profile/policy.dw` | the profile **template**, with placeholder values to fill |
| `bin/render.mjs`, `bin/install.sh` | the **renderer** and the installer that turn the template into a profile |
| `checks/` | the check suite that keeps the profile honest |
| `docs/` | the detail: install, reference, traps, decisions |

## The template, the renderer, and the installed profile

Box reads a profile from `~/.strands/box/profiles/<name>/profile.toml`. That file cannot be committed as is,
because some of its values belong to your machine: where your signing key and gitconfig live, where the
provider projection is, your agent's git identity, and the model line. So the repository keeps a **template**
with placeholders, and a small script — the **renderer** — fills them in on your machine.

```
profile/profile.toml            bin/render.mjs               ~/.strands/box/profiles/pi-box-profile/profile.toml
(template, reviewed)     ──►    (fills from your machine)   ──►   (what Box runs)
```

| Placeholder | Filled from |
| --- | --- |
| `@@NAME@@` | the profile name: `pi-box-profile`, or `--name` |
| `@@MODEL_LINE@@` | the default model line, or `--model`, or nothing with `--no-model` |
| `@@PROJECTION@@` | `~/.config/pi-box-profile/projection`, or `--projection` |
| `@@SIGNING_DIR@@`, `@@GIT_CONFIG_FILE@@` | `~/.local/share/pi-box-profile/signing` and its `gitconfig` |
| `@@GIT_NAME@@`, `@@GIT_EMAIL@@` | the `[user]` section of your agent gitconfig (`~/.agent/gitconfig`) |
| `@@GIT_READ_PATHS@@`, `@@GIT_WRITE_LINE@@` | the signing directory, plus every parent `.git` listed in `~/.config/pi-box-profile/git-dirs` (read and write, for worktrees) |

The renderer **refuses instead of guessing**. An unfilled placeholder left in the output is a literal path
Box accepts and then copies nothing from; a missing agent identity would author commits as nobody; a
`git-dirs` path that does not exist would be dropped by Box without a message.

Render it yourself, or let the installer do it:

```sh
node bin/render.mjs                 # print the rendered profile
node bin/render.mjs --model P/M     # also --no-model, --name N, --projection DIR, --git-dir DIR
sh bin/install.sh                   # render, then write ~/.strands/box/profiles/<name>/
sh bin/install.sh --print           # also --run, --no-verify, --name N
```

`bin/install.sh` re-renders and overwrites the installed profile every time; that is how a change here reaches
your machine. Values that must survive an install belong in an input the renderer reads — for example
`~/.config/pi-box-profile/git-dirs` or `~/.config/pi-box-profile/projection/` — not in the installed copy.

## What the profile decides

Box confines. The profile governs which decisions apply to this agent. The keychain plugin and Box's gateway
inject credentials, so a provider key is never inside the sandbox:

```mermaid
flowchart LR
  subgraph host["HOST — your session, your sign-in"]
    direction TB
    kc[("keychain item<br/>one per routed provider")]
    rd["keychain-secret<br/>the reader, on the host"]
    kc --> rd
  end
  subgraph box["SANDBOX — Strands Box"]
    direction TB
    ph["each route's key<br/>= a placeholder"]
    pi["pi · git · gh · MCP servers"]
    pi --- ph
  end
  rd -->|secret| gw
  ph -->|request| gw
  gw["Box gateway<br/>does the request carry<br/>the placeholder?"]
  gw ==>|yes: the real token| prov(["provider"])
  gw -.->|no| no["403 blocked by<br/>egress control"]
  classDef plain fill:#ffffff,stroke:#a8b3bd,stroke-width:1px,color:#1f2328
  classDef key fill:#ffffff,stroke:#1f2328,stroke-width:1.5px,color:#1f2328
  classDef gate fill:#eef2f5,stroke:#1f2328,stroke-width:2px,color:#1f2328
  classDef deny fill:#ffffff,stroke:#a8b3bd,stroke-width:1px,stroke-dasharray:5 4,color:#57606a
  classDef endnode fill:#eef2f5,stroke:#1f2328,stroke-width:1.5px,color:#1f2328
  class kc key
  class rd,ph,pi plain
  class gw gate
  class no deny
  class prov endnode
  style host fill:#fafbfc,stroke:#c3ccd4,color:#57606a
  style box fill:#fafbfc,stroke:#c3ccd4,color:#57606a
```

What that gives you:

- **Your credential files cannot be read inside the box** — `~/.ssh`, `~/.agent`, the login keychain,
  `~/.npmrc`, the GitHub CLI's config and cache, and pi's own `auth.json` and `models.json`.
- **No host is reachable unless a route names it**, the model providers included. The routes here reach three
  providers, GitHub over HTTPS, the npm registry, and loopback on ports 3100–3199.
- **A commit is authored by the agent's own identity and signed** with a copy of its key, so a boxed commit
  provably did not come from you.

## Run a session

```sh
box run pi-box-profile                  # start pi inside the box
box run pi-box-profile -- --continue    # with pi's own flags after `--`
box profile show pi-box-profile         # resolve the profile for this directory, start nothing
```

`box profile show` resolves a profile *for a directory* and refuses `$HOME` itself, so run it from a project
folder. `box run` reads each route's secret before the workload starts; a missing keychain item stops the run
and names it. Anything that launches Box for you passes the profile by name in the same way.

## Read further, by task

| I want to | Read |
| --- | --- |
| install it, step by step, with the keychain items | [docs/INSTALL.md](docs/INSTALL.md) |
| every deny, route, flag and variable as a table | [docs/REFERENCE.md](docs/REFERENCE.md) |
| why the profile is shaped this way | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| git, signing, `gh`, push and worktrees inside a box | [docs/GIT-AND-GITHUB.md](docs/GIT-AND-GITHUB.md) |
| MCP servers, ports and the browser they launch | [docs/MCP-SERVERS.md](docs/MCP-SERVERS.md) |
| web search in the box, and where the Brave key lives | [docs/WEB-SEARCH.md](docs/WEB-SEARCH.md) |
| run the checks, or the self-test in a real box | [docs/TESTING.md](docs/TESTING.md) |
| set up the agent tree, identity and signing key | [docs/AGENT-SETUP.md](docs/AGENT-SETUP.md) |
| a limit that cost a debugging session | [docs/TRAPS.md](docs/TRAPS.md) |
| a decision a future reader would re-derive | [docs/decisions/](docs/decisions/) |
| contribute a change | [CONTRIBUTING.md](CONTRIBUTING.md) |

## Checks

Every failure of a profile is silent: Box accepts one that reaches no host, starts pi with no models, or denies
a path for writing while leaving it readable. The check suite is what makes those visible.

```sh
npm run check:static    # static and render: offline, any OS, from a fresh clone
node checks/prepare.mjs # stage the profile into /tmp for the checks that need Box
npm run check:host      # host and exec: needs box, pi and a keychain
```

96 checks: 43 static, 18 render, 8 bootstrap, 18 host, 5 exec, 4 runner. A skip is counted separately from a
pass and prints its reason. [`docs/TESTING.md`](docs/TESTING.md) says what each kind answers.

The suite cannot see whether `git` runs, whether `gh` is admitted, or whether GitHub accepts the token. The
self-test asks those inside a real box:

```sh
sh bin/selftest.sh
```

It must run from a plain terminal — a box cannot be created from inside an existing sandbox.

## License

MIT.
