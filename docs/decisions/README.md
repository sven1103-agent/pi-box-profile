# Decisions

One file per decision that a future reader would otherwise have to re-derive. Each states the
measurement it rests on, because a decision recorded without its evidence is a preference with a
paragraph attached.

| # | Decision | Rests on |
| --- | --- | --- |
| [0001](0001-a-named-profile-not-a-rendered-one.md) | The profile is installed by name, not rendered per session | Box refuses a host program in a path-run profile |
| [0002](0002-the-reader-lives-in-local-bin.md) | The keychain reader is installed to `~/.local/bin` | Box refuses a host program in the box home or the workspace |
| [0003](0003-a-second-agent-directory.md) | A second storage directory carries pi's real settings | The pack's 13-key `keep` allowlist drops provider and model |
| [0004](0004-checks-are-the-product.md) | The check suite is the artifact; the profile is what it is about | Every failure of a profile is silent at load |
| [0005](0005-one-installer-two-ways-to-reach-it.md) | The curl-and-pipe path fetches a tree and execs the same installer | Piped into `sh`, `$0` is `sh` and no repository is on disk |

---

## How to add one

Write it when a decision has **lasting weight**: something a reader six months from now would otherwise
have to re-measure to understand, and would plausibly get wrong the same way twice.

Do not write one for a change whose reasoning fits in a pull request. The test is whether the reasoning
explains a *shape* the repository keeps, rather than a diff it once applied.

Each record states:

- **The decision**, in one sentence.
- **What it rests on** — the measurement, with the command, or the upstream file, with the commit.
- **What it costs** — the consequence a reader has to accept. A decision with no cost is a description.
- **What would change it** — the measurement or release that would make this record wrong.
