/**
 * The README is the only document most readers open, so its factual claims need a check.
 *
 * ## Why this exists
 *
 * A review of the first README found eight factual errors, and every one of them was a fact that had
 * moved inside the repository while the prose stayed put:
 *
 *   - it said "four kinds" in three places, because a fifth (`runner`) was added afterwards
 *   - it documented `node checks/run.mjs` as "every kind this machine supports", measured at 26 passed
 *     and 15 SKIPPED on a fresh clone, because `checks/prepare.mjs` was never named
 *   - it gave `npm run server` as a command, which belongs to another project and not to this one
 *   - it listed the install flags by two of their six names
 *   - it never mentioned the model `bin/render.mjs` writes, or that keychain items must be created
 *
 * None of those is a typo. Each is a claim that the code could have contradicted, and did. So the
 * claims that CAN be derived are derived here rather than restated in prose, and the ones that cannot
 * are asserted to still be present - a deleted section is as much a drift as a wrong sentence.
 *
 * ## Why the facts are looked for across `docs/` and not only in the README
 *
 * A README that carries every fact is a README nobody reads. Splitting it into `docs/` moved the
 * install flags, the keychain commands and the kind table out of the README - and the checks that
 * pinned those facts started failing, correctly, because they were reading one file.
 *
 * The property each check asserts is that a READER can find the fact, not that one particular file
 * repeats it. So `documentation()` concatenates the README with every Markdown page under `docs/` and
 * the checks read that. A fact deleted everywhere still fails; a fact that moved is still pinned.
 *
 * The narrowing matters for one check only: `readme-install-command-is-the-first-thing` reads the
 * README alone, because its whole claim is about the ORDER of the page a visitor lands on.
 *
 * The version rule is enforced elsewhere (`bin/check-version.mjs`); this check deliberately does not
 * restate it.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { KINDS } from "../run.mjs";

const readFile = (root, name) => readFileSync(join(root, name), "utf8");

/** Every page the documentation consists of: the README, plus everything under `docs/`, recursively. */
function documentationPages(root) {
  const walk = (dir, found = []) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path, found);
      else if (entry.endsWith(".md")) found.push(relative(root, path));
    }
    return found;
  };
  return walk(join(root, "docs"));
}

/**
 * The documentation as one text, for the checks that ask "can a reader find this fact".
 *
 * The README is included because it is where a visitor arrives; `docs/` is included because that is
 * where the detail lives now. Neither file is required to carry a fact on its own.
 */
const readme = (root) =>
  ["README.md", ...documentationPages(root)]
    .map((name) => readFile(root, name))
    .join("\n\n");

/** The README alone, for the checks whose claim is about the page a visitor lands on. */
const readmeAlone = (root) => readFile(root, "README.md");

/**
 * The pages that tell a reader to DO something: everything except the records.
 *
 * `TRAPS.md` and `decisions/` exist to state exactly what was measured, so a shell assignment there is a
 * citation rather than configuration. A check that asked them to avoid another project's variable names
 * would forbid the repository from recording the evidence its own limits rest on.
 */
const instructions = (root) =>
  ["README.md", ...documentationPages(root)]
    .filter((name) => !name.includes("TRAPS.md") && !name.includes("decisions/"))
    .map((name) => readFile(root, name))
    .join("\n\n");

/** Every `[label](path)` link that is not a URL. */
function localLinks(text) {
  return [...text.matchAll(/\]\(([^)\s]+)\)/g)]
    .map((found) => found[1])
    .filter((target) => !/^[a-z]+:/i.test(target) && !target.startsWith("#"))
    /*
     * A fragment is part of the URL, not part of the path. `../README.md#what-a-profile-is` points at a
     * file that exists, and testing the fragment as a filename reported it as a broken link - measured on
     * the first cross-page anchor this documentation gained.
     */
    .map((target) => target.split("#")[0])
    .filter((target) => target !== "");
}

/** Every `[label](page#fragment)` link that names a fragment, as `{ page, fragment }`. */
function anchoredLinks(text) {
  return [...text.matchAll(/\]\(([^)\s#]+)#([^)\s]+)\)/g)]
    .map((found) => ({ page: found[1], fragment: found[2] }))
    .filter((link) => !/^[a-z]+:/i.test(link.page));
}

/**
 * The heading anchors a Markdown page offers, in the form GitHub generates: lowercased, punctuation
 * dropped, spaces to dashes. GitHub's exact rule is longer than this, so the comparison is deliberately
 * the forgiving direction - a fragment this accepts and GitHub does not is a missed lint, while one it
 * rejects is a false alarm about a heading that exists.
 */
function headingAnchors(text) {
  return [...text.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map((found) =>
    found[1]
      .toLowerCase()
      .replace(/`/g, "")
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .trim()
      .replace(/\s+/g, "-"),
  );
}

export const checks = [
  {
    id: "readme-documents-every-check-kind",
    title: "The documentation carries a table row for every kind the runner loads, and no row for a kind it does not",
    why:
      "A kind added without its row is a check nobody knows runs; a row for a kind that no longer exists " +
      "sends a reader to `--kind` a name the runner refuses. The first README drifted this way within one " +
      "commit of adding `runner`.",
    kind: "static",
    run({ root }) {
      const text = readme(root);
      /*
       * A TABLE ROW, not a bare mention. Matching the backticked name anywhere is what let this check pass
       * while the kind table was deleted: `exec` appears in prose about MCP sandboxes and in two trap
       * titles, so every kind still had its backticked name in the document after the table was gone.
       * Measured by deleting the rows and watching the old form report all six present.
       */
      const row = (kind) => new RegExp("^\\|\\s*`" + kind + "`\\s*\\|", "m").test(text);
      const missing = KINDS.filter((kind) => !row(kind));
      if (missing.length > 0) {
        throw new Error(
          "the documentation carries no table row for the check kind(s) " + missing.join(", ") + ". The runner " +
            "loads " + KINDS.length + " kinds, so the table a reader picks a --kind from is incomplete.",
        );
      }
      // The count in the prose must match what the runner would report, or a reader reconciles a
      // number against reality and finds the document wrong.
      const claimed = /(\d+) checks: ([^.]+)\./.exec(text);
      if (claimed === null) return KINDS.length + " kinds named, no total count claimed";
      const stated = Number(claimed[1]);
      const listed = [...claimed[2].matchAll(/(\d+)\s+([a-z]+)/g)].map((found) => ({ count: Number(found[1]), kind: found[2] }));
      const notAKind = listed.filter((entry) => !KINDS.includes(entry.kind));
      if (notAKind.length > 0) {
        throw new Error("the total counts things that are not kinds: " + notAKind.map((e) => e.kind).join(", "));
      }
      const sum = listed.reduce((total, entry) => total + entry.count, 0);
      if (sum !== stated) {
        throw new Error(
          "the README says " + stated + " checks but its own per-kind counts sum to " + sum + ". Both are " +
            "derivable from `node checks/run.mjs --list`.",
        );
      }
      const covered = new Set(listed.map((entry) => entry.kind));
      const absent = KINDS.filter((kind) => !covered.has(kind));
      if (absent.length > 0) {
        throw new Error("the per-kind counts omit " + absent.join(", ") + ", so the total is not a total");
      }
      return stated + " checks across " + listed.length + " kinds, and the counts agree";
    },
  },
  {
    id: "readme-names-the-staging-step",
    title: "The README names `checks/prepare.mjs` wherever it claims to run every check",
    why:
      "`host` and `exec` skip until the profile is staged, so `node checks/run.mjs` on a fresh clone " +
      "reports 26 passed and 15 skipped. Describing that as \"every kind this machine supports\" tells a " +
      "reader their tooling is incomplete when the real cause is a missing command.",
    kind: "static",
    run({ root }) {
      const text = readme(root);
      if (!/checks\/prepare\.mjs|npm run check:host|npm run prepare/.test(text)) {
        throw new Error(
          "the documentation never names checks/prepare.mjs, and 15 of the checks skip without it. Either " +
            "document the staging step or stop claiming the suite runs in full.",
        );
      }
      return "the staging step is documented";
    },
  },
  {
    id: "readme-keychain-setup-is-runnable",
    title: "The README's keychain instructions use commands that exist and read back through the reader",
    why:
      "The blocking gap in the first README: it explained that keys live in a keychain and never said how " +
      "one gets there. An operator installed successfully, then met `B0113`. A fix that pasted a command " +
      "which does not run would be worse than the gap.",
    kind: "static",
    run({ root }) {
      const text = readme(root);
      /*
       * The line must CREATE an item with a secret, so the match requires `-w` on the same line. Reading the
       * first `add-generic-password` occurrence and testing its flags separately is what let this pass on a
       * `create-keychain -p` line, which creates no item at all: measured by deleting the item loop and
       * watching it report "does not pass the secret with -w" while the reader had nothing to run.
       */
      const add = /security add-generic-password\b[^\n]*-w\b[^\n]*/.exec(text);
      if (add === null) {
        throw new Error(
          "the documentation shows no `security add-generic-password ... -w` line, so a reader has no way to " +
            "create a keychain item and the first run stops at B0113",
        );
      }
      if (!/-s\b/.test(add[0])) throw new Error("the add-generic-password line names no service, so the route cannot find it");
      /*
       * The services the README tells a reader to create must be the ones the routes actually name. This
       * is the check that would have caught a renamed provider: the loop would create an item nothing
       * reads, and the route would look for one nothing creates.
       */
      const routes = readFileSync(join(root, "projection", "routes.toml"), "utf8");
      const referenced = [...routes.matchAll(/^secret\.ref\s*=\s*"keychain:\/\/([^"]+)"/gm)].map((found) => found[1]);
      const missing = referenced.filter((service) => !text.includes(service));
      if (missing.length > 0) {
        throw new Error(
          "the routes name keychain service(s) " + missing.join(", ") + " that the README never tells a reader " +
            "to create, so install succeeds and the run stops with B0113",
        );
      }
      // And the override variable, without which a reader whose keys live elsewhere has no way in.
      if (!/PI_BOX_KEYCHAIN/.test(text)) {
        throw new Error("the README never mentions PI_BOX_KEYCHAIN, the only way to name another keychain file");
      }
      return referenced.length + " routed services documented, plus PI_BOX_KEYCHAIN";
    },
  },
  {
    id: "readme-documents-the-flags-the-scripts-parse",
    title: "Every flag `install.sh` and `render.mjs` parse appears in the README",
    why:
      "The first README documented two of `install.sh`'s six flags, so `--name` and `--run` - the two a " +
      "second installation needs - were invisible. A flag nobody can find is a flag that does not exist " +
      "for the reader.",
    kind: "static",
    run({ root }) {
      /*
       * `instructions`, not `readme`: a flag has to be findable where a reader looks for what to type.
       * TRAPS.md records `--no-verify` inside a measured command line, so including it made this check
       * pass while the flag was deleted from every page that documents it - measured by renaming the flag
       * in INSTALL.md and REFERENCE.md and watching the check stay green.
       */
      const text = instructions(root);
      const missing = [];
      for (const [script, file] of [
        ["install.sh", join(root, "bin", "install.sh")],
        ["render.mjs", join(root, "bin", "render.mjs")],
        ["bootstrap.sh", join(root, "bin", "bootstrap.sh")],
      ]) {
        const source = readFileSync(file, "utf8");
        /*
         * Only the flags the script BRANCHES on, never every `--something` in its text. The first form of
         * this pattern scraped `--projection` out of render.mjs's own usage string and then demanded the
         * README document a flag that exists only as an example - a check inventing a requirement.
         *
         * Two branch shapes, one per language:
         *   shell:  `--name)` in a case arm
         *   node:   `argument === "--no-model"` or `"--no-model")`
         */
        const flags = new Set([
          ...[...source.matchAll(/^\s*--([a-z][a-z-]{2,})\)/gm)].map((found) => "--" + found[1]),
          ...[...source.matchAll(/===\s*"--([a-z][a-z-]{2,})"/g)].map((found) => "--" + found[1]),
          ...[...source.matchAll(/"--([a-z][a-z-]{2,})"\s*\)/g)].map((found) => "--" + found[1]),
        ]);
        flags.delete("--help");
        for (const flag of flags) {
          if (!text.includes(flag)) missing.push(script + " " + flag);
        }
      }
      if (missing.length > 0) {
        throw new Error("the README documents no " + missing.join(", ") + ", which the scripts accept");
      }
      return "every long flag of both scripts is documented";
    },
  },
  {
    id: "readme-commands-run-where-it-says",
    title: "No command in the README names an npm script this repository does not have",
    why:
      "The first README gave `npm run server` to launch a dashboard. That is another project's script; " +
      "run here it exits with `Missing script`. The command is correct one directory away, which is " +
      "exactly the kind of error a reader trusts and an author does not notice.",
    kind: "static",
    run({ root }) {
      const text = readme(root);
      const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
      const available = new Set(Object.keys(manifest.scripts ?? {}));
      const used = [...new Set([...text.matchAll(/npm run ([a-z:.-]+)/g)].map((found) => found[1]))];
      /*
       * `npm run server` is a legitimate mention and NOT this package's script. It is a mention rather than
       * a claim because the README says where it lives - so the exception is checked BEFORE the manifest and
       * withdrawn the moment that sentence goes. Measured the other way first: the manifest filter ran first
       * and reported `server` as unknown even with the sentence present.
       */
      const foreign = new Set();
      if (used.includes("server")) {
        /*
         * The exception is withdrawn entirely: this repository no longer documents another project's
         * commands. A `npm run server` here would be a claim that it works here, and it does not.
         */
        throw new Error(
          "the README runs `npm run server`, which is not a script in this package. A reader would run it " +
            "here and get `Missing script`.",
        );
      }
      const unknown = used.filter((name) => !available.has(name) && !foreign.has(name));
      if (unknown.length > 0) {
        throw new Error(
          unknown.join(", ") + " is not a script in this package (have " + [...available].join(", ") + "). If the " +
            "command belongs to another repository, say so beside it.",
        );
      }
      return (
        used.length + " npm scripts referenced; " +
        (foreign.size === 0 ? "all are this package's" : [...foreign].join(", ") + " names its own checkout")
      );
    },
  },
  {
    id: "readme-links-resolve",
    title: "Every relative link in the documentation points at a path that exists",
    why:
      "A README whose links 404 reads as abandoned, and the reader loses the one place the reasoning " +
      "lives. Splitting explanation out of the README makes this worse, not better: the links become the " +
      "only route to the measured facts.",
    kind: "static",
    run({ root }) {
      /*
       * Resolved against the file each link appears in, not against the repository root. A `docs/` page
       * links to its sibling as `TRAPS.md` and to the profile as `../profile/policy.dw`, and both are
       * correct there while neither is correct from the root - which is how a link check reports a broken
       * tree when the tree is fine.
       */
      const pages = ["README.md", ...documentationPages(root)];
      const broken = [];
      let count = 0;
      for (const page of pages) {
        for (const target of localLinks(readFile(root, page))) {
          count += 1;
          if (!existsSync(join(root, page, "..", target))) broken.push(page + " -> " + target);
        }
      }
      if (broken.length > 0) throw new Error("the documentation links to paths that do not exist: " + broken.join(", "));

      /*
       * A fragment is checked too, and separately. `../README.md#a-heading-that-was-renamed` resolves to a
       * file that exists and lands the reader at the top of the page, which is the failure mode a
       * path-only check cannot see: the link works and the target is gone.
       */
      const badAnchors = [];
      let anchors = 0;
      for (const page of pages) {
        for (const link of anchoredLinks(readFile(root, page))) {
          anchors += 1;
          const target = join(root, page, "..", link.page);
          if (!existsSync(target)) continue; // already reported above
          if (!headingAnchors(readFileSync(target, "utf8")).includes(link.fragment)) {
            badAnchors.push(page + " -> " + link.page + "#" + link.fragment);
          }
        }
      }
      if (badAnchors.length > 0) {
        throw new Error(
          "the documentation links to headings that no longer exist: " + badAnchors.join(", ") +
            ". The path works, so the reader lands at the top of the page instead of at the section.",
        );
      }

      return count + " local links and " + anchors + " heading anchors across " + pages.length + " pages, all present";
    },
  },
  {
    id: "readme-credits-the-projects-it-stands-on",
    title: "The README links Strands Box and pi - the two projects this is a profile of and for",
    why:
      "The first question about a profile is what it is a profile of. Unlinked, this repository reads as " +
      "self-contained and the answer is left to be inferred from a file listing. These two links are the " +
      "whole dependency surface: nothing here is useful without Box, and nothing runs without pi.",
    kind: "static",
    run({ root }) {
      const text = readme(root);
      const required = [
        ["Strands Box", /\[Strands Box\]\(https:\/\/github\.com\/strands-agents\/box\)/],
        ["the pi coding agent", /\[pi coding agent\]\(https:\/\/pi\.dev\)/],
      ];
      const missing = required.filter(([, pattern]) => !pattern.test(text)).map(([name]) => name);
      if (missing.length > 0) {
        throw new Error(
          "the README does not link " + missing.join(", ") + ". It is a profile of and for those projects, " +
            "and a visitor cannot place it without the link.",
        );
      }
      return required.length + " projects linked";
    },
  },
  {
    id: "readme-does-not-depend-on-a-launcher",
    title: "The README documents no orchestrator, and every command in it runs from this checkout",
    why:
      "A profile is a Box document. Describing a particular launcher to start it turns this repository into " +
      "a second place that has to track another project's flags and variable names as they change, and it " +
      "implies the profile needs that launcher when it does not - `box run` starts a session on its own. " +
      "This check exists to keep that boundary, so the next person who thinks a launch section would be " +
      "helpful has to delete a check to add it.",
    kind: "static",
    run({ root }) {
      const text = instructions(root);
      /*
       * pi's OWN variables are part of the subject, not a launcher's configuration. PI_CODING_AGENT_DIR
       * appears in a documented measurement of where pi reads its files, and treating it as foreign would
       * forbid the README from explaining pi's behaviour. Kept as an explicit set so the next pi variable
       * is a deliberate addition rather than a loosened rule.
       */
      const PI_OWN_VARIABLES = new Set([
        "PI_CODING_AGENT_DIR",
        /*
         * Read by this repository's own scripts (`bin/render.mjs`, `bin/install-signing.sh`) as the agent
         * tree's location, and named in their error messages, so a page that omits it sends a reader to a
         * message they cannot act on. The NAME comes from another project's convention; the dependency
         * does not, because nothing here needs that project to be installed.
         */
        "PI_CENTRAL_AGENT_ROOT",
      ]);
      /*
       * The FULL variable name, not its first prefix. Filtering on the prefix `PI` was the bug: this
       * repository's own variables are `PI_BOX_*`, and everything else under `PI_` belongs to someone
       * else - so a prefix test let `PI_CENTRAL_BOX_PROFILE` through while the check reported no launcher
       * variables. Measured on the falsification, which passed for exactly that reason.
       */
      const foreign = [...new Set(
        [...text.matchAll(/(?:^|[^A-Z0-9_])([A-Z][A-Z0-9_]*_[A-Z0-9_]+)=/gm)].map((found) => found[1]),
      )].filter((name) => !name.startsWith("PI_BOX_") && !PI_OWN_VARIABLES.has(name));
      if (foreign.length > 0) {
        throw new Error(
          "the README sets " + foreign.map((p) => p + "_*").join(", ") + ", which is another project's " +
            "configuration. A profile is run with `box run <name>`; naming a launcher's variables here makes " +
            "this repository track that launcher's releases.",
        );
      }
      // The one command a reader needs, and the property that it needs nothing else.
      if (!/box run pi-box-profile/.test(text)) {
        throw new Error("the README never shows `box run pi-box-profile`, so it does not say how to start a session");
      }
      return "no launcher variables; `box run` documented as the entry point";
    },
  },
  {
    id: "readme-install-command-fetches-a-file-that-exists",
    title: "The curl-and-pipe command in the README names a path pinned by a check, not a guess",
    why:
      "A copy-paste install command is the one line in a README that has to be exactly right, and it fails " +
      "in a way that looks like the reader's mistake: a 404 from raw.githubusercontent reads as `no such " +
      "repository`, and a script that is not executable reads as a permissions problem. This repository " +
      "renamed bin/install.sh once; the same rename would have left the README pointing at nothing.",
    kind: "static",
    run({ root }) {
      const text = readme(root);
      const command = /curl -fsSL (https:\/\/raw\.githubusercontent\.com\/[^\s|]+) \| sh/.exec(text);
      if (command === null) {
        throw new Error(
          "the README shows no `curl -fsSL <url> | sh` command. Installing without a checkout is the first " +
            "thing a reader tries, and a bootstrap path nobody documented is a bootstrap path nobody runs.",
        );
      }
      /*
       * An elided URL - `curl -fsSL .../bin/bootstrap.sh` - is the shape a README takes when its author knows
       * the host by heart. It cannot run, and it fails as a curl error rather than as a documentation error.
       */
      const elided = /curl\b[^\n]*?(?:\.\.\.|…)\/bin\/[a-z-]+\.sh/.exec(text);
      if (elided !== null) {
        throw new Error(
          "the README runs a command with an elided URL: " + elided[0].trim() + ". A reader who copies it gets " +
            "a curl error, not the hint that the documentation assumed a context.",
        );
      }

      // The URL has to name a file in THIS repository, at a path that exists here.
      // Drop the scheme, then read owner/repo/ref/path off the raw host.
      const [owner, repo, ref, ...rest] = command[1].replace(/^https:\/\//, "").split("/").slice(1);
      const path = rest.join("/");
      if (owner !== "sven1103-agent" || repo !== "pi-box-profile") {
        throw new Error("the README's install URL points at " + owner + "/" + repo + ", not this repository");
      }
      if (!/^[0-9a-zA-Z._-]+$/.test(ref)) throw new Error("the install URL's ref is not a tag or branch name: " + ref);
      if (!existsSync(join(root, path))) {
        throw new Error(
          "the README fetches " + path + ", which does not exist in this repository. The command would 404, " +
            "and a reader would read that as this project being gone rather than as a moved file.",
        );
      }
      return "curl-and-pipe names " + path + " at " + ref + ", which exists";
    },
  },
  {
    id: "readme-bootstrap-and-installer-agree",
    title: "Every flag the bootstrapper forwards is one the installer accepts",
    why:
      "The bootstrapper parses flags only to forward them, so a reader passes `--print` through it and " +
      "expects the installer's behaviour. A forwarded flag the installer does not parse exits 2 with " +
      "\"unknown argument\", which reads as the bootstrapper being broken rather than the flag being wrong - " +
      "and the two lists are in different files, so nothing but a check compares them.",
    kind: "static",
    run({ root }) {
      const boot = readFileSync(join(root, "bin", "bootstrap.sh"), "utf8");
      const inst = readFileSync(join(root, "bin", "install.sh"), "utf8");

      // Flags bootstrap.sh forwards, from its case arm.
      const forwarded = [...new Set([...boot.matchAll(/^\s+(--[a-z-]+(?:\|[a-z-]+)*)\)/gm)]
        .flatMap((found) => found[1].split("|")))].filter((flag) => flag !== "--ref" && flag !== "--help");
      // Flags install.sh parses, from its own case arm.
      const accepted = new Set([...inst.matchAll(/^\s+(--[a-z-]+(?:\|[a-z-]+)*)\)/gm)]
        .flatMap((found) => found[1].split("|")));

      const unforwardable = forwarded.filter((flag) => !accepted.has(flag));
      if (unforwardable.length > 0) {
        throw new Error(
          "bootstrap.sh forwards " + unforwardable.join(", ") + " but install.sh does not parse " +
            [...accepted].join(", ") + ". The run would exit 2 with \"unknown argument\".",
        );
      }
      if (forwarded.length === 0) {
        throw new Error("no flags were found to forward, so the check parsed nothing and proves nothing");
      }
      return forwarded.length + " forwarded flags, all accepted by install.sh";
    },
  },
  {
    id: "ci-runs-every-kind",
    title: "Every check kind the runner loads is requested by some job in the workflow",
    why:
      "A kind that no job asks for is a kind that never runs on a pushed commit, and the suite is green " +
      "because nothing failed the things nobody ran. `runner` was in that position - the checks that " +
      "prove the harness honest were themselves never invoked by CI. A skip at least prints a reason; an " +
      "unrequested kind prints nothing at all.",
    kind: "static",
    run({ root }) {
      const workflow = readFileSync(join(root, ".github", "workflows", "checks.yml"), "utf8");
      // The runner's own KINDS list, read from source so this cannot drift from what loads.
      const source = readFileSync(join(root, "checks", "run.mjs"), "utf8");
      const declared = /export const KINDS = \[([^\]]+)\]/.exec(source);
      if (declared === null) throw new Error("could not read KINDS from checks/run.mjs, so nothing was compared");
      const kinds = [...declared[1].matchAll(/"([a-z]+)"/g)].map((found) => found[1]);
      if (kinds.length === 0) throw new Error("KINDS parsed as empty, so the comparison proves nothing");

      const requested = new Set([...workflow.matchAll(/--kind ([a-z]+)/g)].map((found) => found[1]));
      const unrun = kinds.filter((kind) => !requested.has(kind));
      if (unrun.length > 0) {
        throw new Error(
          "no job runs --kind " + unrun.join(", ") + ". Those checks pass locally and never run on a pushed " +
            "commit, so a regression they would catch reaches main unreported.",
        );
      }
      return kinds.length + " kinds, every one requested by a job";
    },
  },
  {
    id: "readme-counts-the-checks-it-has",
    title: "The README's check count matches the suite, per kind and in total",
    why:
      "This number was wrong twice - it read 41 while 51 ran, then 58 while 62 ran - because a total written " +
      "into prose is a fact nobody re-reads on the commit that changes it. A count that is too high " +
      "overstates the coverage and one that is too low sends a reader looking for checks that were removed. " +
      "Neither fails anything, which is why it needs a check rather than care.",
    kind: "static",
    run({ root }) {
      const text = readme(root);
      const claimed = /(\d+) checks: ([^.]*?)\./.exec(text);
      if (claimed === null) {
        throw new Error("the README states no 'N checks: a, b, c.' total, so there is nothing to compare");
      }
      const source = readFileSync(join(root, "checks", "run.mjs"), "utf8");
      const kinds = [.../export const KINDS = \[([^\]]+)\]/.exec(source)[1].matchAll(/"([a-z]+)"/g)].map((f) => f[1]);

      const actual = {};
      let total = 0;
      for (const kind of kinds) {
        const dir = join(root, "checks", kind);
        const files = readdirSync(dir).filter((name) => name.endsWith(".mjs"));
        let count = 0;
        for (const file of files) {
          const body = readFileSync(join(dir, file), "utf8");
          // `id:` at the start of a check object, which is the one-per-check convention the runner documents.
          count += [...body.matchAll(/^\s{4}id: "/gm)].length;
        }
        actual[kind] = count;
        total += count;
      }

      const stated = Object.fromEntries(
        [...claimed[2].matchAll(/(\d+) ([a-z]+)/g)].map((found) => [found[2], Number(found[1])]),
      );
      if (Number(claimed[1]) !== total) {
        throw new Error("the README says " + claimed[1] + " checks; the suite has " + total);
      }
      const wrong = kinds.filter((kind) => stated[kind] !== actual[kind]);
      if (wrong.length > 0) {
        throw new Error(
          "the README's per-kind counts are wrong for " + wrong.map((k) => k + " (" + (stated[k] ?? 0) +
            " stated, " + actual[k] + " actual)").join(", "),
        );
      }
      return total + " checks across " + kinds.length + " kinds, as stated";
    },
  },
  {
    id: "readme-install-command-is-the-first-thing",
    title: "The install command appears in the first screen, before any prose section begins",
    why:
      "A reader arrives to install this, not to read about it. The command sat under a heading below two " +
      "screenfuls of prose, which is the shape a README takes when it was written as an explanation and " +
      "then had an install section bolted on. Documentation sites that convert lead with the one command; " +
      "this check is what keeps this file doing the same, because a later paragraph added near the top is " +
      "exactly how the command sinks again.",
    kind: "static",
    run({ root }) {
      const text = readmeAlone(root);
      const lines = text.split("\n");
      const command = lines.findIndex((line) => /^\s*curl -fsSL https:\/\//.test(line));
      if (command === -1) throw new Error("the README has no `curl -fsSL https://...` line to lead with");

      // Before the first `## ` heading: the title and a sentence or two, and then the command.
      const firstSection = lines.findIndex((line, index) => index > 0 && /^## /.test(line));
      if (firstSection !== -1 && command > firstSection) {
        throw new Error(
          "the install command is on line " + (command + 1) + ", after the first section heading on line " +
            (firstSection + 1) + ". A reader has to scroll past prose to find the one thing they came for.",
        );
      }
      // And it must be inside a fenced block, so it is copyable rather than inline prose.
      const fenced = lines.slice(Math.max(0, command - 1), command).some((line) => line.trim().startsWith("```"));
      if (!fenced) {
        throw new Error("the install command on line " + (command + 1) + " is not the first line of a code block");
      }
      // A verbatim copy has to be runnable: the command is the whole line.
      if (!/^\s*curl -fsSL https:\/\/[^\s|]+ \| sh\s*$/.test(lines[command])) {
        throw new Error("the leading command is not a complete `curl ... | sh` line: " + lines[command].trim());
      }
      return "line " + (command + 1) + ", before any section heading";
    },
  },
  {
    id: "no-document-references-a-script-that-is-not-there",
    title: "Every bin/ path named in a comment or a doc exists in the repository",
    why:
      "profile.toml told a reader to run `bin/refresh.sh` to refresh the copied settings file. There is no " +
      "such script, and there never was - so the one instruction for a task the profile makes necessary " +
      "ended at a missing file. A comment is documentation, and documentation that names a path is a promise " +
      "about the tree.",
    kind: "static",
    run({ root }) {
      const files = [
        "profile/profile.toml",
        "profile/policy.dw",
        "README.md",
        "CONTRIBUTING.md",
        "docs/TRAPS.md",
        ...readdirSync(join(root, "docs", "decisions")).map((name) => join("docs", "decisions", name)),
      ];
      const missing = [];
      for (const file of files) {
        let text;
        try {
          text = readFileSync(join(root, file), "utf8");
        } catch {
          continue;
        }
        for (const found of text.matchAll(/`?(bin\/[a-zA-Z0-9._-]+\.(?:sh|mjs))`?/g)) {
          if (!existsSync(join(root, found[1]))) missing.push(file + " names " + found[1]);
        }
      }
      if (missing.length > 0) {
        throw new Error(
          missing.join("; ") + ". A comment that names a path is read as an instruction, so a path that is " +
            "not there is a task with no way to do it.",
        );
      }
      return files.length + " files, every bin/ path they name exists";
    },
  },
];
