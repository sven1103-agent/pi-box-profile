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
 *   - it gave `npm run server` as a command, which is Pi Central's script and not this repository's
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
import { existsSync, readFileSync } from "node:fs";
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
      if (!/PI_CENTRAL_KEYCHAIN/.test(text)) {
        throw new Error("the README never mentions PI_CENTRAL_KEYCHAIN, the only way to name another keychain file");
      }
      return referenced.length + " routed services documented, plus PI_CENTRAL_KEYCHAIN";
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
      for (const [script, file] of [["install.sh", join(root, "bin", "install.sh")], ["render.mjs", join(root, "bin", "render.mjs")]]) {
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
      "The first README gave `npm run server` to launch Pi Central. That is Pi Central's script; run here " +
      "it exits with `Missing script`. The command is correct one directory away, which is exactly the " +
      "kind of error a reader trusts and an author does not notice.",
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
        if (/Pi Central checkout/i.test(text)) foreign.add("server");
        else {
          throw new Error(
            "the README runs `npm run server`, which is a Pi Central script, without saying it belongs to a Pi " +
              "Central checkout. A reader would run it here and get `Missing script`.",
          );
        }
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
    id: "readme-credit-the-projects-it-stands-on",
    title: "The README links Strands Box, pi and Pi Central, so a visitor can place it",
    why:
      "This repository is a profile FOR two projects and a launch target for a third. A README that names " +
      "them without linking them reads as though the profile were self-contained, and the one question a " +
      "visitor has - is this a real Box profile, and what runs it - goes unanswered. It is a link, not a " +
      "dependency: nothing here executes because of it.",
    kind: "static",
    run({ root }) {
      const text = readme(root);
      const required = [
        ["Strands Box", /\[Strands Box\]\(https:\/\/github\.com\/strands-agents\/box\)/],
        ["the pi coding agent", /\[pi coding agent\]\(https:\/\/pi\.dev\)/],
        ["Pi Central", /\[Pi Central\]\(https:\/\/github\.com\/sven1103-agent\/pi-central\)/],
      ];
      const missing = required.filter(([, pattern]) => !pattern.test(text)).map(([name]) => name);
      if (missing.length > 0) {
        throw new Error(
          "the README does not link " + missing.join(", ") + ". It is a profile for those projects, and a " +
            "visitor cannot tell what it is a profile OF without the link.",
        );
      }
      /*
       * Pi Central must be described as what it is HERE - the thing that launches sessions under this
       * profile - not merely mentioned in passing. A bare link in the intro satisfies the pattern above
       * and still leaves a reader in the launch section unsure whether the two are related. Measured: with
       * only the intro link, the check passed.
       */
      /*
       * `(?! [\s\S])` rather than `$` for the end-of-document alternative: with the `m` flag, `$` matches
       * the end of the heading's OWN line, so the capture came back empty and the check reported the
       * section missing. The lookahead has to mean "a following heading, or truly nowhere left to go".
       */
      const centralSection = /## Point Pi Central at it([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text)?.[1] ?? "";
      if (centralSection.length === 0) {
        throw new Error("the README has no 'Point Pi Central at it' section, so the launch path is undocumented");
      }
      if (!/PI_CENTRAL_BOX_PROFILE/.test(centralSection)) {
        throw new Error("the Pi Central section does not name PI_CENTRAL_BOX_PROFILE, the variable that selects this profile");
      }
      if (!/\[Pi Central\]\(https:\/\/github\.com\/sven1103-agent\/pi-central\)/.test(centralSection)) {
        throw new Error(
          "the 'Point Pi Central at it' section names Pi Central without linking it, so a reader who reached " +
            "that section by the anchor has no way to get to the project",
        );
      }
      // The internal anchor the intro promises must exist, or a reader who follows it lands at the top.
      if (/\[skip to the install\]\(#install-the-profile\)/.test(text) && !/^## Install the profile$/m.test(text)) {
        throw new Error("the intro links to #install-the-profile and no such heading exists");
      }
      return required.length + " projects linked, and the launch path names PI_CENTRAL_BOX_PROFILE";
    },
  },
];
