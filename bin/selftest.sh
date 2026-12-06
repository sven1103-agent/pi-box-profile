#!/bin/sh
# Ask the box the questions the outside checks cannot: does git run, does gh start, does the token
# survive the gateway.
#
# The problem this solves. Every check under `checks/` reads a RESOLVED PROFILE or drives the reader
# on the host. None of them starts a session, so none can see whether `git` executes, whether `gh` is
# admitted by the spawn policy, or whether the credential the reader returns is the one GitHub
# accepts. Those are the failures an operator meets, one relaunch at a time, and they were met that
# way four times.
#
# How it works, and why it is deterministic. `box run` needs a profile whose agent command is the
# self-test rather than pi. This renders a THROWAWAY profile - same packs, routes, plugin and storage
# rows as the real one, so the same grants and the same credential - points its `[agent] command` at
# `checks/selftest/inside-box.sh`, and runs it. The script exits with its failure count, so this
# script's exit status is the number of broken properties.
#
# It requires a plain terminal: the box cannot be created from inside an existing sandbox (C1), and
# it says so rather than failing as a mysterious B0111.
#
#   bin/selftest.sh              run the checks in a box, against this checkout's profile
#   bin/selftest.sh --print      show the profile it would run, and change nothing
#   bin/selftest.sh --keep       leave the throwaway profile behind, to run by hand
#
# It reads no secret and prints none. A token appears as a length and never as a value.
set -eu

REPO=$(python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$(dirname "$0")/..")
NAME=pi-box-profile-selftest
BASE="$HOME/.strands/box/profiles/$NAME"
PLUGIN="$HOME/.strands/box/plugins/keychain"
PROJECTION="$HOME/.config/pi-box-profile/projection"
SELFTEST="$REPO/checks/selftest/inside-box.sh"
MODE=run

for arg in "$@"; do
    case $arg in
        --print) MODE=print ;;
        --keep) MODE=keep ;;
        -h | --help) sed -n '2,26p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) printf 'selftest: unknown argument: %s\n' "$arg" >&2; exit 2 ;;
    esac
done

say() { printf '%s\n' "$*"; }
die() { printf 'selftest: %s\n' "$*" >&2; exit 1; }

command -v box >/dev/null 2>&1 || die 'no box on PATH'

[ -f "$SELFTEST" ] || die "no self-test at $SELFTEST"
[ -f "$PLUGIN/plugin.toml" ] || die "no keychain plugin at $PLUGIN. Run bin/install.sh first."
[ -d "$PROJECTION" ] || die "no projection at $PROJECTION. Run bin/install.sh first."

# The script cannot be the one in this checkout, and Box is right to refuse it: the project is the
# agent's write grant, so a command inside it is a command the workload can replace between the
# integrity check and the launch. Measured refusal:
#
#   `/.../inside-box.sh` lies under the write grant `[agent]`, so the workload can replace it
#
# ~/.local/share is neither the box home nor the workspace, and it is where a host-side program of
# this repository already lives (the keychain reader is in ~/.local/bin for the same reason).
RUNNER="$HOME/.local/share/pi-box-profile/selftest-inside-box.sh"
case $RUNNER in
    "$HOME/.strands/"* | "$HOME/.local/bin/keychain-secret")
        die "the self-test script cannot live in the box home: $RUNNER"
        ;;
esac

# C1, stated before anything expensive. A box cannot be created inside an existing sandbox, and the
# message Box gives names a socket rather than Seatbelt - which is why this is checked up front.
# Checked AFTER the files above so `--print` works from anywhere: it starts no box, so the rule that
# needs a plain terminal does not apply to it.
sandboxed() {
    [ -n "${APP_SANDBOX_CONTAINER_ID:-}" ] && return 0
    ! sandbox-exec -p '(version 1)(allow default)' -- /usr/bin/true >/dev/null 2>&1
}
if [ "$MODE" != print ] && sandboxed; then
    die 'this shell is inside a sandbox, and a box cannot be created from one (C1, "bind the broker socket: Operation not permitted"). Run it from a plain terminal.'
fi

# The throwaway profile is the REAL profile with one table replaced, so nothing about the grants,
# routes or credential is restated here and nothing can drift from what a session gets.
rendered=$(node "$REPO/bin/render.mjs" --name "$NAME" --projection "$PROJECTION")

# Python rather than sed: appending to TOML is a parse, not a substitution, and this has to keep the
# bare keys above the first table.
profile=$(printf '%s\n' "$rendered" | python3 -c '
import sys
text = sys.stdin.read()
lines = text.split("\n")
# Drop the agent-args line: it names a model the self-test never asks for.
lines = [l for l in lines if not l.startswith("agent-args")]
text = "\n".join(lines)
text += """
# --- the self-test replaces the agent command -------------------------------------------
#
# A later table wins over the pack, which is why this overrides @box/pi. Everything else - packs,
# routes, plugin, storage - is the profile above, so the grants and the credential are the same ones
# a session gets. The script reads no secret and prints none.
[agent]
command = ["/bin/sh", "%s"]
""" % sys.argv[1]
sys.stdout.write(text)
' "$RUNNER")

if [ "$MODE" = print ]; then
    say "--- would copy $SELFTEST -> $RUNNER ---"
    say "--- would write $BASE/profile.toml ---"
    printf '%s\n' "$profile" | tail -12
    exit 0
fi

mkdir -p "$BASE" "$(dirname "$RUNNER")"
cp "$SELFTEST" "$RUNNER"
chmod +x "$RUNNER"
printf '%s\n' "$profile" > "$BASE/profile.toml"
cp "$REPO/profile/policy.dw" "$BASE/policy.dw"

# Box refuses a profile that does not resolve, and it is cheaper to hear that here than from a run.
if ! box profile show "$NAME" >/tmp/pi-box-profile-selftest-show.txt 2>&1; then
    say 'box refused the self-test profile:'
    sed 's/^/  /' /tmp/pi-box-profile-selftest-show.txt
    exit 1
fi

say 'running the in-box self-test (this starts a real box; it needs no model)'
say ''
set +e
box run "$NAME" --no-banner
status=$?
set -e

say ''
if [ "$status" -eq 0 ]; then
    say 'RESULT  every property held'
else
    say "RESULT  $status propert(y/ies) failed. Each FAIL line above names the fix."
fi

if [ "$MODE" != keep ]; then
    box profile reset "$NAME" --no-ask >/dev/null 2>&1 || true
    rm -rf "$BASE"
    say "cleaned   removed the throwaway profile $NAME"
else
    say "kept      $NAME is still installed: box run $NAME --no-banner"
fi

exit "$status"
