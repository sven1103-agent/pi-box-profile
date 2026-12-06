#!/usr/bin/env python3
"""Turn the real profile into the self-test's throwaway profile.

Reads the rendered profile on stdin, writes the throwaway one on stdout.

Two changes, and only two, so that everything a session gets - packs, routes, plugin, storage rows,
filesystem grants - is carried through untouched:

1. `[agent] command` becomes `/bin/bash <inside-box.sh>`. A later table wins over the pack, which is
   what makes the override possible. `/bin/bash` and not `/bin/sh`: on macOS `/bin/sh` is a two-level
   shim that execs `/bin/bash` through `/private/var/select/sh`, and Box follows the first link and
   fails on the second - measured from a real run:

       Error opening /private/var/select/sh: Operation not permitted
       Failed to exec /bin/bash as variant for /bin/sh (1: Operation not permitted).

2. An `exec` grant for `/bin/bash` is merged into the EXISTING `[agent.filesystem]` table. The pack
   grants `exec` on node alone, so a command of `/bin/bash` is denied even though it starts. The grant
   is merged rather than appended as a second `[agent.filesystem]` header, which TOML rejects outright
   ("TOML parse error ... [agent.filesystem]") instead of adding to the first.

`agent-args` is dropped because it names a model the self-test never calls.

Both of those were found by running the self-test, not by reading it - which is the whole argument for
having a self-test.
"""
import sys

# The table the exec grant joins. Matched on the read_file list rather than the bare header, because
# `[agent.filesystem]` also appears in comments above it.
MARKER = "[agent.filesystem]\nread_file = ["
EXEC_GRANT = '[agent.filesystem]\nexec = ["/bin/bash"]\nread_file = ['


def render(text: str, runner: str) -> str:
    lines = [line for line in text.split("\n") if not line.startswith("agent-args")]
    text = "\n".join(lines)

    if MARKER not in text:
        raise SystemExit(
            "the rendered profile has no [agent.filesystem] read_file list to merge the exec grant into"
        )
    text = text.replace(MARKER, EXEC_GRANT, 1)

    # Appended last, so no later header can swallow it.
    text += (
        "\n# --- the self-test replaces the agent command -------------------------------------------\n"
        "#\n"
        "# Built by bin/render-to-selftest.py: the agent command is the in-box script, and\n"
        "# /bin/bash joined [agent.filesystem] exec. Every other line is the real profile's, so the\n"
        '# grants and the credential are the ones a session gets.\n'
        '[agent]\ncommand = ["/bin/bash", "%s"]\n' % runner
    )
    return text


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: render-to-selftest.py <inside-box.sh> < rendered-profile.toml")
    sys.stdout.write(render(sys.stdin.read(), sys.argv[1]))


if __name__ == "__main__":
    main()
