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
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stagingPaths } from "../prepare.mjs";
import { box, skipUnlessPi, skipUnlessStaged } from "../host/merged.mjs";

/**
 * A private copy of the staged Box home, per check.
 *
 * NOT mutate-in-place-and-restore. That was the first shape and it corrupted the staging: a run that
 * started a second suite over the same directory - which a recursive check did, once - left a mutated
 * profile behind, and the next eleven checks failed on a TOML parse error that pointed at the mutation
 * rather than at the cause. The backup was restored faithfully; the problem was that two runs believed
 * they owned the same file.
 *
 * A copy per check means an interrupted run, a timeout or a crash leaves the shared staging untouched,
 * and two runs cannot see each other. The cost is seven small files.
 */
function privateCopy(context, id) {
  const paths = stagingPaths();
  const suffix = id.replace(/[^a-z0-9-]/gi, "-");
  const home = paths.home + "-exec-" + suffix;
  rmSync(home, { recursive: true, force: true });
  cpSync(paths.home, home, { recursive: true });
  return {
    home,
    profile: join(home, "profiles", context.name, "profile.toml"),
    plugin: join(home, "plugins", "keychain", "plugin.toml"),
    /** The projection is a sibling of the Box home, so a copy has to be one too. */
    projection: paths.home + "-exec-" + suffix + "-projection",
    cleanup() {
      rmSync(home, { recursive: true, force: true });
      rmSync(paths.home + "-exec-" + suffix + "-projection", { recursive: true, force: true });
    },
  };
}

/** Ask Box about a private copy, with the profile's storage sources pointed at that copy. */
function askBox(context, copy, file, text) {
  writeFileSync(file, text);
  const output = execFileSync(
    context.machine.box,
    ["profile", "show", context.name],
    {
      cwd: context.root,
      encoding: "utf8",
      timeout: 30_000,
      killSignal: "SIGKILL",
      maxBuffer: 8 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        BOX_HOME: copy.home,
        HOME: process.env.HOME,
        PATH: stagingPaths().readerDir + ":" + (process.env.PATH ?? "/usr/bin:/bin"),
      },
    },
  ).toString();
  return { failed: false, stdout: output, stderr: "" };
}

/**
 * Apply a mutation to a private profile copy and ask Box.
 *
 * The mutation receives `copy` as well as the text, because one check needs to know the COPY's Box home -
 * deriving it from a path in the text works for the shared layout and is wrong for a copy, whose home
 * carries an `-exec-<id>` suffix. Measured: the derived path landed outside the copy's home, so Box
 * accepted a profile the check believed violated the rule.
 */
function withMutatedProfile(context, id, mutate) {
  const copy = privateCopy(context, id);
  try {
    const original = readFileSync(copy.profile, "utf8");
    const mutated = mutate(original, copy);
    if (mutated === original) {
      throw new Error("the mutation changed nothing, so this check would be measuring the unmodified profile");
    }
    return askBoxSafely(context, copy, copy.profile, mutated);
  } finally {
    copy.cleanup();
  }
}

/** Apply a mutation to a private plugin copy and ask Box. */
function withMutatedPlugin(context, id, mutate) {
  const copy = privateCopy(context, id);
  try {
    const original = readFileSync(copy.plugin, "utf8");
    const mutated = mutate(original);
    if (mutated === original) {
      throw new Error("the mutation changed nothing, so this check would be measuring the unmodified plugin");
    }
    writeFileSync(copy.plugin, mutated);
    return askBoxSafely(context, copy, copy.plugin, mutated);
  } finally {
    copy.cleanup();
  }
}

/** Run Box, turning a non-zero exit into the object shape the assertions expect. */
function askBoxSafely(context, copy, file, text) {
  try {
    return askBox(context, copy, file, text);
  } catch (error) {
    return { failed: true, stdout: String(error.stdout ?? ""), stderr: String(error.stderr ?? "") };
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
      const output = withMutatedProfile(context, "table-declared-twice", (text) =>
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
      // A private copy, for the same reason every other mutation here uses one: an interrupted run must
      // not leave the shared staging holding a profile whose route points at a keychain item that does
      // not exist, because the next eleven checks would then fail on a B0113 that they did not cause.
      const copy = privateCopy(context, "unresolvable-reference");
      try {
        const original = readFileSync(copy.profile, "utf8");
        const mutated = original.replace(
          /^secret\.ref\s*=\s*"keychain:\/\/([^"]+)"/m,
          'secret.ref = "keychain://pi-box-profile-definitely-absent"',
        );
        /*
         * ASSERT the mutation landed. A `replace` whose pattern misses returns the input unchanged, and
         * the check then runs the REAL profile, sees it start, and reports a failure about Box rather than
         * about its own fixture. That happened while this suite was being written, which is why the
         * assertion is here rather than a comment saying the pattern matters.
         */
        if (mutated === original) {
          throw new Error(
            "the mutation matched nothing, so this check would be measuring the unmodified profile. " +
              "The route file's spelling has changed: " +
              (original.match(/^secret\.ref\s*=.*$/m)?.[0] ?? "no secret.ref line found"),
          );
        }
        writeFileSync(copy.profile, mutated);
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
                BOX_HOME: copy.home,
                PATH: stagingPaths().readerDir + ":" + (process.env.PATH ?? "/usr/bin:/bin"),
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
        copy.cleanup();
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
      const output = withMutatedPlugin(context, "reader-in-workspace", (text) =>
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
      const output = withMutatedProfile(context, "options-placeholder", (text) =>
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
      /*
       * The source is taken from the TEXT being mutated rather than from `stagingPaths()`. A private copy
       * has its own Box home, so a path read from the shared staging names a directory the copy never
       * mentions - and the mutation would then change nothing while the check reported that Box accepted a
       * profile it was never shown.
       */
      /*
       * The projection is moved INTO the private copy's Box home, which is the violation: "box copies no
       * file from there". The destination comes from the TEXT being mutated rather than from
       * `stagingPaths()`, because a private copy has its own home - a path read from the shared staging
       * would name a directory the copy never mentions, so the mutation would change nothing while the
       * check reported that Box accepted a profile it was never shown. Measured exactly that way.
       */
      const output = withMutatedProfile(context, "storage-in-box-home", (text, copy) => {
        const sources = [...text.matchAll(/^source\s*=\s*"([^"]*-projection\/[^"]*)"/gm)].map((found) => found[1]);
        if (sources.length === 0) throw new Error("the profile names no projection source, so nothing can be moved");
        const projectionDir = sources[0].replace(/\/[^/]+$/, "");
        // The COPY's own home, passed in rather than derived: a copy's home carries an `-exec-<id>` suffix,
        // and a path derived from the text names the shared staging, which the copy never mentions - so
        // the mutation would move the files somewhere legal and the check would read that as Box tolerating
        // a violation. Measured exactly that way.
        return text.replaceAll(projectionDir, copy.home + "/projection");
      });
      return "refused: " + refusedNaming(output, "box home");
    },
  },
];
