# pi-box-profile

The Strands Box profile I actually run, with the checks that keep it honest.

A Box profile is a document whose failures are all silent. Box accepts a profile that reaches no host,
starts pi with no models, denies nothing for reading while denying it for writing, or carries a
credential for a provider it has no route for. None of those is an error at load. Each is a session
that does not work, or one that reaches further than its author read.

So this repository is a profile **and** the suite that proves it. The profile is
[`profile/profile.toml`](profile/profile.toml) plus [`profile/policy.dw`](profile/policy.dw); the suite
is [`checks/`](checks).

```
profile/profile.toml         the template: what is closed, what is open, how pi is configured
profile/policy.dw            the Dogwood rules - permits for the shell and /dev/null, nothing else
plugin/keychain/             a secret source: reads one macOS keychain item on the HOST
projection/models.json       the providers a boxed pi can see, as $VAR placeholders
projection/auth.json         one credential entry per routed provider
projection/routes.toml       one [egress.<provider>] per provider: where its key comes from
bin/render.mjs               fills three placeholders, appends the routes
bin/install.sh               installs everything under paths you own, then asks Box
checks/                      the suite: static, render, host and exec
```

## What it does, in one paragraph

A session runs under `@box/pi`, so pi runs inside a Strands Box. The profile closes the host's
credential surfaces through `[filesystem] deny`, which is the one place Box enforces a deny for the
agent's own file tools too. Provider keys are **never in the box**: a route names a `keychain://`
reference, and a small plugin reads that item on the host, outside the sandbox, with your own sign-in.
The agent holds a placeholder, and Box puts the real key on the request as it leaves.

## Install

```sh
bin/install.sh --print      # what it would write
bin/install.sh              # write it, then ask Box to resolve it
```

It writes four places, all yours:

| Path | What |
| --- | --- |
| `~/.strands/box/profiles/pi-box-profile/` | the profile and its policy |
| `~/.strands/box/plugins/keychain/` | the secret source |
| `~/.local/bin/keychain-secret` | the reader Box runs on the host |
| `~/.config/pi-box-profile/projection/` | `models.json` and `auth.json` |

Then point Pi Central at it:

```sh
PI_CENTRAL_BOX_PROFILE=pi-box-profile PI_CENTRAL_SANDBOX=box npm run server
```

**macOS only.** The reader uses `/usr/bin/security`, and Box on Linux reads no keychain. The rest of the
profile is portable; only the secret source is not, and `install.sh` says so rather than installing
something that cannot read a key.

**Requires an npm-installed pi.** `@box/pi` resolves the agent through `tool.pi.root` and runs
`<root>/cli.js`. The managed installer puts a `/bin/sh` launcher there instead, and the pack stops at
`agent.command.2`.

## Change something

Edit the files in this repository, never the copy under `~/.strands`. Then:

```sh
node checks/run.mjs --kind static --kind render   # fast, offline, any OS
bin/install.sh                                    # copy into place and ask Box
node checks/run.mjs                               # every kind this machine supports
```

Re-running `install.sh` overwrites the profile's two files. That is the point: this repository **is**
the profile, so re-running it is how a change reaches your machine.

## The checks

```
node checks/run.mjs                 every kind this machine supports
node checks/run.mjs --kind static   what a diff alone can break
node checks/run.mjs --only routes   one property, by substring
node checks/run.mjs --list          what exists
node checks/run.mjs --json          for CI
```

Four kinds, separated because they need different things:

| Kind | Needs | Answers |
| --- | --- | --- |
| `static` | nothing | does the repository contradict itself |
| `render` | node | does the renderer produce what the checks assume |
| `host` | `box`, a keychain | does Box agree, and does a real run read every key |
| `exec` | `box` | does Box still REFUSE the profiles this repository avoids writing |

A skipped check prints its reason and is counted separately. A run where everything skipped says
*"Nothing was verified"* rather than passing quietly.

### Adding a check

A check is a module in one of the four folders exporting `checks`, an array of
`{ id, title, why, kind, run }`. Drop the file in; the runner finds it. Nothing to register.

- `id` — kebab-case, unique, named for the **property** rather than the mechanism
- `title` — one sentence a reader who never opens the file can act on
- `why` — what breaks, **silently**, when this stops holding. Not "for coverage"
- `run` — `() => void`; throw to fail, return a string to record a note
- `skip` — optional `(context) => string | undefined`; return the reason

**A check that cannot fail is not a check.** Before committing one, break the property and watch it
fail. [`checks/exec/box-refusals.mjs`](checks/exec/box-refusals.mjs) is the other half of this: it
mutates a staged profile and asserts Box refuses it, so the passes elsewhere mean something.

## Why the layout is what it is

Five measured constraints shape this profile, and each cost a debugging session. They are recorded in
[`docs/TRAPS.md`](docs/TRAPS.md) with the command that produced them:

- A host program may not live in the box home or the workspace — hence `~/.local/bin`.
- `[options]` takes literal values — hence the reader is declared in the plugin's `search`, not the profile.
- A storage source may not live in the box home — hence `~/.config`, not `~/.strands/box`.
- A `[[storage.files]]` row with `keep` refuses `sync` — hence the second agent directory.
- Bare TOML keys must precede the first table, or they sink into it.

## Not in this repository

- **The keychain items themselves.** Nothing here creates or reads them at install time; `checks/host`
  verifies a lookup resolves and prints only a byte count.
- **A provider's model list, captured from its endpoint.** `projection/models.json` is hand-kept. A
  provider discovered by a pi extension cannot work in a box — the pack's `settings.json` filter drops
  `extensions` — so its models have to be pinned, and pinning needs a network call this repository does
  not make at install time.
- **Pi Central itself.** This is a profile Pi Central launches under, not part of it.

## License

MIT.
