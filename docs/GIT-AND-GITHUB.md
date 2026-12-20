# How to work with git and GitHub in a box

A session can commit, sign, push and use `gh`. Four separate pieces make that work, and three of them fail in
ways that name something other than the cause.

## What works in a box, and what does not

| Capability | In a box | Why |
| --- | --- | --- |
| commit | yes | git runs in the box with its own identity |
| signed commit | yes | a copy of the agent's key is granted to the git tool |
| push over HTTPS | yes | two routes read the `gh:github.com` keychain item |
| push over SSH | **no** | the egress gateway handles HTTP/HTTPS only, and `@box/git` refuses SSH |
| `gh` commands | yes | requires the `@box/gh` pack for a spawn permit |
| unauthenticated `gh release download` | fails on a private repo | `codeload` stays anonymous on purpose |

## Check the identity the box will use

A boxed commit is authored by the **agent identity**, read from the agent tree's gitconfig — `~/.agent/gitconfig`
by default, or `$PI_CENTRAL_AGENT_ROOT/gitconfig`:

```sh
git config --file ~/.agent/gitconfig --get user.name
git config --file ~/.agent/gitconfig --get user.email
git config --file ~/.agent/gitconfig --get user.signingkey
```

Never from your `~/.gitconfig`. That distinction is load-bearing: `git config --global` reads the **human's**
file in a terminal with no `GIT_CONFIG_GLOBAL` set, so a boxed commit would succeed under your own work name
and address, and nothing would report it.

The renderer reads that file with `--file` and a named path, so nothing about the calling shell changes the
outcome. An **empty** identity there is refused rather than defaulted: the pack's `Box Workload
<workload@example.invalid>` is a valid commit by the wrong author.

If you have no agent tree yet:

```sh
mkdir -p ~/.agent
cat >> ~/.agent/gitconfig <<'EOF'
[user]
	name = your-agent-name
	email = your-agent@users.noreply.github.com
EOF
```

## Copy the signing key somewhere a grant can reach

Boxed commits are signed with the agent identity's key — the one `user.signingkey` names. It cannot be
granted where it lives, because `~/.agent` is denied for every workload and Box refuses a grant that reaches a
credential store. So `bin/install.sh` **copies** it:

```sh
sh bin/install-signing.sh       # usually run for you by bin/install.sh
```

That writes three files under `~/.local/share/pi-box-profile/signing/`:

| File | Mode | Why that mode |
| --- | --- | --- |
| `github_login_ed25519` | `600` | `ssh-keygen` refuses to sign with a key that is group- or world-readable |
| `allowed_signers` | `644` | read by git, not a secret |
| `gitconfig` | `644` | the identity and signing settings the box reads through `GIT_CONFIG_GLOBAL` |

It verifies the copy with `ssh-keygen -y` before finishing, so a copy that git would refuse is caught at
install time rather than at the first commit.

Three traps, each of which reports something other than its cause:

| Trap | What you see |
| --- | --- |
| the key sits under the box's **storage** | `dropped … from tool git: not on this host`, then `Couldn't load public key …: No such file or directory` |
| the copy is group-readable | `Permissions 0644 for 'key' are too open`, reported as a failed commit |
| `ssh-keygen` is not granted | `cannot run ssh-keygen: No such file or directory`, on a tool whose `PATH` names `/usr/bin` |

The profile answers the third with a `read_file` grant on `/usr/bin/ssh-keygen` — one program, not the
whole folder.

## Verify what the box sees

Inside a box, ask git rather than assuming:

```sh
git config --list --show-origin     # must show user.name, user.email, user.signingkey from a file
git var GIT_AUTHOR_IDENT            # the identity a commit would carry
```

The identity is stated **twice** and has to be. `GIT_AUTHOR_NAME` and friends in `[tool.git.env]` decide what
a commit carries, because git reads the environment before any config. But `git config --list` omits
command-line config entirely, so an identity delivered only as `GIT_CONFIG_*` entries is invisible to a hook, a
script, `gh`, or a person running `git config`. Both are set, and they agree.

## Push and use gh

`@box/git` rewrites `git@github.com:` to HTTPS before SSH is ever considered, and `~/.ssh` is denied, so the
box pushes over HTTPS. The token is the one `gh auth login` already stored, read on the host by the keychain
plugin. Nothing is exported and no token is written into any file here.

`gh` needs two things beyond that:

- the **`@box/gh` pack** in `packs`. Without it there is no `[tool.gh]` table, hence no spawn permit, and every
  `gh` call is refused with `No permit policy matched` — which reads as a policy that needs widening.
- a **second route shape** for the same token, because the API wants `Authorization: token <t>` while git
  wants a password pair. Both are in [`projection/routes.toml`](../projection/routes.toml), reading one item,
  so a token rotated by `gh auth login` serves both.

The reader decodes the `go-keyring-base64:` wrapper that `gh auth login` stores. Without that, the box sends
the wrapper and gets a 401.

## Prove the whole chain

```sh
sh bin/selftest.sh
```

The last line of its output is the only check in the repository where the token leaves the box and GitHub
answers — `github: authenticated as …`. It is the only one that proves the reader, the route, the gateway and
the token's scopes together. See [`TESTING.md`](TESTING.md).

## What a change here affects

| Change | What it affects |
| --- | --- |
| `user.name` in the agent gitconfig | the author of every boxed commit; re-run `bin/install.sh` |
| the signing key | re-run `bin/install.sh`; the copy and the gitconfig both name it |
| an entry in `[tool.git.env]` | what a commit carries, not what `git config` reports — they are different answers |
| `GH_TOKEN` into `[agent.env]` | **do not**: a literal replaces the placeholder Box provisions, and the gateway receives a string instead of a token |

## Linked worktrees: grant the parent repository's git directory

A linked worktree keeps its metadata in the **parent** repository. Inside the worktree, `.git` is a *file*:

```
gitdir: ../pi-central-main/.git/worktrees/pi-central-270-context-over-100
```

Git follows that to the parent's `.git`, which lies outside the session's project grant (the worktree
folder), so it fails with `fatal: gitfile does not point to a valid repository`. One parent `.git` per
repository whose worktrees you open sessions in goes in a file you own, kept across installs:

```sh
# ~/.config/pi-box-profile/git-dirs
~/git/pi-central/pi-central-main/.git
```

`bin/render.mjs` folds it into `[tool.git.filesystem]` as **read and write**: read for `git rev-parse`,
`status`, `log` and `diff`, write for `git add` and `commit` from the worktree. A listed path that does not
exist is refused at render time; `node bin/render.mjs --git-dir <path>` adds one for a single render.

**What the write grant costs, measured.** Box appends the session's project (cwd) as a write grant to every
tool and refuses a narrower write grant inside it:

```
error[B0102]: …/pi-central-main/.git lies inside …/pi-central-main, granted by `write`.
The union is the wider grant, so the narrower one enforces nothing it appears to
```

So while a repository's `.git` is listed in `git-dirs`, a session **started in that repository itself or in a
folder above it** is refused at launch; a session started in a worktree (a sibling folder) is fine. Two ways
around it: list only repositories whose worktrees you open sessions in, or use a clone for agent checkouts —
`git clone --shared <main> <dir>` has its own `.git` inside the folder, so the project grant covers it and no
`git-dirs` entry is needed.

## Tools are shell tools, not programs on PATH

`node`, `npm`, `npx`, `git` and `gh` are resolved by name by the Strands shell from the profile's tool tables.
`command -v gh` prints nothing — and an agent that checks PATH that way reports the GH CLI as not installed.
Run the program instead: `gh --version`.

Use `gh` for GitHub API calls. A plain `curl` or node request to `api.github.com` answers
`403 blocked by egress control`: the `github-api` route substitutes the real token for the placeholder that
`gh` sends, and a request without it is refused. `github.com` itself is open over HTTPS; SSH to GitHub is
denied by design. The same paragraph is appended to pi's system prompt through `agent-args` so a boxed agent
is told once.

