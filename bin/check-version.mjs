#!/usr/bin/env node
/**
 * One version, stated in one place, so a release cannot be half-done.
 *
 * The rule this enforces is the one that matters and the one that is easy to miss: **the version is
 * never written in prose.** A README that says "0.4.0" is wrong the moment the next release lands, and
 * nobody notices, because a version in prose reads as context rather than as a fact under maintenance.
 * So the only place a version lives is `package.json`, and this script refuses a version anywhere else.
 *
 * It also checks the two files a release must agree on: `package.json` and `CHANGELOG.md`'s most recent
 * heading. A release commit that bumps one and not the other is the mistake this exists for.
 *
 *   node bin/check-version.mjs          check
 *   node bin/check-version.mjs --print  print the version and exit
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

/** Directories a version may legitimately appear in, and why each is exempt. */
const EXEMPT = new Map([
  ["package-lock.json", "the lock file mirrors package.json by definition"],
  ["CHANGELOG.md", "the changelog is where a version is RECORDED, one heading per release"],
  ["bin/check-version.mjs", "this script, which names no version of its own"],
  ["package.json", "the manifest IS the one place the version lives - that is the whole rule"],
  [".github/workflows/checks.yml", "a workflow names node versions, not this package's"],
]);

/** Files that are not prose and cannot carry the mistake. */
const SKIP_EXTENSIONS = [".keychain-db", ".png", ".jpg", ".ico", ".lock"];

function walk(dir, found = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === ".git" || entry === "node_modules") continue;
    const path = join(dir, entry);
    const stats = statSync(path);
    if (stats.isDirectory()) walk(path, found);
    else found.push(path);
  }
  return found;
}

const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const version = manifest.version;
if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error("package.json version is not a plain x.y.z: " + JSON.stringify(version));
}

if (process.argv.includes("--print")) {
  process.stdout.write(version + "\n");
  process.exit(0);
}

const problems = [];

// 1. The changelog's newest heading must be this version. Sorted by document order, because a release
//    entry is prepended and that is the only ordering a reader can trust.
const changelog = readFileSync(join(ROOT, "CHANGELOG.md"), "utf8");
const heading = /^##\s+\[?v?(\d+\.\d+\.\d+)\]?/m.exec(changelog);
if (heading === null) {
  problems.push("CHANGELOG.md has no '## <version>' heading, so no release is recorded at all");
} else if (heading[1] !== version) {
  problems.push(
    "CHANGELOG.md's newest heading is " + heading[1] + " and package.json says " + version +
      ". A release bumps both, or neither.",
  );
}

// 2. No version in prose, anywhere else.
for (const path of walk(ROOT)) {
  const name = relative(ROOT, path);
  if (EXEMPT.has(name)) continue;
  if (SKIP_EXTENSIONS.some((extension) => name.endsWith(extension))) continue;
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    continue;
  }
  for (const [index, line] of text.split("\n").entries()) {
    // A bare x.y.z that is this package's version. A four-part version or one on a line naming another
    // tool is not this package's, and matching it would make the check noise.
    if (!line.includes(version)) continue;
    // Box and pi versions legitimately appear when a measurement is recorded, and a recorded
    // measurement is the one thing this repository must be free to state exactly. So a line that also
    // names box, pi or node is a citation rather than a claim about this package.
    if (/\bbox\b|\bpi\b|node|Strands/i.test(line)) continue;
    problems.push(
      name + ":" + (index + 1) + " states the current version in prose: " + line.trim().slice(0, 120) +
        "\n  Point at docs/RELEASING.md instead. A version in prose is wrong after the next release and nobody notices.",
    );
  }
}

if (problems.length > 0) {
  process.stderr.write(problems.join("\n") + "\n");
  process.exit(1);
}
process.stdout.write("version " + version + " agrees with CHANGELOG.md and appears in no prose\n");
