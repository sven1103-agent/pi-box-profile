# How to set up the agent tree

The profile reads two things from an **agent tree**: the git identity a boxed commit is authored with, and the
signing key that commit is signed by. Both come from `~/.agent` by default, and both are refused rather than
defaulted when they are missing.

This page is the setup those two files need. It is also what `bin/render.mjs` and `bin/install-signing.sh` mean
when they say *"see docs/AGENT-SETUP.md"*.

## What a tree is, and how it is found

A directory counts as an agent tree when it holds at least one of these:

```
agent.keychain-db    the keychain file the reader reads
gitconfig            the identity
gh/                  the GitHub CLI's state
ssh/                 key material
```

`~/.agent` is the default. A tree kept elsewhere is named once:

```sh
export PI_CENTRAL_AGENT_ROOT=$HOME/.agent-tree
```

The renderer reads the tree and never writes it.

`[filesystem] deny` closes `~/.agent` for every workload in the box, which is why the signing key is
copied out of it rather than granted in place.

**Only an installable render needs the tree.** `npm run check:static` runs on a machine that has never
installed anything, and renders the profile's shape with a marked stand-in identity instead; the `host`
checks, which resolve a real profile through Box, need it like any install does. A CI runner therefore
writes a fixture tree with a `runner.invalid` address rather than a person's identity.

## The identity in gitconfig

`bin/render.mjs` reads two values from `<agent root>/gitconfig` with `git config --file`, so nothing about the
calling shell can change the answer:

```sh
git config --file ~/.agent/gitconfig --get user.name
git config --file ~/.agent/gitconfig --get user.email
```

Write them if they are absent:

```sh
mkdir -p ~/.agent
cat >> ~/.agent/gitconfig <<'EOF'
[user]
	name = your-agent-name
	email = your-agent@users.noreply.github.com
	signingkey = /Users/you/.agent/ssh/github_login_ed25519
EOF
```

An **empty** `user.name` or `user.email` stops the render with a message rather than falling back, because the
fallback is the pack's `Box Workload <workload@example.invalid>`: a valid commit by the wrong author, which
nothing reports.

Never point this at your `~/.gitconfig`. That file is the human's, and `git config --global` reads it in any
terminal with no `GIT_CONFIG_GLOBAL` set, so a boxed commit would succeed under your own work name and
address.

## The signing key and its copy

`bin/install-signing.sh` copies two files into a directory a box can be granted:

| Source | Copy | Mode |
| --- | --- | --- |
| `<agent root>/ssh/github_login_ed25519` | `~/.local/share/pi-box-profile/signing/github_login_ed25519` | `600` |
| `<agent root>/ssh/allowed_signers` | `~/.local/share/pi-box-profile/signing/allowed_signers` | `644` |

Then it writes `~/.local/share/pi-box-profile/signing/gitconfig` — the identity and signing settings the box
reads through `GIT_CONFIG_GLOBAL` — and verifies the copy with `ssh-keygen -y`. A copy git would refuse is
caught at install time rather than at the first commit.

Create the key if you have none:

```sh
ssh-keygen -t ed25519 -f ~/.agent/ssh/github_login_ed25519 -N '' -C 'your-agent@users.noreply.github.com'
printf '%s %s\n' "$(whoami)" "$(cat ~/.agent/ssh/github_login_ed25519.pub)" > ~/.agent/ssh/allowed_signers
```

Add the public key to the GitHub account as a **signing** key if you want the signature to show as verified
there. Signing works without that; verification on github.com does not.

Three things break signing and each reports something other than its cause:

| Cause | Message |
| --- | --- |
| the key is under the box's storage instead of a grantable path | `dropped … from tool git: not on this host`, then `Couldn't load public key …` |
| the copy is group- or world-readable | `Permissions 0644 for 'key' are too open` |
| `ssh-keygen` is not granted to the git tool | `cannot run ssh-keygen: No such file or directory` |

The third is answered in the profile by a `read_file` grant on `/usr/bin/ssh-keygen`. The first two are
answered by the copy and its mode.

## The keychain file

The reader reads `<agent root>/agent.keychain-db` by default. `PI_BOX_KEYCHAIN` names another file, and the
items to create are in [`INSTALL.md`](INSTALL.md). The tree's location and the keychain's location are
independent: `PI_CENTRAL_AGENT_ROOT` moves the identity and signing material, `PI_BOX_KEYCHAIN` moves the
secrets.

## Check the tree before installing

```sh
git config --file ~/.agent/gitconfig --get user.name          # must print, not fail
git config --file ~/.agent/gitconfig --get user.email
test -f ~/.agent/ssh/github_login_ed25519                      # the signing key exists
ssh-keygen -y -f ~/.agent/ssh/github_login_ed25519 >/dev/null  # and ssh-keygen will read it
```

Then re-run `bin/install.sh`, which re-renders the profile, re-copies the signing material, and re-writes the
box's gitconfig.
