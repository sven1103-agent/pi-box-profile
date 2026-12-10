#!/usr/bin/env node
/**
 * The check runner. Every check asserts one property of the profile, and says what it holds.
 *
 * ## Why this is a framework and not a script with assertions in it
 *
 * A profile is a document whose failures are all SILENT. Box accepts a profile that reaches no
 * host, starts pi with no models, denies nothing for reading while denying it for writing, or
 * carries a credential for a provider it has no route for. None of those is an error at
 * load; each is a session that does not work, or one that reaches further than its author
 * read. So the checks are the product, and the profile is the artifact they are about.
 *
 * ## The six kinds, and why they are separate
 *
 *   static   reads the repository alone. Runs anywhere, offline, on any OS. This is the kind
 *            that must never need a keychain, a Box install, or a network.
 *   bootstrap runs the installers - the checkout one and the curl-and-pipe one - into a throwaway
 *            HOME, and asserts what landed. No other kind runs what a reader actually types, which
 *            is why a green suite could not see the installer write nothing at all.
 *   render   runs the renderer and asserts the TOML it produces, on any machine.
 *   exec     runs Box itself. Mutates a fixture and proves the refusal names the right key.
 *   runner   runs the runner. A suite cannot see its own harness failing, and a dropped `--kind`
 *            flag once made CI green on a third of the checks; this kind is why that is visible.
 *
 * A skipped check prints its reason. A suite that reports "all passed" while skipping half its
 * checks is the failure this separation exists to make visible.
 *
 * ## Adding a check
 *
 * A check is a module in one of the kind folders exporting `checks`, an array of
 * `{ id, title, why, kind, run }`. `kind` must match the folder. Drop the file in; the runner
 * finds it. Nothing to register.
 *
 *   id      kebab-case, unique. Named for the PROPERTY, not the mechanism.
 *   title   one sentence a reader who will never open the file can act on.
 *   why     what breaks, silently, when this property stops holding. Not "for coverage".
 *   run     () => void. Throw to fail. Return a string to record a note.
 *
 * A check that cannot fail is not a check. Before adding one, break the property and watch it
 * fail; if it passes either way, the check is decoration.
 *
 *   node checks/run.mjs                  every kind this machine supports
 *   node checks/run.mjs --kind static    one kind
 *   node checks/run.mjs --only routes    ids/titles containing a substring
 *   node checks/run.mjs --list           what exists, without running it
 *   node checks/run.mjs --json           machine-readable, for CI
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The folders a check may live in, in the order they are run. */
export const KINDS = ["static", "render", "bootstrap", "host", "exec", "runner"];

/**
 * One place that answers "can this machine run a host check", so the answer is the same for
 * every check and stated once per run.
 */
export const machine = {
  platform: process.platform,
  get box() {
    return executable("box");
  },
  get security() {
    return process.platform === "darwin" && executable("/usr/bin/security");
  },
  get pi() {
    return executable("pi");
  },
};

function executable(name) {
  const path = process.env.PATH ?? "/usr/bin:/bin";
  const candidates = name.includes("/")
    ? [name]
    : path.split(":").filter(Boolean).map((dir) => join(dir, name));
  for (const candidate of candidates) {
    try {
      readFileSync(candidate, { flag: "r" });
      return candidate;
    } catch {
      /* the next one */
    }
  }
  return undefined;
}

/** Every check module, in a stable order so two runs report the same sequence. */
export async function loadChecks(kinds = KINDS) {
  const found = [];
  for (const kind of kinds) {
    const dir = join(ROOT, "checks", kind);
    let entries;
    try {
      entries = readdirSync(dir).filter((name) => name.endsWith(".mjs")).sort();
    } catch {
      continue;
    }
    for (const entry of entries) {
      const module = await import(join(dir, entry));
      for (const check of module.checks ?? []) {
        if (check.kind !== kind) {
          throw new Error(
            entry + " exports a check with kind " + JSON.stringify(check.kind) + " in the " + kind +
              " folder. The folder IS the kind, so a mismatch would run it under the wrong gate",
          );
        }
        found.push({ ...check, file: join(kind, entry) });
      }
    }
  }
  return found;
}

/** Run one check, recording a skip as a skip rather than a pass. */
export async function runOne(check, context) {
  const skip = check.skip?.(context);
  if (skip !== undefined) return { check, status: "skipped", note: skip };
  const started = Date.now();
  try {
    const note = await check.run(context);
    return { check, status: "passed", ms: Date.now() - started, note: typeof note === "string" ? note : undefined };
  } catch (error) {
    return { check, status: "failed", ms: Date.now() - started, note: error.message };
  }
}

/** Everything a check may read. Assembled once so no check invents its own environment. */
export async function context() {
  const home = process.env.HOME;
  const name = process.env.PI_BOX_PROFILE_NAME ?? "pi-box-profile";
  const { renderProfile, projectionDir, DEFAULT_MODEL, PROFILE_NAME, SHAPE_ONLY_IDENTITY } = await import("../bin/render.mjs");

  /*
   * `rendered` is the profile AS IT WOULD BE INSTALLED, so it needs the operator's identity from the
   * agent tree. Only one `host` check reads it, and `host` already skips without a staged profile - so
   * rendering it eagerly made the WHOLE RUNNER refuse on a fresh machine, before any kind was chosen.
   * That is the opposite of what `static` and `render` promise, and it is why the CI job was red on
   * `main`: every check in both kinds died at start-up with "no agent gitconfig found".
   *
   * So it is a getter. A kind that never reads it never renders it, and the stand-in used by
   * `static`/`render` is marked as such rather than being a default identity.
   */
  return {
    root: ROOT,
    home,
    name,
    projectionDir: projectionDir(home),
    defaultModel: DEFAULT_MODEL,
    profileName: PROFILE_NAME,
    machine,
    get rendered() {
      return renderProfile({ name, home, identity: SHAPE_ONLY_IDENTITY });
    },
  };
}

function formatText(results) {
  const lines = [];
  const counts = { passed: 0, failed: 0, skipped: 0 };
  let kind = "";
  for (const result of results) {
    if (result.check.kind !== kind) {
      kind = result.check.kind;
      const howMany = results.filter((candidate) => candidate.check.kind === kind).length;
      lines.push("", kind + " (" + howMany + ")");
    }
    counts[result.status] += 1;
    const mark = result.status === "passed" ? "ok  " : result.status === "skipped" ? "skip" : "FAIL";
    lines.push("  " + mark + "  " + result.check.id + " — " + result.check.title);
    if (result.status !== "passed" && result.note !== undefined) {
      for (const line of String(result.note).split("\n")) lines.push("          " + line);
    }
    if (result.status === "passed" && result.note !== undefined) lines.push("          " + result.note);
  }
  const total = counts.passed + counts.failed + counts.skipped;
  lines.push(
    "",
    counts.passed + " passed, " + counts.failed + " failed, " + counts.skipped + " skipped, " +
      total + " checked",
  );
  // A run where everything was skipped is not a green run, and saying so is the whole point of
  // counting skips separately.
  if (counts.passed === 0 && counts.skipped > 0) {
    lines.push("", "Nothing was verified: every check skipped on this machine. See each reason above.");
  }
  return lines.join("\n");
}

async function main(argv) {
  // `kinds` starts as the same ARRAY IDENTITY as KINDS so the first --kind can tell "everything, because
  // nothing was asked for" from "these, because they were". A copied default would make the first --kind
  // a no-op and run the whole suite instead of the requested subset.
  const flags = { kinds: KINDS, only: undefined, list: false, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--kind") {
      const kind = argv[++index];
      if (!KINDS.includes(kind)) throw new Error("unknown kind " + JSON.stringify(kind) + "; have " + KINDS.join(", "));
      /*
       * ACCUMULATE, and this is not a detail. `--kind host --kind exec` is how CI asks for both, and a
       * bare assignment kept only the last one - so the workflow reported a green run that had executed 5
       * of its 15 checks. Measured on this repository's own first green CI run, which is the shape of
       * failure a suite is least able to notice about itself.
       */
      if (flags.kinds === KINDS) flags.kinds = [];
      if (!flags.kinds.includes(kind)) flags.kinds.push(kind);
    } else if (argument === "--only") flags.only = argv[++index];
    else if (argument === "--list") flags.list = true;
    else if (argument === "--json") flags.json = true;
    else if (argument === "--help" || argument === "-h") {
      process.stdout.write("usage: node checks/run.mjs [--kind static|render|host|exec|runner] [--only text] [--list] [--json]\n");
      return 0;
    } else throw new Error("unknown argument: " + argument);
  }

  const shared = await context();
  let checks = await loadChecks(flags.kinds);
  if (flags.only !== undefined) {
    checks = checks.filter((check) => (check.id + " " + check.title).includes(flags.only));
    if (checks.length === 0) throw new Error("no check matches " + JSON.stringify(flags.only));
  }

  if (flags.list) {
    // Width from the data rather than a guessed constant: an id longer than the pad would otherwise run
    // into its title and read as one word.
    //
    // The KIND needs the same treatment. It was padded to a literal 7, which is exactly the length of
    // `bootstrap`, so padEnd added no space and the line read `bootstrapinstall-writes-all-four-locations`
    // - one word to every consumer, including this suite's own runner checks, which then reported the
    // whole kind as missing. Measured by adding the first kind whose name reached the pad.
    const kindWidth = Math.max(...KINDS.map((kind) => kind.length)) + 2;
    const width = Math.max(...checks.map((check) => check.id.length));
    for (const check of checks) {
      process.stdout.write(check.kind.padEnd(kindWidth) + check.id.padEnd(width + 2) + check.title + "\n");
    }
    return 0;
  }

  const results = [];
  for (const check of checks) results.push(await runOne(check, shared));

  if (flags.json) {
    process.stdout.write(
      JSON.stringify(
        {
          machine: { platform: shared.machine.platform, box: shared.machine.box ?? null, security: shared.machine.security ?? null },
          results: results.map((result) => ({
            id: result.check.id,
            kind: result.check.kind,
            title: result.check.title,
            status: result.status,
            ...(result.ms === undefined ? {} : { ms: result.ms }),
            ...(result.note === undefined ? {} : { note: result.note }),
          })),
        },
        null,
        2,
      ) + "\n",
    );
  } else {
    process.stdout.write(formatText(results) + "\n");
  }
  return results.some((result) => result.status === "failed") ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      process.stderr.write("checks: " + error.message + "\n");
      process.exit(2);
    },
  );
}
