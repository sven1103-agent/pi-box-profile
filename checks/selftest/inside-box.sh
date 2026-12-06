#!/bin/sh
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
# Exit status is the count of failures, so `box run` reports it and a script can branch on it.
# Output is one `PASS`/`FAIL` line per property, each naming the fix, because a bare exit status is
# what made the last four rounds so slow.

failures=0

pass() { printf 'PASS  %s\n' "$*"; }
fail() { printf 'FAIL  %s\n' "$*"; failures=$((failures + 1)); }

# --- git ---------------------------------------------------------------------------------
#
# The first question is which binary, not whether one exists: `/usr/bin/git` is an xcselect shim
# that loads libxcselect and picks a toolchain at run time, so it can answer `--version` on the host
# and die under the sandbox with `rosetta error: Failed to open libRosettaRuntime`.
git_path=$(command -v git 2>/dev/null)
if [ -z "$git_path" ]; then
    fail "git: not on PATH. Install it (brew install git) so @box/git resolves a real binary."
else
    case $git_path in
        /usr/bin/git)
            fail "git: resolves to /usr/bin/git, the xcselect shim. Install a git of its own: brew install git"
            ;;
        *)
            if git --version >/dev/null 2>&1; then
                pass "git: $git_path ($(git --version 2>&1 | head -1))"
            else
                fail "git: $git_path exists but does not run: $(git --version 2>&1 | head -1)"
            fi
            ;;
    esac
fi

# The tool table pins a resolved program; this is the binary Box actually starts.
if [ -r /proc/self/cmdline ] || true; then :; fi

# --- git identity ------------------------------------------------------------------------
#
# A missing global config is NOT an error to git, so this is reported rather than inferred: the pack
# falls back to `Box Workload <workload@example.invalid>`, which is a valid commit by a wrong author.
name=$(git config --global user.name 2>/dev/null)
email=$(git config --global user.email 2>/dev/null)
case $name in
    '' | 'Box Workload')
        fail "git identity: user.name is '${name:-unset}'. The storage copy of ~/.agent/gitconfig did not arrive."
        ;;
    *)
        pass "git identity: $name <${email:-no email}>"
        ;;
esac

config_global=$(git config --global --list 2>/dev/null | wc -l | tr -d ' ')
if [ "${config_global:-0}" -gt 0 ]; then
    pass "git config: $config_global global entries readable"
else
    fail "git config: the global config holds no entries, so GIT_CONFIG_GLOBAL names an absent or empty file"
fi

# --- gh ----------------------------------------------------------------------------------
#
# `gh` refused with `No permit policy matched` was a missing @box/gh pack, and it reads as a policy
# that needs widening. Naming the pack in the failure is the whole point of this line.
gh_path=$(command -v gh 2>/dev/null)
if [ -z "$gh_path" ]; then
    fail "gh: not on PATH. Add @box/gh to packs, which is what creates the tool table and its spawn permit."
elif gh --version >/dev/null 2>&1; then
    pass "gh: $gh_path ($(gh --version 2>&1 | head -1))"
else
    fail "gh: $gh_path exists but does not run: $(gh --version 2>&1 | head -1)"
fi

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
if [ -n "$gh_path" ] && [ -n "$token" ]; then
    login=$(gh api user --jq .login 2>&1)
    status=$?
    if [ "$status" -eq 0 ]; then
        pass "github: authenticated as $login"
    else
        fail "github: gh api user failed ($(printf '%s' "$login" | head -2 | tr '\n' ' ')). A 401 here means the token the reader returned is wrong; a 403 means it lacks scope."
    fi
else
    fail "github: skipped the round trip, because gh or GH_TOKEN is already wrong above"
fi

printf '\n%s\n' "$( [ "$failures" -eq 0 ] && echo 'ALL CHECKS PASSED' || echo "$failures FAILED" )"
exit "$failures"