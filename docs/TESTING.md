# How to test the profile

Three layers, each answering a question the other two cannot. Run them in this order after a change.

## Run the suite that needs nothing installed

```sh
npm run check:static    # static and render: offline, any OS, no dependencies
```

That is the check a contributor on any platform must be able to run, and it may never acquire a dependency on
a Mac or a Box install. It reads the repository and the renderer's output.

It also needs **no agent tree**. `render` renders the profile's SHAPE with a marked stand-in identity
(`SHAPE_ONLY_IDENTITY`), because the operator's name and email are not what any check in these two kinds
asserts. The distinction is load-bearing and had to be made after it broke: the runner used to build an
installable profile for *every* kind, so `static` and `render` died at start-up on a machine with no
`~/.agent/gitconfig` and checked nothing. `render-still-refuses-a-real-render-with-no-agent-tree` keeps the
exemption honest — a real render, the one `bin/install.sh` performs, still refuses.

For every kind — including the ones that need Box — the runner is the same program:

```sh
node checks/run.mjs                 # every kind this machine supports
node checks/run.mjs --list          # what exists, without running it
node checks/run.mjs --json          # machine-readable, for CI
node checks/run.mjs --kind host     # one kind; repeat --kind to select several
node checks/run.mjs --only routes   # ids and titles containing a substring
```

A skip is counted separately from a pass, and prints its reason. A run where everything skipped reports
*"Nothing was verified"* rather than passing quietly.

## Stage the profile before the checks that need Box

```sh
node checks/prepare.mjs     # stage into $TMPDIR, print the three variables
node checks/prepare.mjs --clean
node checks/prepare.mjs --json
```

`host` and `exec` skip until this has run. A skip on a machine that has Box is usually the missing staging
step rather than a missing tool. The staging root is the OS temp directory and not this repository, because
Box refuses a host program in a place a box can write — and the repository *is* the workspace when Box runs
from it.

Then, in one command:

```sh
npm run check:host          # prepare --clean, then the host and exec kinds
```

## Which kind answers what

| Kind | Needs | Answers |
| --- | --- | --- |
| `static` | nothing | does the repository contradict itself |
| `render` | node, no agent tree | does the renderer produce what the checks assume |
| `bootstrap` | node, macOS, `sh` | does the install a reader types write all five locations, and clean up after itself |
| `host` | `box`, a keychain, a staged profile, an agent tree, `pi` for one check | does Box agree with the profile, does a real run resolve every key, and is a boxed commit signed |
| `exec` | `box`, a staged profile | does Box still *refuse* the profiles this repository avoids writing |
| `runner` | node | is the runner itself honest — do repeated `--kind` flags accumulate, does a typo fail loudly |

86 checks: 40 static, 11 render, 8 bootstrap, 18 host, 5 exec, 4 runner. Every check declares an `id`, a
`title` and a `why`; the `why` says what breaks silently when the check stops holding.

`exec` is the kind that makes the rest mean anything: it breaks a staged fixture on purpose and asserts Box
rejects it. A suite that only asserts acceptance cannot tell a correct profile from one Box happens not to
have noticed.

## Ask the questions only a running box answers

Every check above reads a **resolved profile** or drives the reader on the host. None of them starts a
session, so none can see whether `git` executes, whether `gh` is admitted, or whether the credential GitHub
receives is the one the reader returned.

```sh
sh bin/selftest.sh                    # from a checkout
sh bin/selftest.sh --print            # show the profile it would run, start nothing
sh bin/selftest.sh --keep             # leave the throwaway profile installed, to rerun by hand
```

Without a checkout — the way the profile was installed — use the remote form:

```sh
curl -fsSL https://raw.githubusercontent.com/sven1103-agent/pi-box-profile/main/bin/selftest-remote.sh | sh
```

It takes `--print`, `--keep` and `--ref <tag>`, downloads the tree at that ref, runs the same
`bin/selftest.sh`, and removes it. One self-test, not a second copy that could drift.

The self-test renders a **throwaway** profile with the same packs, routes, plugin and storage rows as the
real one, points its agent command at [`checks/selftest/inside-box.sh`](../checks/selftest/inside-box.sh),
runs it, and removes the profile. Each property prints `PASS` or `FAIL`; the exit status is the number of
failures, and a `FAIL` names the fix.

```
PASS  git: /opt/homebrew/Cellar/git/2.56.1/bin/git (git version 2.56.1)
PASS  git identity: sven1103-agent <sven1103-agent@users.noreply.github.com>
PASS  GH_TOKEN: placeholder present (52 chars, gateway substitutes on the way out)
PASS  github: authenticated as sven1103-agent
ALL CHECKS PASSED
```

**It must run from a plain terminal.** A box cannot be created from inside an existing sandbox — Seatbelt
does not nest — and the error Box returns names a socket rather than the sandbox. The script checks for this
first and says so.

The last line is the one that matters most: `github: authenticated as …` is the only check in the repository
where the token leaves the box and GitHub answers, so it is the only one that proves the reader, the route,
the gateway and the token's scopes together.

## Add a check

A change needs a check that can fail. State the falsification in the check's own header — revert the fix,
watch the named check fail — and if the change genuinely cannot be checked, say so in the pull request
instead of adding a check that always passes. Details in [`CONTRIBUTING.md`](../CONTRIBUTING.md).

## Which artifact each check reads

| Artifact | Read by |
| --- | --- |
| `profile/profile.toml` | `static` for its shape, `render` for what the renderer makes of it |
| the rendered profile | `render`, and `host` through Box's own resolution |
| `projection/*.json` and `routes.toml` | `static` and `host`, including that every `$VAR` resolves |
| `bin/*.sh` and `bin/*.mjs` | `bootstrap`, `runner`, and the static checks that read their flags |
| `README.md` and every page under `docs/` | `static`, so their factual claims cannot drift from the code |
