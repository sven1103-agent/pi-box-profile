#!/bin/sh
# Copy the agent's signing material to a path a box can be granted, and set its mode.
#
# TWO things decide whether a boxed commit is signed, and neither is visible from the profile:
#
#   1. The key must be somewhere Box can grant BEFORE the box starts. Grants are resolved at start-up
#      and the box's own storage folders are created later in the same start-up, so a grant under
#      storage is judged absent and DROPPED - measured,
#        dropped .../storage/<name>/default/agent/pi/signing from tool git: not on this host
#      Signing then reports "Couldn't load public key ...: No such file or directory", which names the
#      key rather than the grant, and reads as a missing key file.
#
#   2. The COPY's mode must stay private. ssh-keygen refuses to sign with a group- or world-readable
#      key ("Permissions 0644 for 'key' are too open"), so a cp that lands 0644 breaks signing with a
#      message about permissions that git reports as a failed commit.
#
# The key is the AGENT identity's - the one ~/.agent/gitconfig names as user.signingkey - not the
# operator's ~/.ssh key. It is copied rather than granted in place because ~/.agent is denied for every
# workload and Box refuses a grant that reaches a credential store.
set -eu

AGENT_ROOT=${PI_CENTRAL_AGENT_ROOT:-$HOME/.agent}
DEST=${PI_BOX_SIGNING_DIR:-$HOME/.local/share/pi-box-profile/signing}
KEY="$AGENT_ROOT/ssh/github_login_ed25519"
SIGNERS="$AGENT_ROOT/ssh/allowed_signers"

say() { printf '%s\n' "$*"; }

[ -f "$KEY" ] || {
    printf 'install-signing: no key at %s\n' "$KEY" >&2
    printf 'install-signing: set PI_CENTRAL_AGENT_ROOT, or see docs/AGENT-SETUP.md\n' >&2
    exit 1
}
[ -f "$SIGNERS" ] || {
    printf 'install-signing: no allowed_signers at %s\n' "$SIGNERS" >&2
    exit 1
}

umask 077
mkdir -p "$DEST"
cp "$KEY" "$DEST/github_login_ed25519"
cp "$SIGNERS" "$DEST/allowed_signers"
chmod 600 "$DEST/github_login_ed25519"
chmod 644 "$DEST/allowed_signers"

# Verified rather than assumed: ssh-keygen reads the mode before the key, so a copy it will not sign
# with is worth catching here instead of at the first commit inside a box.
if ! /usr/bin/ssh-keygen -y -f "$DEST/github_login_ed25519" >/dev/null 2>&1; then
    printf 'install-signing: ssh-keygen will not read the copy at %s\n' "$DEST/github_login_ed25519" >&2
    printf 'install-signing: check its mode (600) and that the source is an openssh private key\n' >&2
    exit 1
fi

# The git config the box reads through GIT_CONFIG_GLOBAL. Rendered here rather than in the profile so it
# can hold this machine's paths, and written as a FILE because `git config --list` does not show
# GIT_CONFIG_COUNT entries - which made a session report the identity as absent while commits were
# authored correctly.
PI_BOX_SIGNING_DIR="$DEST" node "$(dirname "$0")/gitconfig.mjs" > "$DEST/gitconfig"
chmod 644 "$DEST/gitconfig"

say "signing     $DEST/github_login_ed25519 (600, from $KEY)"
say "gitconfig   $DEST/gitconfig"
say "signers     $DEST/allowed_signers"
