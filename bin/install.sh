#!/bin/sh
# Install this profile, its secret source and its projection, then verify they hold.
#
#   bin/install.sh                 install and verify
#   bin/install.sh --print         show what would be written, change nothing
#   bin/install.sh --run           install, verify, then start pi in this folder
#   bin/install.sh --name <n>      install under another profile name
#   bin/install.sh --no-verify     skip `box profile show` (an offline or inspecting machine)
#
# Everything it writes is under paths you own:
#
#   ~/.strands/box/profiles/<name>/             the profile and its policy
#   ~/.strands/box/plugins/keychain/            the secret source
#   ~/.local/bin/keychain-secret                the reader Box runs on the host
#   ~/.config/pi-box-profile/projection/        models.json and auth.json
#
# It overwrites the profile's own two files every time. That is deliberate: this repository
# IS the profile, so re-running it is how a change here reaches your machine. Anything worth
# keeping belongs in this repository, not in a hand-edited copy under ~/.strands.
set -eu

NAME=pi-box-profile
# `$0` is a symlink whenever this is reached through one - a PATH shim, a wrapper, or the copy a
# bootstrapper unpacks. `dirname "$0"` then names the LINK's directory, so every source below resolves
# to nothing and the install dies on a missing profile/policy.dw, which reads as a broken repository
# rather than a broken invocation. python3 is already required a few lines down, so it is the tool to
# resolve with; macOS has no readlink -f.
SELF=$0
case $SELF in
    */*) ;;
    *) SELF=$(command -v "$SELF" 2>/dev/null || printf '%s' "$SELF") ;;
esac
REPO=$(python3 -c 'import os,sys; print(os.path.dirname(os.path.dirname(os.path.realpath(sys.argv[1]))))' "$SELF" 2>/dev/null) \
    || REPO=$(cd "$(dirname "$SELF")/.." && pwd)
[ -f "$REPO/bin/install.sh" ] || { printf 'install: cannot locate the repository from %s\n' "$0" >&2; exit 1; }
PROFILE_DIR="$HOME/.strands/box/profiles/$NAME"
PLUGIN_DIR="$HOME/.strands/box/plugins/keychain"
BIN_DIR="$HOME/.local/bin"
PROJECTION_DIR="$HOME/.config/pi-box-profile/projection"
# The agent's TMPDIR. [agent.env] names it and [agent.filesystem] grants it, so it must exist: Box
# REFUSES a required grant whose path is absent and stops the run with B0102. That is the failure this
# line prevents.
SCRATCH_DIR="$HOME/.cache/pi-box-profile/tmp"
MODE=install

while [ "$#" -gt 0 ]; do
    case $1 in
        --print)     MODE=print ;;
        --run)       MODE=run ;;
        --no-verify) MODE=noverify ;;
        --name)
            [ "$#" -ge 2 ] || { printf 'install: --name needs a value\n' >&2; exit 2; }
            NAME=$2
            shift
            ;;
        -h|--help)
            sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'
            exit 0
            ;;
        *)
            printf 'install: unknown argument: %s\n' "$1" >&2
            exit 2
            ;;
    esac
    shift
done

case $NAME in
    ''|*[!a-z0-9-]*|[!a-z0-9]*)
        printf 'install: profile name must be lowercase letters, digits and dashes\n' >&2
        exit 2
        ;;
esac

PROFILE_DIR="$HOME/.strands/box/profiles/$NAME"

say() { printf '%s\n' "$*"; }
die() { printf 'install: %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = Darwin ] || die 'macOS only: this profile reads provider keys from a macOS keychain, and Box on Linux reads no keychain'
[ -x /usr/bin/security ] || die 'no /usr/bin/security on this machine'

PI_BIN=$(command -v pi 2>/dev/null) || die 'no pi on PATH'
# readlink -f is not on macOS; the two-step form is what works there.
PI_REAL=$(python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$PI_BIN" 2>/dev/null || echo "$PI_BIN")
case $(head -1 "$PI_REAL" 2>/dev/null || echo "") in
    *node*) : ;;
    *)
        say "pi          $PI_REAL starts with: $(head -1 "$PI_REAL" 2>/dev/null || echo nothing)"
        die '@box/pi needs a pi whose folder holds cli.js, which an npm install provides. The managed installer puts a shell launcher on PATH instead, and the pack then stops at agent.command.2. Reinstall pi from npm.'
        ;;
esac
PI_ROOT=$(dirname "$PI_REAL")
[ -f "$PI_ROOT/cli.js" ] || die "no cli.js in $PI_ROOT, and @box/pi runs <root>/cli.js"

if [ "$MODE" = print ]; then
    say "--- would write $PROFILE_DIR/profile.toml ---"
    node "$REPO/bin/render.mjs" --name "$NAME" --projection "$PROJECTION_DIR"
    say ""
    say "--- would copy $PROFILE_DIR/policy.dw ---"
    cat "$REPO/profile/policy.dw"
    say ""
    say "--- would copy $PLUGIN_DIR/plugin.toml and $PLUGIN_DIR/keychain-secret ---"
    cat "$REPO/plugin/keychain/plugin.toml"
    say ""
    say "--- would copy $BIN_DIR/keychain-secret ---"
    say "--- would copy $PROJECTION_DIR/models.json and auth.json ---"
    say "--- would create $SCRATCH_DIR ---"
    exit 0
fi

mkdir -p "$PROFILE_DIR" "$PLUGIN_DIR" "$BIN_DIR" "$PROJECTION_DIR" "$SCRATCH_DIR"

# The reader goes to ~/.local/bin as well as the plugin folder, because the plugin's `search`
# entry names it there and because Box refuses a host program inside its own home or the
# workspace. One file in two places: Box resolves the one it is told to, and an operator
# running `keychain-secret <service>` by hand gets the same program.
cp "$REPO/plugin/keychain/keychain-secret" "$BIN_DIR/keychain-secret"
chmod +x "$BIN_DIR/keychain-secret"
cp "$REPO/plugin/keychain/keychain-secret" "$PLUGIN_DIR/keychain-secret"
chmod +x "$PLUGIN_DIR/keychain-secret"
cp "$REPO/plugin/keychain/plugin.toml" "$PLUGIN_DIR/plugin.toml"

cp "$REPO/projection/models.json" "$PROJECTION_DIR/models.json"
cp "$REPO/projection/auth.json" "$PROJECTION_DIR/auth.json"
cp "$REPO/profile/policy.dw" "$PROFILE_DIR/policy.dw"
# The signing copy is a separate step because it reads the agent tree, which this installer otherwise
# never touches (ADR-0010), and because `--print` must not perform it.
sh "$REPO/bin/install-signing.sh" | sed 's/^/  /' || die 'could not prepare the signing copy; a boxed commit would fail to sign'
node "$REPO/bin/render.mjs" --name "$NAME" --projection "$PROJECTION_DIR" > "$PROFILE_DIR/profile.toml"

say "profile     $PROFILE_DIR/profile.toml"
say "plugin      $PLUGIN_DIR"
say "reader      $BIN_DIR/keychain-secret"
say "projection  $PROJECTION_DIR"
say "scratch     $SCRATCH_DIR"

case ":$PATH:" in
    *":$BIN_DIR:"*) : ;;
    *) say "note        $BIN_DIR is not on PATH in this shell. The plugin's search list names it, so"
       say "            Box still finds the reader; a bare 'keychain-secret' you type here would not." ;;
esac

if [ "$MODE" = noverify ]; then
    say ""
    say "verify      skipped (--no-verify)"
    exit 0
fi

# Box resolves a profile FOR a directory and has no directory-independent answer, so the
# check needs one. This repository is a project folder, which is what Box expects; the home
# folder is refused outright.
say ""
say "verify      box profile show $NAME"
say ""
if ! ( cd "$REPO" && box profile show "$NAME" ); then
    say ""
    die "Box refused this profile. The message above is Box's own, and it names the key or path to fix."
fi

if [ "$MODE" = run ]; then
    say ""
    say "run         box run $NAME -- --continue"
    cd "$REPO" && exec box run "$NAME" -- --continue
fi
