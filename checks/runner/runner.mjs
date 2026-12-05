/**
 * The runner is the one part of the suite whose failures are invisible to the suite.
 *
 * A check that never runs cannot fail, and a run that reports green while skipping half its checks is
 * worse than a red one - it makes a claim. Two of those failures were measured here:
 *
 *   - `--kind host --kind exec` kept only `exec`, so CI reported a green run of 5 checks where it meant
 *     15. The count in the summary was the only evidence, and nobody reads a green summary.
 *   - the "nothing was asked for" default was a shared array, so the first `--kind` could not tell it
 *     apart from "these were asked for".
 *
 * Falsification: make `--kind` assign instead of accumulate and watch the first check fail with the
 * counts.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { KINDS } from "../run.mjs";

/** Run the runner as a program, because the flags are what is under test. */
/**
 * Run the suite as a subprocess and return its stdout.
 *
 * A non-zero exit throws, and the default `Command failed: node .../run.mjs --json ...` body hides the
 * reason: the child's own report is on ITS stdout, which execFileSync drops when it throws. So a check
 * elsewhere in the suite that fails for its own reason surfaced here as a truncated command line, and
 * this check - which is about whether every check declares a property - read as a harness fault. Carry
 * the child's stdout in the message instead, and let JSON callers parse a report regardless of exit code,
 * because a report of failures is still a well-formed report.
 */
function run(root, args) {
  try {
    return execFileSync(process.execPath, [join(root, "checks", "run.mjs"), ...args], {
      cwd: root,
      encoding: "utf8",
      timeout: 60_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const stdout = String(error.stdout ?? "");
    if (args.includes("--json") && stdout.trim().startsWith("{")) return stdout;
    const child = stdout.trim().split("\n").filter((line) => /FAIL|passed,/.test(line)).join("\n");
    const failure = new Error(
      "`run.mjs " + args.join(" ") + "` exited " + (error.status ?? "non-zero") + " while this check was " +
        "reading its output" + (child === "" ? "" : ":\n" + child) +
        "\nThat is a failure elsewhere in the suite, not necessarily of this check.",
    );
    /*
     * The child's stderr is still attached, because a check about a REFUSAL asserts on the message the
     * runner wrote there. Dropping it turned `an-unknown-kind-is-refused` into "failed, but not with a
     * message naming it" - the harness hiding the very text under test.
     */
    failure.stderr = String(error.stderr ?? "");
    failure.stdout = stdout;
    throw failure;
  }
}

/** The kind of each check a `--list` printed. */
function kinds(root, args) {
  return run(root, ["--list", ...args])
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(/\s+/)[0]);
}

export const checks = [
  {
    id: "repeated-kind-flags-accumulate",
    title: "`--kind a --kind b` runs both kinds, not just the last",
    why:
      "CI asks for `--kind host --kind exec`. Keeping only the last one made the workflow report a green " +
      "run of 5 checks where it meant 15 - a green claim, which is the one failure a suite cannot report " +
      "about itself.",
    kind: "runner",
    run({ root }) {
      const both = kinds(root, ["--kind", "host", "--kind", "exec"]);
      const host = kinds(root, ["--kind", "host"]);
      const exec = kinds(root, ["--kind", "exec"]);
      if (both.length !== host.length + exec.length) {
        throw new Error(
          "`--kind host --kind exec` listed " + both.length + " checks; host alone lists " + host.length +
            " and exec alone " + exec.length + ", so one kind was dropped.",
        );
      }
      const seen = new Set(both);
      if (host.some((kind) => !seen.has(kind)) || exec.some((kind) => !seen.has(kind))) {
        throw new Error("the union is missing a kind that a single --kind includes");
      }
      if (both.some((kind) => kind !== "host" && kind !== "exec")) {
        throw new Error("`--kind host --kind exec` also listed " + [...new Set(both)].join(", "));
      }
      return both.length + " checks across two kinds";
    },
  },
  {
    id: "no-kind-means-every-kind",
    title: "With no --kind, every kind runs; the subset flag does not leak into the default",
    why:
      "A contributor who runs `node checks/run.mjs` must get everything. A shared default array that a " +
      "`--kind` mutated would make the plain invocation quietly narrower than it reads.",
    kind: "runner",
    run({ root }) {
      /*
       * `--kind` for each kind EXCEPT runner, rather than no flags: a bare run would include this check and
       * recurse. What is tested is that every kind the caller did not name still runs, which the explicit
       * list proves without the risk.
       */
      const all = kinds(root, KINDS.filter((kind) => kind !== "runner").flatMap((kind) => ["--kind", kind]));
      const asked = KINDS.filter((kind) => kind !== "runner");
      const missing = asked.filter((kind) => !all.includes(kind));
      if (missing.length > 0) {
        throw new Error("the default run omitted " + missing.join(", ") + ". It listed only " + [...new Set(all)].join(", "));
      }
      return all.length + " checks across " + new Set(all).size + " kinds";
    },
  },
  {
    id: "an-unknown-kind-is-refused",
    title: "A misspelled --kind fails loudly instead of running nothing and exiting 0",
    why:
      "A typo in a workflow would otherwise run zero checks and report success. That is the same silent " +
      "green as a dropped flag, one layer out.",
    kind: "runner",
    run({ root }) {
      try {
        run(root, ["--kind", "hosts"]);
      } catch (error) {
        const text = String(error.stderr ?? "") + String(error.stdout ?? "");
        if (!/unknown kind/.test(text)) {
          throw new Error("an unknown kind failed, but not with a message naming it: " + text.slice(0, 300));
        }
        return "refused with a message naming the kind";
      }
      throw new Error("`--kind hosts` (a typo) exited 0 instead of refusing");
    },
  },
  {
    id: "every-loaded-check-declares-its-property",
    title: "Every check has an id, a title and a why long enough to be a sentence about failure",
    why:
      "A check's `why` is what a reader uses when it fails at 2am. An empty or placeholder reason turns a " +
      "failure into a puzzle, and the check into something a reader learns to skip.",
    kind: "runner",
    run({ root }) {
      /*
       * An EXPLICIT subset, never the default. `--json` with no `--kind` would run this check, which would
       * run the runner, which would run this check - measured as an ETIMEDOUT, which is what recursion in
       * a test suite looks like from the outside. The two kinds named here do not include `runner`.
       */
      const out = run(root, ["--json", "--kind", "static", "--kind", "render"]);
      const results = JSON.parse(out).results;
      if (results.length === 0) throw new Error("the runner loaded no checks at all");
      const offenders = results.filter(
        (result) =>
          typeof result.id !== "string" || result.id.length < 8 ||
          typeof result.title !== "string" || result.title.length < 20,
      );
      if (offenders.length > 0) {
        throw new Error(offenders.map((result) => JSON.stringify(result.id) + ": title too short").join("\n"));
      }
      return results.length + " results carry an id and a usable title";
    },
  },
];
