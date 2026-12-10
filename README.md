# pi-box-profile

A working [Strands Box](https://github.com/strands-agents/box) profile for the [pi coding agent](https://pi.dev):
the document that lets a sandboxed pi reach your model providers and GitHub, sign its own commits, and keep
your keys out of the box.

```sh
curl -fsSL https://raw.githubusercontent.com/sven1103-agent/pi-box-profile/main/bin/bootstrap.sh | sh
```

That is the whole install. It needs no checkout, writes five locations under your home, then asks Box to resolve
the profile — if Box refuses, the message names the key to fix. It expects **macOS**, **Box**, **pi from npm**,
and one keychain item per provider you route.

`PI_BOX_KEYCHAIN` names the keychain file if your keys live somewhere other than `~/.agent/agent.keychain-db`.

## What a profile is, and what this one decides

A **profile** is how you tell Box what one agent may execute, read, write and reach. It is a self-contained
document — deny lists, network routes, the agent command, its storage — and it runs nothing itself. This
repository is one such document, written for pi, plus the check suite that keeps it honest.

Three layers do the work, and this repository re-implements none of them. Box confines. The profile governs
which of those decisions apply to this agent. The keychain plugin and Box's gateway inject credentials, so a
provider key is never inside the sandbox:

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

What that buys you, concretely:

- **Your credential files are unreadable from inside the box** — `~/.ssh`, `~/.agent`, the login keychain,
  `~/.npmrc`, the GitHub CLI's config and cache, and pi's own `auth.json` and `models.json`.
- **Every host is refused unless a route names it**, the model included. The routes this profile carries
  reach three providers, GitHub over HTTPS, the npm registry and loopback on ports 3100–3199.
- **The agent commits under its own identity, and signs it** with a copy of its key, so a boxed commit is
  provably not you.

That last property is why the suite is half the repository: every failure of a profile is silent. Box accepts
one that reaches no host, starts pi with no models, or denies a path for writing while leaving it readable.
Reading the document cannot tell you which of those you have.

## Read further, by task

| I want to | Read |
| --- | --- |
| install it, step by step, with the keychain items | [docs/INSTALL.md](docs/INSTALL.md) |
| every deny, route, flag and variable as a table | [docs/REFERENCE.md](docs/REFERENCE.md) |
| why the profile is shaped this way | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| git, signing, `gh` and push inside a box | [docs/GIT-AND-GITHUB.md](docs/GIT-AND-GITHUB.md) |
| MCP servers, ports and the browser they launch | [docs/MCP-SERVERS.md](docs/MCP-SERVERS.md) |
| run the checks, or the self-test in a real box | [docs/TESTING.md](docs/TESTING.md) |
| set up the agent tree, identity and signing key | [docs/AGENT-SETUP.md](docs/AGENT-SETUP.md) |
| a limit that cost a debugging session | [docs/TRAPS.md](docs/TRAPS.md) |
| a decision a future reader would re-derive | [docs/decisions/](docs/decisions/) |
| contribute a change | [CONTRIBUTING.md](CONTRIBUTING.md) |

## Run a session

```sh
box run pi-box-profile                  # start pi inside the box
box run pi-box-profile -- --continue    # ...with pi's own flags after `--`
box profile show pi-box-profile         # resolve it for this directory, start nothing
```

`box run` reads each route's secret before the workload starts, so a missing keychain item stops the run there
and names the reference. `box profile show` resolves a profile *for a directory* and refuses `$HOME` itself,
so run it from a project folder.

Anything that launches Box for you passes the profile by name in the same way. This repository is the profile,
not the launcher.

## What is verified, and where

```sh
npm run check:static    # static and render: offline, any OS, from a fresh clone
node checks/prepare.mjs # stage the profile into /tmp for the checks that need Box
npm run check:host      # host and exec: needs box, pi and a keychain
```

85 checks: 40 static, 10 render, 8 bootstrap, 18 host, 5 exec, 4 runner. A skip is counted separately from a
pass and prints its reason. [`docs/TESTING.md`](docs/TESTING.md) says what each kind answers.

The suite cannot see whether `git` runs, whether `gh` is admitted, or whether GitHub accepts the token. The
self-test asks those inside a real box, and `github: authenticated as …` is the one check where the token
leaves the box and GitHub answers:

```sh
sh bin/selftest.sh
```

It must run from a plain terminal — a box cannot be created from inside an existing sandbox.

## License

MIT.
