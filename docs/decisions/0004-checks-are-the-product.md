# 0004 — The check suite is the artifact; the profile is what it is about

- **Status:** Accepted
- **Date:** the first commit
- **Related:** [Traps](../TRAPS.md)

## The decision

This repository ships a profile **and** a suite that proves properties of it, and the suite is the more
important half. Checks are grouped into five kinds by **what they need**, not by what they test, and a
check that cannot fail is treated as a defect.

## What it rests on

Every failure mode of a Box profile is silent at load. Box accepts all of these:

| the profile | what a reader sees |
| --- | --- |
| denies a path only in `policy.dw` | a session where the agent's `Read` tool reaches it |
| carries a credential for a provider with no route | `403 … HTTP Tunneling` naming no host |
| declares a provider with no `api` field | `No models available. Use /login …` |
| names a `keychain://` item that does not exist | a box that does not start, on a machine where it did yesterday |
| has a bare key below its first table | a refusal naming a key in the *wrong* table |
| names a `deny_write` file instead of a folder | a refusal at resolve time, or a deny that denies nothing |

None of those is an error at load. Each is a session that does not work, or one that reaches further
than its author read. A document whose failures are all silent has to be checked rather than reviewed,
and the check is worth more than the document because the document is what the checks are about.

## Why the kinds are separated by what they need

- `static` needs nothing. It runs on any OS, offline, from a fresh clone. This is the kind a contributor
  on Linux must be able to run, so it may not acquire a dependency on a Mac.
- `render` needs node. It asserts what the renderer produces, because a correct template is not enough:
  the renderer inserts into the middle of the file.
- `host` needs `box` and a keychain. It asks Box rather than parsing the TOML, because the profile
  **merges** with four packs and only Box knows the merge. A checker with its own model of the merge
  would be a second opinion that can disagree with the program that enforces it.
- `exec` needs `box`. It breaks a staged fixture and asserts Box refuses it, which is the only way a
  pass elsewhere means anything.
- `runner` needs nothing. It runs the runner, because a suite cannot see its own harness failing: a
  dropped `--kind` flag made CI report green on a third of the checks, and no other kind could have
  noticed.

A skip prints its reason and is counted separately, so a run where everything skipped says so rather
than passing quietly.

## What it costs

- Every property is stated twice: once in the profile, once in a check. The check is the part that has
  to be maintained, and the profile can then be read as prose.
- The `host` and `exec` kinds cannot run everywhere, so a change to the merge behaviour needs a machine
  with Box. That is a real reduction in who can verify a change, and it is why the `static` kind must
  stay dependency-free.
- A check suite drifts toward testing what is easy. The rule that resists it is the falsification: break
  the property, watch the named check fail. `checks/exec/box-refusals.mjs` is that discipline made
  structural for the properties Box could enforce for us.

## What would change it

Nothing foreseeable. If Box ever gained a `--verify` that reported what a profile *fails to reach* — an
absence, not an error — the `static` kind would shrink. It would not disappear: a check that states
*why* a property matters is the part a reader uses, and Box's message can only state what it refused.
