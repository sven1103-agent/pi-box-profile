#!/usr/bin/env node
/**
 * Print the git config file the box uses.
 *
 * A FILE rather than `GIT_CONFIG_COUNT` entries, for a measured reason: `git config --get user.name`
 * reads those entries and `git config --list` does NOT - it omits command-line config entirely. So a
 * profile that stated the identity only that way produced a session that reported
 *
 *   Notably absent: user.name and user.email
 *
 * while commits were authored correctly. Every reader that asks git FOR CONFIG - a hook, a script, `gh`,
 * a person running `git config --list` - saw nothing at all. A real file is visible to `--list`, to
 * `--show-origin`, and to a child process that re-reads the config.
 *
 * The AUTHOR still comes from the four GIT_AUTHOR_ and GIT_COMMITTER_ variables in the profile, because
 * git reads the environment BEFORE any config - measured, and the reason `user.name` is stated twice.
 * This file is what the rest of the world reads; the variables are what decides the commit.
 *
 * The pack's two SSH->HTTPS rewrites are absent on purpose: a box cannot carry SSH (the gateway handles
 * only HTTP/HTTPS, and @box/git refuses SSH), so a `git@github.com:` remote should fail loudly rather
 * than be quietly rewritten into a URL that looks like it worked.
 *
 * `includeIf`, `include`, credential helpers and `core.sshCommand` are all deliberately absent: this
 * file
 * describes ONE identity inside a box, and the agent tree's `~/.agent/gitconfig` is where the operator's
 * host conventions live. Copying those in would carry `~/.ssh` paths and an ssh wrapper the box cannot run.
 */
import { gitConfigPath, gitIdentity, signingDir } from "./render.mjs";

const identity = gitIdentity();
const signing = signingDir();
process.stdout.write(
  [
    "# Written by bin/gitconfig.mjs. Do not edit: re-run bin/install.sh instead.",
    "#",
    "# Read INSIDE a box, through GIT_CONFIG_GLOBAL. The author of a commit still comes from the",
    "# GIT_AUTHOR_*/GIT_COMMITTER_* variables in the profile, because git reads the environment",
    "# before any config - see docs/TRAPS.md 37.",
    `# put at ${gitConfigPath()}`,
    "",
    "[user]",
    `\tname = ${identity.name}`,
    `\temail = ${identity.email}`,
    // The signing key is a COPY: ~/.agent is denied for every workload in the box, and Box refuses a
    // grant that reaches a credential store.
    `\tsigningkey = ${signing}/github_login_ed25519`,
    "",
    "[gpg]",
    "\tformat = ssh",
    "",
    '[gpg "ssh"]',
    `\tallowedSignersFile = ${signing}/allowed_signers`,
    "",
    "[commit]",
    "\tgpgsign = true",
    "",
    "[tag]",
    "\tgpgsign = true",
    "",
  ].join("\n"),
);
