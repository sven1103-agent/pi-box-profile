# Contributing

## Before you open a pull request

```sh
node checks/run.mjs --kind static --kind render   # any OS, offline
node checks/run.mjs                               # needs box + a keychain
node bin/check-version.mjs
```

The first line is the one a contributor on Linux can always run. It must stay that way: a `static` check
that needs a Mac is a check most contributors cannot run, and a suite half the contributors skip is a
suite that drifts.

## A change needs a check that can fail

State the falsification in the check's own header: revert the fix, watch the named check fail. If it
passes either way it is decoration, and decoration in a suite this size costs a reader more than it
gives, because it reads like evidence.

If a change genuinely cannot be checked, say so in the pull request rather than adding a check that
cannot fail.

## Where reasoning goes

| What | Where |
| --- | --- |
| Why this change is shaped this way | the pull request |
| A decision with lasting weight | a new file under `docs/decisions/` |
| A hard limit discovered by breaking it | `docs/TRAPS.md` |
| Why a check exists | the check's own `why` field |

`docs/TRAPS.md` entries cite the command and its output. A limit recorded without one is a rumour, and
this repository has already been shaped by one that was wrong.

## Style

- Comments explain **decisions and measured failures**, not what the code does. A comment restating the
  line below it is noise in the one place a reader looks for the reason.
- Prefer a sentence naming the command that proved something over a claim that it is true.
- No dependencies. The checks run from a fresh clone with nothing installed, and that property is worth
  more than the convenience any single package would buy.
