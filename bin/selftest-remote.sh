#!/bin/sh
# Run the in-box self-test without a checkout.
#
#   curl -fsSL https://raw.githubusercontent.com/sven1103-agent/pi-box-profile/main/bin/selftest-remote.sh | sh
#
#   ... | sh -s -- --print     show the profile it would run, change nothing
#   ... | sh -s -- --keep      leave the throwaway profile installed
#   ... | sh -s -- --ref <tag> a tag or commit, instead of main
#
# `bin/selftest.sh` needs the repository beside it: it renders the profile with `bin/render.mjs`, copies
# `profile/policy.dw`, and runs `checks/selftest/inside-box.sh`. None of that is on a machine that
# installed the profile the documented way, which is why the first version of this instruction ended at
# a file the reader did not have.
#
# This downloads the tree at a named ref into a temporary directory, runs the real `bin/selftest.sh` from
# it, and removes it. One self-test, not a second copy that could drift from the one the checks ran
# against - the same reasoning `bin/bootstrap.sh` gives for the installer.
#
# It must run from a plain terminal: a box cannot be created from inside an existing sandbox (C1), and
# `bin/selftest.sh` checks that itself and says so.
set -eu

REPO=sven1103-agent/pi-box-profile
REF=main
PASSTHROUGH=

say() { printf '%s\n' "$*"; }
die() { printf 'selftest-remote: %s\n' "$*" >&2; exit 1; }

while [ "$#" -gt 0 ]; do
    case $1 in
        --ref)
            [ "$#" -ge 2 ] || die '--ref needs a value'
            REF=$2
            shift
            ;;
        --print|--keep)
            PASSTHROUGH="$PASSTHROUGH $1"
            ;;
        -h|--help)
            sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'
            exit 0
            ;;
        *) die "unknown argument: $1" ;;
    esac
    shift
done

[ "$(uname -s)" = Darwin ] || die 'macOS only: this profile reads provider keys from a macOS keychain'
command -v curl >/dev/null 2>&1 || die 'no curl on PATH, and this fetches over HTTPS'
command -v tar >/dev/null 2>&1 || die 'no tar on PATH, and this unpacks the tree'

WORK=$(mktemp -d "${TMPDIR:-/tmp}/pi-box-selftest.XXXXXX")
# `set -e` does not run traps on a failing command, so the tree is also removed at the end. Measured on
# the installer's own bootstrap: with `exec` the trap never ran and fourteen full copies of the
# repository accumulated in the temporary directory.
trap 'rm -rf "$WORK"' EXIT HUP INT TERM

say "fetch       $REPO at $REF"
# Overridable so a check can hand this a local tree: what has to hold is that the bootstrapper unpacks a
# GitHub-shaped archive and hands bin/selftest.sh a usable tree, not that github.com is reachable.
URL=${PI_BOX_SELFTEST_TARBALL:-https://codeload.github.com/$REPO/tar.gz/$REF}
if ! curl -fsSL --retry 2 --max-time 60 "$URL" -o "$WORK/tree.tar.gz"; then
    die "could not download $URL - check the ref '$REF' exists, and that this machine can reach github.com"
fi
tar -xzf "$WORK/tree.tar.gz" -C "$WORK" || die 'the download was not a readable gzip tarball'
SRC=$(find "$WORK" -mindepth 1 -maxdepth 1 -type d -name 'pi-box-profile-*' | head -1)
[ -n "$SRC" ] || die 'the tarball did not contain a pi-box-profile-* folder'
[ -f "$SRC/bin/selftest.sh" ] || die "no bin/selftest.sh in the tree at $REF"
[ -f "$SRC/checks/selftest/inside-box.sh" ] || die "no checks/selftest/inside-box.sh in the tree at $REF"

say "selftest    $SRC/bin/selftest.sh"
say ''
# NOT `exec`: the EXIT trap would never run and the downloaded tree would stay behind.
STATUS=0
# shellcheck disable=SC2086 # PASSTHROUGH is deliberately word-split: they are the flags themselves.
sh "$SRC/bin/selftest.sh" $PASSTHROUGH || STATUS=$?
rm -rf "$WORK"
exit "$STATUS"
