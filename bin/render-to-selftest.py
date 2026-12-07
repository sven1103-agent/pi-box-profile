#!/usr/bin/env python3
"""Turn the real profile into the self-test's throwaway profile.

Reads the rendered profile on stdin, writes the throwaway one on stdout.

Three changes, and only three, so that everything a session gets - packs, routes, plugin, storage
rows, filesystem grants - is carried through untouched. Each one was found by RUNNING the self-test,
not by reading it, which is the argument for having one:

1. `[agent] command` becomes `/bin/bash <inside-box.sh>`. A later table wins over the pack, which is
   what makes the override possible. `/bin/bash` and not `/bin/sh`: on macOS `/bin/sh` is a two-level
   shim that execs `/bin/bash` through `/private/var/select/sh`, and Box follows the first link and
   fails on the second:

       Error opening /private/var/select/sh: Operation not permitted

2. An `exec` grant for `/bin/bash`, merged into the EXISTING `[agent.filesystem]` table. The pack
   grants `exec` on node alone, so a command of `/bin/bash` is denied even though it starts:

       Failed to exec /bin/bash as variant for /bin/sh (1: Operation not permitted).

3. A `read_file` grant for the script itself. `/bin/bash` then starts and still cannot read it,
   because the agent's grants cover the project, node, pi and the box's storage and nothing under
   `~/.local/share`:

       /bin/bash: /Users/.../selftest-inside-box.sh: Operation not permitted

`read_file` on the exact file is the narrowest grant that works. `read` on the folder would hand the
agent every sibling kept there.

`agent-args` is dropped because it names a model the self-test never calls.
The working directory is NOT set here: a profile holds no `[agent] workspace`, because `box run` takes
it from where the operator started the run - measured as `a profile holds no `[agent] workspace`,
because `box run` sets it for each run`. `bin/selftest.sh` changes directory instead, which is the only
place that choice exists.
"""
import sys

# The existing read_file list, which both the exec grant and the script grant join. Matched on this
# line rather than the bare header, because `[agent.filesystem]` also appears in the comments above.
READ_FILE_LINE = "[agent.filesystem]\nread_file = ["


def render(text: str, runner: str) -> str:
    lines = [line for line in text.split("\n") if not line.startswith("agent-args")]
    text = "\n".join(lines)

    if READ_FILE_LINE not in text:
        raise SystemExit(
            "the rendered profile has no [agent.filesystem] read_file list to merge grants into"
        )

    # The exec grant goes immediately under the header; the script is added to the read_file list.
    merged = '[agent.filesystem]\nexec = ["/bin/bash"]\nread_file = [\n  "%s",' % runner
    text = text.replace(READ_FILE_LINE, merged, 1)

    # Appended last, so no later header can swallow it.
    text += (
        "\n# --- the self-test replaces the agent command -------------------------------------------\n"
        "#\n"
        "# Built by bin/render-to-selftest.py: the agent command is the in-box script, /bin/bash\n"
        "# joined [agent.filesystem] exec, and the script joined its read_file list. Every other\n"
        "# line is the real profile's, so the grants and the credential are the ones a session gets.\n"
        '[agent]\ncommand = ["/bin/bash", "%s"]\n' % runner
    )
    return text


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: render-to-selftest.py <inside-box.sh> < rendered-profile.toml")
    sys.stdout.write(render(sys.stdin.read(), sys.argv[1]))


if __name__ == "__main__":
    main()
