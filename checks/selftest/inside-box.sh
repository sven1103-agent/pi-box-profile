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

# Merge stderr in the Box shell too, before it sends the result back to Bash.
via_shell() {
    if [ -n "$shell" ] && [ -x "$shell" ]; then
        "$shell" -c "$1 2>&1" 2>&1
    else
        printf 'no box shell\n'
        return 127
    fi
}

# The agent lacks direct exec grants on head and tr. They can erase good output as well as errors.
first_line() { printf '%s' "${1%%$'\n'*}"; }
diagnostic() {
    local single_line=${1//$'\n'/; }
    printf '%s' "${single_line:0:500}"
}

git_probe() {
    local output status
    output=$(via_shell "$1")
    status=$?
    printf 'exit %s: %s' "$status" "$(diagnostic "${output:-no output}")"
}

# --- git ---------------------------------------------------------------------------------
#
# The question is which binary, not whether one exists: `/usr/bin/git` is an xcselect shim that loads
# libxcselect and picks a toolchain at run time, so it answers `--version` on the host and dies under
# the sandbox with `rosetta error: Failed to open libRosettaRuntime`.
git_version=$(via_shell 'git --version')
git_status=$?
if [ "$git_status" -eq 0 ] && [[ $git_version == 'git version '* ]]; then
    pass "git: $(first_line "$git_version")"

    # Ask the program, not the agent's environment. If author lookup fails, the config query
    # distinguishes an absent identity from a fatal config error. The per-call override tests
    # whether git still fails with explicit settings, without changing the tool's spawn command.
    identity=$(via_shell 'git var GIT_AUTHOR_IDENT')
    status=$?
    author=$(first_line "$identity")
    ident_format='^.+ <[^<>]+> [0-9]+ [+-][0-9]{4}$'
    if [ "$status" -eq 0 ] && [[ $author == *'<workload@example.invalid>'* ]]; then
        fail "git identity: git returned the pack's placeholder: $author"
    elif [ "$status" -eq 0 ] && [[ $author =~ $ident_format ]]; then
        pass "git identity: $author"
    else
        config=$(git_probe "git config --get-regexp '^user[.](name|email)$'")
        override=$(git_probe 'git -c user.name=Selftest -c user.email=selftest@example.invalid var GIT_AUTHOR_IDENT')
        fail "git identity: baseline (exit $status: $(diagnostic "${identity:-no output}")); user config ($config); explicit identity control ($override)"
    fi
else
    fail "git: 'git --version' failed (exit $git_status: $(diagnostic "${git_version:-no output}")); identity not checked"
fi

# --- git config, as a reader sees it ------------------------------------------------------
#
# `git config --list` and `git var` read DIFFERENT things, and a profile can satisfy one and not the
# other. Measured: with the identity delivered only as GIT_CONFIG_* environment entries, commits were
# authored correctly while a session reported
#
#   Notably absent: user.name and user.email
#
# because `--list` omits command-line config entirely. Every reader that asks git FOR CONFIG - a hook, a
# script, `gh`, a person running --list - saw nothing. So the list is asserted, not just the author.
# Asked as ONE command with an explicit separator, because the merge inside via_shell turns a newline
# between two commands into "; " and a line-based parse then reads them as a single value.
config_list=$(via_shell 'printf "%s|" "$(git config --get user.name)" "$(git config --get user.email)"')
config_status=$?
config_name=${config_list%%|*}
config_rest=${config_list#*|}
config_email=${config_rest%%|*}
if [ "$config_status" -eq 0 ] && [ -n "$config_name" ] && [ -n "$config_email" ]; then
    pass "git config: user.name and user.email are READABLE as config ($config_name <$config_email>)"
else
    fail "git config: 'git config --get user.name' returned '$(diagnostic "${config_list:-no output}")' (exit $config_status). The identity is set as GIT_AUTHOR_* variables, which decide the author but are invisible to 'git config'. GIT_CONFIG_GLOBAL must point at a real file; bin/install-signing.sh writes it."
fi

# --- git signing ---------------------------------------------------------------------------
#
# Asked of git, in a scratch repository, because that is the only place a signature can be made or
# refused. Two things fail here and nowhere earlier: the key was not copied in, or it arrived with
# permissions ssh-keygen rejects ("Permissions 0644 for ... are too open"). Neither is visible from the
# outside - `box profile show` resolves a signing key that may never reach the box.
#
# It runs only when the identity check above reached git at all: a box with no git would otherwise
# report this as a second, unrelated failure.
# The scratch repository is made by the BOX SHELL, IN THE WORKSPACE, and removed again. Two denials got
# it here, and both were the same mistake - choosing a path for the Shell instead of asking it:
#
#   strands-shell: mkdir: policy denied this operation on '/tmp/pi-box-signing-check' [default-deny]
#   strands-shell: mktemp: policy denied this operation on '/tmp/tmp.aaaaaa' [default-deny]
#
# A bare `mktemp -d` uses $TMPDIR, which is /tmp, and the Shell is granted neither /tmp nor $HOME. What
# it IS granted is the workspace, so the relative template puts the directory where git is allowed to
# work. `rm -rf` at the end keeps it out of the operator's tree.
if [ "$git_status" -eq 0 ]; then
    # Created inside the box's Shell, not here: $HOME in the box is a path only the box's sandbox can
    # write, so a directory made by the agent and handed over would not exist for git.
    signed=$(via_shell 'd=$(mktemp -d ./.pi-box-signing.XXXXXX) || exit 1; cd $d || exit 1; git init -q . && git commit -q --allow-empty -m signed 2>&1; v=$(git log -1 --format=%G? 2>&1); cd ..; rm -rf $d; printf %s $v')
    sign_status=$?
    # `%G?` prints G for a good signature, B for a bad one, N for none, E for a key that cannot be
    # checked. Matching G exactly matters: a `*G*` pattern also matches a nickname and would report a
    # good signature for a commit that carries none.
    case $signed in
        G)
            pass "git signing: an empty commit is signed, and git reports a good signature (G)"
            ;;
        N)
            fail "git signing: the commit was made unsigned. commit.gpgsign is true in [tool.git.env] and user.signingkey names a copy in the box's storage; an unsigned commit here means the key did not arrive."
            ;;
        B)
            fail "git signing: the signature is BAD (B). The copied key does not match the key signing, or gpg.ssh.allowedSignersFile names a different key's line."
            ;;
        *)
            fail "git signing: git reports '${signed:-no output}' (exit $sign_status) rather than a good signature. The key is copied from ~/.agent/ssh into the box's storage; check [[storage.files]] 'pi/signing' and that the host key is mode 600."
            ;;
    esac
fi

# --- gh ----------------------------------------------------------------------------------
#
# `gh` refused with `No permit policy matched` was a missing @box/gh pack, and it reads as a policy
# that needs widening. Naming the pack in the failure is the whole point of this line.
gh_version=$(via_shell 'gh --version')
case $gh_version in
    'gh version '*)
        pass "gh: $(first_line "$gh_version")"
        ;;
    *)
        fail "gh: 'gh --version' through the box shell returned '$(first_line "$gh_version")'. Add @box/gh to packs, which creates the tool table and its spawn permit."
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
        fail "GH_TOKEN: not a box placeholder. A literal in [agent.env] replaces the placeholder and defeats the route."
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
                fail "github: 'gh api user' failed: $(diagnostic "$login")"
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
