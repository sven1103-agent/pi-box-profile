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
 * The version rule is enforced elsewhere (`bin/check-version.mjs`); this check deliberately does not
 * restate it.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { KINDS } from "../run.mjs";

const readme = (root) => readFileSync(join(root, "README.md"), "utf8");

/** Every `[label](path)` link that is not a URL. */
function localLinks(text) {
  return [...text.matchAll(/\]\(([^)\s]+)\)/g)]
    .map((found) => found[1])
    .filter((target) => !/^[a-z]+:/i.test(target) && !target.startsWith("#"));
}

export const checks = [
  {
    id: "readme-documents-every-check-kind",
    title: "The README's check-kind table names every kind the runner loads, and no kind it does not",
    why:
      "A kind added without its row is a check nobody knows runs; a row for a kind that no longer exists " +
      "sends a reader to `--kind` a name the runner refuses. The first README drifted this way within one " +
      "commit of adding `runner`.",
    kind: "static",
    run({ root }) {
      const text = readme(root);
      const missing = KINDS.filter((kind) => !new RegExp("`" + kind + "`").test(text));
      if (missing.length > 0) {
        throw new Error(
          "the README never names the check kind(s) " + missing.join(", ") + ". The runner loads " +
            KINDS.length + " kinds, so the README's table is incomplete.",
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
          "the README never names checks/prepare.mjs, and 15 of the checks skip without it. Either " +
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
      const add = /security add-generic-password([^\n]*)/.exec(text);
      if (add === null) {
        throw new Error("the README never shows how to create a keychain item, so a reader cannot start");
      }
      if (!/-w\b/.test(add[1])) throw new Error("the add-generic-password line does not pass the secret with -w");
      if (!/-s\b/.test(add[1])) throw new Error("the add-generic-password line names no service, so the route cannot find it");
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
      const text = readme(root);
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
    title: "Every relative link in the README points at a path that exists",
    why:
      "A README whose links 404 reads as abandoned, and the reader loses the one place the reasoning " +
      "lives. Splitting explanation out of the README makes this worse, not better: the links become the " +
      "only route to the measured facts.",
    kind: "static",
    run({ root }) {
      const broken = localLinks(readme(root)).filter((target) => !existsSync(join(root, target)));
      if (broken.length > 0) throw new Error("the README links to " + broken.join(", ") + ", which do not exist");
      return localLinks(readme(root)).length + " local links, all present";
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
      const text = readme(root);
      /*
       * Any environment variable carrying another project's name-prefix rather than this one's is the
       * tell: `FOO_BAR_BAZ=... npm run ...` is a command for a checkout that is not this one. PI_BOX_ is
       * this repository's own prefix and is fine.
       */
      /*
       * pi's OWN variables are part of the subject, not a launcher's configuration. PI_CODING_AGENT_DIR
       * appears in a documented measurement of where pi reads its files, and treating it as foreign would
       * forbid the README from explaining pi's behaviour. Kept as an explicit set so the next pi variable
       * is a deliberate addition rather than a loosened rule.
       */
      const PI_OWN_VARIABLES = new Set(["PI_CODING_AGENT_DIR"]);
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
      const text = readme(root);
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
