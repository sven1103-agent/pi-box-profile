#!/bin/sh
# Install this profile from the network, without a checkout.
#
#   curl -fsSL https://raw.githubusercontent.com/sven1103-agent/pi-box-profile/main/bin/bootstrap.sh | sh
#
#   ... | sh -s -- --print         show what would be written, change nothing
#   ... | sh -s -- --ref <tag>     a tag or commit, instead of main
#   ... | sh -s -- --no-verify     skip `box profile show`
#
# This is the checkout of `bin/install.sh` that a reader who does not want a repository needs. The
# two do the same thing and write the same four places; the difference is only where the files come
# from, so the profile you get is the one this repository's checks ran against and not a second copy
# of it that could drift.
#
# It downloads a tarball rather than echoing a script into `sh`. Piping this file to `sh` means `$0`
# is `sh` and nothing of the repository is on disk, so a bootstrapper that merely called
# `bin/install.sh` would find no `profile/`, `plugin/` or `projection/` beside it. Fetching the tree
# at a named ref and exec'ing the real installer keeps ONE installer, which is the point: a
# curl-and-pipe path that reimplemented the layout is the classic way for an install to diverge from
# the thing it installs.
#
# Both the tarball and `install.sh` run from a temporary directory that is removed on exit, so this
# leaves nothing behind but the four install locations.
set -eu

REPO=sven1103-agent/pi-box-profile
REF=main
PASSTHROUGH=

say() { printf '%s\n' "$*"; }
die() { printf 'bootstrap: %s\n' "$*" >&2; exit 1; }

while [ "$#" -gt 0 ]; do
    case $1 in
        --ref)
            [ "$#" -ge 2 ] || die '--ref needs a value'
            REF=$2
            shift
            ;;
        # Anything this script does not parse is the installer's, and is forwarded unchanged so
        # `--print` and `--name` cannot mean one thing here and another there.
        --print|--run|--no-verify)
            PASSTHROUGH="$PASSTHROUGH $1"
            ;;
        --name)
            [ "$#" -ge 2 ] || die '--name needs a value'
            PASSTHROUGH="$PASSTHROUGH --name $2"
            shift
            ;;
        -h|--help)
            sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//'
            exit 0
            ;;
        *)  die "unknown argument: $1 (unknown to this bootstrapper, and not forwarded)" ;;
    esac
    shift
done

[ "$(uname -s)" = Darwin ] || die 'macOS only: this profile reads provider keys from a macOS keychain'

command -v curl >/dev/null 2>&1 || die 'no curl on PATH, and this fetches over HTTPS'
command -v tar  >/dev/null 2>&1 || die 'no tar on PATH, and this unpacks the release tree'

WORK=$(mktemp -d "${TMPDIR:-/tmp}/pi-box-profile.XXXXXX")
# `set -e` does not run traps, but a failure in here still has to clean up: a half-written tree left in
# the temporary directory is how a later run picks up a stale file and installs the wrong profile.
trap 'rm -rf "$WORK"' EXIT HUP INT TERM

say "fetch       $REPO at $REF"
# The URL is overridable so the install check can hand this a local tree. It is a test seam and is
# documented as one: a check that has to reach github.com is a check that fails on a plane, and what
# has to hold is that the bootstrapper unpacks a GitHub-shaped archive and hands install.sh a usable
# tree - not that GitHub is up.
URL=${PI_BOX_BOOTSTRAP_TARBALL:-https://codeload.github.com/$REPO/tar.gz/$REF}
if ! curl -fsSL --retry 2 --max-time 60 "$URL" -o "$WORK/tree.tar.gz"; then
    die "could not download $URL - check the ref '$REF' exists, and that this machine can reach github.com"
fi

tar -xzf "$WORK/tree.tar.gz" -C "$WORK" || die 'the download was not a readable gzip tarball'
SRC=$(find "$WORK" -mindepth 1 -maxdepth 1 -type d -name 'pi-box-profile-*' | head -1)
[ -n "$SRC" ] || die 'the tarball did not contain a pi-box-profile-* folder'
[ -f "$SRC/bin/install.sh" ] || die "no bin/install.sh in the tree at $REF"

# The installer is what decides the layout; this only hands it a checkout it did not have to produce.
say "install     $SRC/bin/install.sh"
say ""
#
# NOT `exec`, and that is not a style choice. `exec` replaces this process, so the EXIT trap above never
# runs and every install left its downloaded tree in the temporary directory - measured: fourteen
# `pi-box-profile.*` folders accumulated, each holding a full copy of the repository. The exit code is
# carried explicitly instead.
#
# shellcheck disable=SC2086 # PASSTHROUGH is deliberately word-split: they are the flags themselves.
STATUS=0
sh "$SRC/bin/install.sh" $PASSTHROUGH || STATUS=$?
# Removed here as well as in the trap, because a reader watching the output should not have to know
# whether their `sh` runs EXIT traps on the path their shell took.
rm -rf "$WORK"
exit "$STATUS"
