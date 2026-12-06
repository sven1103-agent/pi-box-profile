#!/bin/bash
# What a finished run checks, from INSIDE the box.
#
# This exists because the outside tests cannot see the thing that keeps breaking. Every check in
# `checks/` reads a resolved profile or drives the reader on the host; none of them starts a session,
# so none of them can tell whether `git` runs, whether `gh` starts, or whether a token survives the
# gateway. Those are the failures an operator actually meets, one relaunch at a time.
#
# `bin/selftest.sh` installs this as the agent command of a throwaway profile whose packs, routes,
# plugin and storage rows are the real profile's. So each line below is the same configuration a
# session gets, asked directly.
#
# ## Every tool goes through $BOX_SHELL_PATH, and that is the whole trick
#
# The first version called `git --version` directly, and reported `git: not on PATH` on a box whose
# disclosure listed a correct `[tool.git]` with a valid spawn permit. Both were true: git does not run
# in the AGENT's sandbox, and it is not on the agent's PATH. Box resolves a bare program name and runs
# it in that tool's own sandbox, and the thing that does the resolving is Box's Shell - pi's bash tool
# is `$BOX_SHELL_PATH`, which is why `@box/pi` routes pi's shell through the pack's alias.
#
# So calling git directly tests a path no session takes. Calling it as `$BOX_SHELL_PATH -c 'git ...'`
# is exactly what a pi session does, and is therefore the only way to see the real answer.
#
# Exit status is the count of failures, so `box run` reports it and a script can branch on it.
# Output is one `PASS`/`FAIL` line per property, each naming the fix.

failures=0

pass() { printf 'PASS  %s\n' "$*"; }
fail() { printf 'FAIL  %s\n' "$*"; failures=$((failures + 1)); }

# The box's Shell. Without it nothing that needs a per-tool sandbox can be measured, so its absence is
# reported once rather than as four downstream failures.
shell=${BOX_SHELL_PATH:-}
if [ -n "$shell" ] && [ -x "$shell" ]; then
    pass "box shell: $shell"
else
    fail "box shell: BOX_SHELL_PATH is '${shell:-unset}' or not executable, so no tool can be reached. @box/pi sets it; a profile that overrides [agent] command loses it."
fi

# Runs a command the way a session does: through the box's Shell, so policy decides and a tool runs in
# its own sandbox. Falls back to a direct call only to produce a clearer failure.
via_shell() {
    if [ -n "$shell" ] && [ -x "$shell" ]; then
        "$shell" -c "$1" 2>&1
    else
        printf 'no box shell\n'
    fi
}

# --- git ---------------------------------------------------------------------------------
#
# The question is which binary, not whether one exists: `/usr/bin/git` is an xcselect shim that loads
# libxcselect and picks a toolchain at run time, so it answers `--version` on the host and dies under
# the sandbox with `rosetta error: Failed to open libRosettaRuntime`.
git_version=$(via_shell 'git --version')
case $git_version in
    'git version '*)
        pass "git: $git_version"
        ;;
    '')
        fail "git: 'git --version' through the box shell printed nothing, so the tool did not start. Check the [tool.git] spawn permit."
        ;;
    *)
        fail "git: 'git --version' through the box shell returned '$(printf '%s' "$git_version" | head -1)'. Install it (brew install git), or its spawn permit is missing."
        ;;
esac

# --- git identity ------------------------------------------------------------------------
#
# Read the file the storage row copies in, then confirm git actually uses it. Both matter: a missing
# global config is NOT an error to git, so it falls back to the pack's `Box Workload
# <workload@example.invalid>`, which is a valid commit by a wrong author.
# Report FACTS, not a conclusion. The previous version derived a path and reported one sentence, which
# cost two rounds: it could not distinguish "the row never copied" from "the file is there and git
# cannot see it". These three lines name the variable, the folder and its contents, so the next reader
# does not have to guess which of them is wrong.
cfg_var=$(via_shell 'printf %s "$GIT_CONFIG_GLOBAL"')
if [ -n "$cfg_var" ]; then
    pass "git config variable: GIT_CONFIG_GLOBAL=$cfg_var"
else
    fail "git config variable: GIT_CONFIG_GLOBAL is unset in the git tool's environment, so git reads no global config whatever the profile says"
fi

cfg_dir=$(dirname "$cfg_var" 2>/dev/null)
if [ -d "$cfg_dir" ]; then
    if [ -f "$cfg_var" ]; then
        pass "git config file: present, $(wc -c <"$cfg_var" | tr -d ' ') bytes"
    else
        fail "git config file: $cfg_dir exists but holds no $(basename "$cfg_var"). The [[tool.git.storage.files]] row did not produce its copy - check that ~/.agent/gitconfig exists on the host and that the keychain plugin's [protect] list does not cover it."
    fi
else
    fail "git config folder: $cfg_dir does not exist, so the tool storage was never created. Check [tool.git.storage] directories = [\"config\"]."
fi

user_name=$(via_shell 'git config --global user.name')
case $user_name in
    '')
        fail "git identity: git reports no user.name. A missing global config is not an error to git, so this is silent - GIT_CONFIG_GLOBAL must name the copied file."
        ;;
    'Box Workload')
        fail "git identity: git reports the pack's fallback 'Box Workload', so GIT_CONFIG_GLOBAL does not reach the copied file."
        ;;
    *fatal* | *unable* | *Operation\ not\ permitted* | *denied*)
        # Matched BEFORE the success branch. The previous version printed this as a PASS, which is the
        # worst possible outcome for a failure: git's error text was accepted as an identity.
        fail "git identity: git cannot read its global config: $(printf '%s' "$user_name" | head -1)"
        ;;
    *)
        pass "git identity: git reports $user_name"
        ;;
esac

# --- gh ----------------------------------------------------------------------------------
#
# `gh` refused with `No permit policy matched` was a missing @box/gh pack, and it reads as a policy
# that needs widening. Naming the pack in the failure is the whole point of this line.
gh_version=$(via_shell 'gh --version')
case $gh_version in
    'gh version '*)
        pass "gh: $(printf '%s' "$gh_version" | head -1)"
        ;;
    *)
        fail "gh: 'gh --version' through the box shell returned '$(printf '%s' "$gh_version" | head -1)'. Add @box/gh to packs, which creates the tool table and its spawn permit."
        ;;
esac

# --- the credential ----------------------------------------------------------------------
#
# The placeholder, not the token. Box provisions one for every route across the whole box, so an
# empty variable means the route did not render - and a LITERAL written into [agent.env] would look
# non-empty here while defeating the gateway. The `strands_box_` prefix is how the two are told apart.
token=${GH_TOKEN:-}
case $token in
    '')
        fail "GH_TOKEN: empty. The [egress.github-api] route did not provision a placeholder."
        ;;
    strands_box_*)
        pass "GH_TOKEN: placeholder present (${#token} chars, gateway substitutes on the way out)"
        ;;
    *)
        fail "GH_TOKEN: holds '$(printf '%s' "$token" | cut -c1-16)...', which is not a box placeholder. A literal in [agent.env] REPLACES the placeholder and defeats the route."
        ;;
esac

# --- the round trip ----------------------------------------------------------------------
#
# The only line that proves the token is real: it leaves through the gateway, gets swapped, and
# GitHub answers. A wrapper that was never decoded, a route that never matched, and a token with no
# scope all fail here and nowhere earlier.
case $gh_version in
    'gh version '*)
        login=$(via_shell 'gh api user --jq .login')
        case $login in
            '')
                fail "github: 'gh api user' returned nothing. A 401 means the token the reader returned is wrong; a 403 means it lacks scope."
                ;;
            *[Ee]rror* | *denied* | *401* | *403*)
                fail "github: 'gh api user' failed: $(printf '%s' "$login" | head -2 | tr '\n' ' ')"
                ;;
            *)
                pass "github: authenticated as $login"
                ;;
        esac
        ;;
    *)
        fail "github: skipped the round trip, because gh is not reachable above"
        ;;
esac

if [ "$failures" -eq 0 ]; then
    printf '\nALL CHECKS PASSED\n'
else
    printf '\n%s FAILED\n' "$failures"
fi
exit "$failures"
