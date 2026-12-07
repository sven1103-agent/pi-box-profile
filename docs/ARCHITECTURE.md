# Why the profile is shaped this way

An explanation, not a set of steps. For the values themselves — every deny, every route, every flag — read
[`REFERENCE.md`](REFERENCE.md). For the failures that forced each shape, read [`TRAPS.md`](TRAPS.md) and
[`decisions/`](decisions/).

## Box confines, the profile governs, the plugin injects

Three programs do the work, and this repository re-implements none of them:

| Layer | Who owns it | What it decides |
| --- | --- | --- |
| confinement | Strands Box | what a process may execute, read, write and connect to |
| governance | this profile | which of those decisions apply to *this* agent |
| injection | the keychain plugin plus Box's gateway | whether a credential ever exists inside the sandbox |

A **profile** is Box's term for the middle layer: a self-contained document holding deny lists, network
routes, the agent command and its storage. It is not code and it runs nothing. Change the document, and the
next `box run` behaves differently.

A pi session runs under [`@box/pi`](https://github.com/strands-agents/box/blob/main/resources/packs/pi/pack.toml),
so the agent, its shell, its git tool and any MCP server it starts are each confined by Box.

## A credential passes through four hands and rests in none of them

> The figure on the credential path is in the [README](../README.md#what-a-profile-is-and-what-this-one-decides),
> kept in one place so the two copies cannot disagree.

Inside the box, `LITELLM_API_KEY` holds a stand-in. A request built from that stand-in is completed by Box
as it leaves; a request carrying a literal key is refused, because it never carried the stand-in. In [Box's
words](https://github.com/strands-agents/box/blob/main/docs/cli/profiles.md#hosts-and-credentials), *"the box
puts the real token in its place as a request leaves."*

This is why nothing in this repository holds a secret, and why the profile can be published. It is also why
`projection/models.json` must write `$VAR` rather than a key: a literal there is refused at the gateway with
`403 blocked by egress control`, and the agent reports that as a provider error, so the message names the
provider rather than the mistake.

## A host is reachable only because a route names it

Egress is refused by default and authorised line by line in
[`projection/routes.toml`](../projection/routes.toml). The model is a destination like any other: with no
route to it, pi starts and resolves nothing.

```mermaid
flowchart LR
  box["the box"]
  box ==>|"the routes this profile carries"| open
  box -.->|"no route means no packet"| shut
  subgraph open["REACHABLE"]
    direction TB
    a["three model providers<br/>litellm · openrouter · opencode"]
    b["github.com · api.github.com<br/>codeload.github.com"]
    c["registry.npmjs.org"]
    d["loopback on 3100-3199<br/>an MCP server the box started"]
  end
  subgraph shut["REFUSED"]
    direction TB
    e["every other host,<br/>the model included"]
  end
  classDef plain fill:#ffffff,stroke:#a8b3bd,stroke-width:1px,color:#1f2328
  classDef deny fill:#ffffff,stroke:#a8b3bd,stroke-width:1px,stroke-dasharray:5 4,color:#57606a
  classDef src fill:#eef2f5,stroke:#1f2328,stroke-width:2px,color:#1f2328
  class box src
  class a,b,c,d plain
  class e deny
  style open fill:#fafbfc,stroke:#c3ccd4,color:#1f2328
  style shut fill:#ffffff,stroke:#c3ccd4,color:#57606a
```

A route also decides how a credential travels: `secret.env` puts a placeholder in the session's environment
for a program that reads a variable, and `secret.header` puts it on the outgoing request. Neither puts the
real value in the box. A route with no `secret.ref` at all is legal and is reported at start-up — that is the
honest state of a host a box reaches anonymously, and the npm registry is one.

## A denied path is denied for the agent's own tools, and only in one place

Box enforces `[filesystem]` through the mount view, so every process in the box sees the same surface: pi's
Read tool, its shell, and the tools it spawns.

A rule in [`policy.dw`](../profile/policy.dw) does not. It binds the box's shell and its Monty interpreter,
which means a path deny written there confines a shell nobody uses while the agent's file tools stay open. It
looks migrated and is not. Two checks refuse that mistake, and the file's own comment says so, because the
next person to move a deny there will think they are tidying.

The exception is the network. Routes cannot express a connection back into the same machine, so a locally
listening MCP server needs a `policy.dw` permit — one narrow rule, on loopback only, over ports 3100–3199.

## Two agent directories, because the pack drops the settings a session needs

`@box/pi` copies a known set of files into a storage directory it owns and points `PI_CODING_AGENT_DIR` at
it. Its `settings.json` copy is filtered by a 13-key allowlist that drops `defaultProvider`, `defaultModel`,
`enabledModels`, `extensions`, `codemode` and `defaultTools` — the settings a working configuration is made
of.

So the profile declares a second directory, `pi`, redirects `PI_CODING_AGENT_DIR` to it, and copies the
files itself with a wider `keep` list. A later table wins over an earlier pack's value; that is measured, and
so is the fact that two storage rows may not target one file. The reasoning is recorded in
[decision 0003](decisions/0003-a-second-agent-directory.md).

The same gap appears twice more, and each has its own row: `models.json` and `auth.json`, which the pack
copies not at all, and `mcp.json`, which the import writes to the pack's directory rather than to pi's.

## Every failure of a profile is silent, which is why the suite is half the repository

Box accepts a profile that reaches no host, starts pi with no models, denies a path for writing while
leaving it readable, or carries a credential for a provider it has no route for. None of those produces a
warning, an error, or a line of output. A session then fails somewhere far from the cause: a `401` that
names no host, an empty model list, a commit authored by the wrong person.

That property is what makes a document-only repository insufficient. The profile is the artifact a reader
installs; the suite is the artifact that keeps the document honest, and it is checked in CI against a real
Box, a real keychain and a real `pi` install. [Decision 0004](decisions/0004-checks-are-the-product.md)
records the choice.

The suite still cannot see everything — a box it cannot create from inside a sandbox, a token GitHub has to
accept — which is why [`bin/selftest.sh`](../bin/selftest.sh) asks those questions inside a real box. See
[`TESTING.md`](TESTING.md).

## What this repository deliberately does not do

- **No launcher.** A profile is started with `box run <name>`. Documenting a particular orchestrator would
  make this repository track another project's flags, and a check forbids it.
- **No packaged secrets, and no keychain items.** You create them; the checks only verify a lookup resolves
  and print a byte count.
- **No captured model list.** `projection/models.json` is hand-kept, because discovery needs a request and a
  failed discovery leaves a box with zero models.
- **No dependencies.** The checks run from a fresh clone with nothing installed, which is what lets a
  contributor on Linux verify a diff without a Mac or a Box install.
