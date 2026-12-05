/**
 * A check that only ever sees a valid profile has not measured the gate, only the happy path.
 *
 * These checks break their own fixture and assert that Box REFUSES it, naming the right key. Each one
 * is the other half of a static check: `routes-carry-no-nested-secret-form` says what this repository
 * does, and `box-refuses-the-nested-secret-form` says that doing otherwise would be refused.
 *
 * ## Why the fixture is mutated rather than committed in broken form
 *
 * A committed broken profile is a file someone will eventually "fix". A mutated one exists for the
 * length of one command, and its own diff is the evidence.
 *
 * Everything here runs from `checks/prepare.mjs`'s staging and restores what it changed, so a failed
 * check cannot leave a broken profile behind for the next run.
 *
 * Falsification of the gate itself: point one of these at a profile that is ACCEPTED and watch the
 * check fail with "Box accepted". That is what makes the rest of the suite's passes mean something.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { stagingPaths } from "../prepare.mjs";
import { box, skipUnlessPi, skipUnlessStaged } from "../host/merged.mjs";

/** Apply a mutation to the staged profile, ask Box, then put the file back. */
function withMutatedProfile(context, mutate) {
  const paths = stagingPaths();
  const backup = paths.profile + ".orig";
  copyFileSync(paths.profile, backup);
  try {
    writeFileSync(paths.profile, mutate(readFileSync(paths.profile, "utf8")));
    return box(context, ["profile", "show", context.name], { allowFailure: true });
  } finally {
    copyFileSync(backup, paths.profile);
    unlinkSync(backup);
  }
}

/** Apply a mutation to the staged plugin, ask Box, then put the file back. */
function withMutatedPlugin(context, mutate) {
  const file = stagingPaths().plugins + "/keychain/plugin.toml";
  const backup = file + ".orig";
  copyFileSync(file, backup);
  try {
    writeFileSync(file, mutate(readFileSync(file, "utf8")));
    return box(context, ["profile", "show", context.name], { allowFailure: true });
  } finally {
    copyFileSync(backup, file);
    unlinkSync(backup);
  }
}

/** Assert Box refused, and that the refusal names what the mutation broke. */
function refusedNaming(output, ...patterns) {
  if (output.failed !== true) {
    throw new Error(
      "Box ACCEPTED a profile it should have refused. Nothing below this check means anything until " +
        "this is fixed - the mutation was expected to break the profile and did not.",
    );
  }
  const text = output.stderr + output.stdout;
  const missing = patterns.filter((pattern) => !new RegExp(pattern, "m").test(text));
  if (missing.length > 0) {
    throw new Error(
      "Box refused it, but the message does not mention " + missing.map((p) => "/" + p + "/").join(", ") +
        ". A refusal that names the wrong key sends a reader to the wrong line:\n" + text.slice(0, 1200),
    );
  }
  const first = text.split("\n").find((line) => /error|not a|refus/i.test(line)) ?? text.split("\n")[0];
  return first.trim().replace(/^box: /, "").slice(0, 200);
}

export const checks = [
  {
    id: "box-refuses-a-table-declared-twice",
    title: "Box refuses a [filesystem] table written twice, so a second list does not silently replace the first",
    why:
      "A profile that opens [filesystem] again to add one deny replaces the whole list rather than " +
      "extending it. If Box accepted it, a narrowed profile would look right, read right, and confine " +
      "nothing - which is the single worst failure a boundary document can have.",
    kind: "exec",
    skip: skipUnlessStaged,
    run(context) {
      const output = withMutatedProfile(context, (text) =>
        text + '\n[filesystem]\ndeny = ["/nonexistent-second-table"]\n',
      );
      // Box's message for this is a TOML duplicate-key error, so the assertion is on the table name
      // rather than on a phrasing that would be brittle across Box versions.
      return "refused: " + refusedNaming(output, "filesystem");
    },
  },
  {
    id: "box-refuses-an-unresolvable-keychain-reference",
    title: "A keychain reference the reader cannot read stops the run, before the agent starts",
    why:
      "This is what a typo in a route looks like: not a provider error and not a 401, but a box that " +
      "does not start. Confirming Box refuses HERE is what makes the real keychain check meaningful - " +
      "if a missing item were tolerated, that check could pass while the session failed later.",
    kind: "exec",
    skip: skipUnlessPi,
    run(context) {
      const paths = stagingPaths();
      const file = paths.profile;
      const backup = file + ".orig";
      copyFileSync(file, backup);
      try {
        const original = readFileSync(file, "utf8");
        const mutated = original.replace(
          /^secret\.ref\s*=\s*"keychain:\/\/([^"]+)"/m,
          'secret.ref = "keychain://pi-box-profile-definitely-absent"',
        );
        /*
         * ASSERT the mutation landed. A `replace` whose pattern misses returns the input unchanged,
         * and the check then runs the REAL profile, sees it start, and reports a failure about Box
         * rather than about its own fixture. That happened while this suite was being written, which is
         * why the assertion is here rather than a comment saying the pattern matters.
         */
        if (mutated === original) {
          throw new Error(
            "the mutation matched nothing, so this check would be measuring the unmodified profile. " +
              "The route file's spelling has changed: " + (original.match(/^secret\.ref\s*=.*$/m)?.[0] ?? "no secret.ref line found"),
          );
        }
        writeFileSync(file, mutated);
        let output;
        try {
          output = {
            failed: false,
            stdout: execFileSync(context.machine.box, ["run", context.name, "--", "--version"], {
              cwd: context.root,
              encoding: "utf8",
              timeout: 120_000,
              killSignal: "SIGKILL",
              maxBuffer: 8 * 1024 * 1024,
              stdio: ["ignore", "pipe", "pipe"],
              env: {
                ...process.env,
                BOX_HOME: paths.home,
                PATH: paths.readerDir + ":" + (process.env.PATH ?? "/usr/bin:/bin"),
              },
            }),
            stderr: "",
          };
        } catch (error) {
          output = { failed: true, stdout: String(error.stdout ?? ""), stderr: String(error.stderr ?? "") };
        }
        if (output.failed !== true) {
          throw new Error(
            "a run with an unresolvable keychain reference did NOT fail. Either the reader silently " +
              "returned an empty value or Box tolerated it - both mean a missing key surfaces much " +
              "later as an authentication error that names nothing.",
          );
        }
        const text = output.stderr + output.stdout;
        if (!/B0113|B0104/.test(text)) {
          throw new Error(
            "the run failed, but not at the secret: expected B0113 or B0104 and got\n" + text.slice(0, 1500),
          );
        }
        return "refused with " + (/error\[B\d+\]/.exec(text)?.[0] ?? "a credential error");
      } finally {
        copyFileSync(backup, file);
        unlinkSync(backup);
      }
    },
  },
  {
    id: "box-refuses-a-reader-that-lives-in-a-writable-place",
    title: "Box refuses a host program inside the workspace, which is why the reader sits in ~/.local/bin",
    why:
      "A host program reads the keychain with the operator's own sign-in. Letting one live where a box " +
      "can write would let the agent replace the program that reads its own credential. This is the " +
      "property that forces install.sh's layout, so a change there has to meet it.",
    kind: "exec",
    skip: skipUnlessStaged,
    run(context) {
      const output = withMutatedPlugin(context, (text) =>
        text.replace(
          /^program\s*=\s*"[^"]*"/m,
          'program = "keychain-secret"',
        ).replace(
          /^search\s*=\s*\[[\s\S]*?\]/m,
          'search = ["' + context.root + '"]',
        ),
      );
      return "refused: " + refusedNaming(output, "workspace|can write");
    },
  },
  {
    id: "box-refuses-a-plugin-value-with-a-placeholder",
    title: "Box refuses a [options] value holding a placeholder, so the reader cannot be named portably there",
    why:
      "This is the constraint that decides how the profile names its reader at all. [options] takes " +
      "literal values, so a home-relative reader can only be declared through the plugin's own " +
      "`search` list. Measured, the refusal is \"holds a placeholder; a value is literal\".",
    kind: "exec",
    skip: skipUnlessStaged,
    run(context) {
      const output = withMutatedProfile(context, (text) =>
        text.replace(
          "[project]",
          '[options]\n"keychain.reader" = "${{ home }}/.local/bin/keychain-secret"\n\n[project]',
        ),
      );
      return "refused: " + refusedNaming(output, "placeholder|literal");
    },
  },
  {
    id: "box-refuses-a-storage-source-inside-its-own-home",
    title: "Box refuses a projection stored inside ~/.strands/box, which is why it lives in ~/.config",
    why:
      "A storage source inside the Box home could be rewritten by the box that copies it, and Box " +
      "refuses it outright. This is the refusal that decides where the projection goes, so a reader " +
      "who tries to tidy the layout into one folder meets it deliberately rather than by accident.",
    kind: "exec",
    skip: skipUnlessStaged,
    run(context) {
      const paths = stagingPaths();
      const output = withMutatedProfile(context, (text) =>
        text.replace(
          new RegExp(paths.projection.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"),
          paths.home + "/projection",
        ),
      );
      return "refused: " + refusedNaming(output, "box home");
    },
  },
];
