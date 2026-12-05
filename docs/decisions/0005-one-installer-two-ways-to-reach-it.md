# 0005 — One installer, reached two ways

**Decision.** `bin/bootstrap.sh` is a fetcher. It downloads the repository at a named ref, checks the
archive has the shape GitHub's tarball has, and `exec`s `bin/install.sh` from inside it. It does not
contain a second copy of the layout.

## What it rests on

Measured, on this machine:

```sh
$ HOME=/tmp/h9 sh -s -- --no-verify < bin/install.sh
cp: /tmp/plugin/keychain/keychain-secret: No such file or directory
$ echo $?
1
```

Piped into `sh`, `$0` is not the script's path. The installer resolved its repository as
`$(cd "$(dirname "$0")/.." && pwd)`, which became `/tmp` — so there was no `profile/`, `plugin/` or
`projection/` beside it, every `cp` source resolved to nothing, and the first one to be copied was
reported by `cp` rather than by the installer. Reached through a symlink the same way: `dirname`
names the *link's* directory. Both were live defects; `install-survives-a-symlinked-path` and
`bootstrap-needs-no-checkout` are the two checks that now fail on them.

## What it costs

- The bootstrap path needs the network. A machine with a checkout does not, and
  `readme-install-command-fetches-a-file-that-exists` keeps the documented URL pointing at a file that
  exists at a ref that parses.
- `bootstrap.sh` parses only `--ref` and `--help`. Everything else it forwards, which means the two
  case arms have to agree. `readme-bootstrap-and-installer-agree` compares them, because a forwarded
  flag the installer does not parse exits 2 with "unknown argument" and reads as the bootstrapper
  being broken.
- The bootstrapper trusts that `bin/install.sh` exists in the archive. It says so and stops; it does
  not fall back to inlining the steps.

## The rejected alternative

Piping a self-contained installer, with the profile, policy and projection embedded as heredocs. It
removes the network dependency for a reader with no checkout and it makes the documented command one
file. Rejected because the embedded copy is a second source of truth for the layout, and the failure is
silent in a specific way: the embedded profile keeps working after the repository's profile changes, so
the curl install and the checkout install diverge while both report success. This repository already
has a `bootstrap` kind that installs both ways into throwaway homes, which is what made the divergence
cheap to detect rather than theoretical.

## What would change it

A Box release that accepts a profile piped on stdin, or a pi release that installs its own profiles.
Either would make the fetch step unnecessary rather than merely convenient.
