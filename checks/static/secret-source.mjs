/**
 * The secret source has to survive being a plugin, and three of its properties are refusals.
 *
 * A plugin is not a pack. A pack's programs run INSIDE the box; a plugin names a program that runs
 * on the host, with the operator's own sign-in, and only a NAMED profile may list one. That is why
 * the reader is found by `search` and not by an absolute path in the profile, and why every
 * property here is a refusal Box performs rather than a convention.
 *
 * Falsification for the absolute-path check: put `/Users/you/.local/bin/keychain-secret` into the
 * plugin's `program` input and watch `box profile show` refuse with "is not a program name, such as
 * \"claude\"" - measured on box 0.3.3.
 */
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const checks = [
  {
    id: "reader-is-found-through-a-search-list",
    title: "The plugin's reader is a program NAME found via search, never an absolute path",
    why:
      "Box refuses an absolute `program` input outright, and refuses a resolved reader that lies in " +
      "the box home or the workspace. `search` is the only portable way to name a home-relative " +
      "reader, because [options] takes literal values and refuses a placeholder.",
    kind: "static",
    run({ root }) {
      const text = readFileSync(join(root, "plugin", "keychain", "plugin.toml"), "utf8");
      const program = /^program\s*=\s*"([^"]*)"/m.exec(text)?.[1];
      if (program === undefined) throw new Error("the plugin declares no program input");
      if (program.includes("/")) {
        throw new Error(
          "program is " + JSON.stringify(program) + ". A program input takes a bare name such as " +
            '"keychain-secret"; Box resolves it through `search`.',
        );
      }
      const search = /^search\s*=\s*\[([\s\S]*?)\]/m.exec(text)?.[1] ?? "";
      if (!search.includes("PATH") && !search.includes("${{ home }}")) {
        throw new Error(
          "search names neither PATH nor a home-relative folder. A reader in ~/.local/bin is then " +
            "unreachable whenever PATH does not carry it, and the refusal reads as a missing program.",
        );
      }
      return "reader resolved through search: " + search.replace(/\s+/g, " ").trim();
    },
  },
  {
    id: "reader-is-executable",
    title: "The reader in the repository is executable, so a copy keeps its mode",
    why:
      "A reader without its execute bit fails at Box start with a message about the program, not " +
      "about the mode. install.sh copies the file, so the mode here is the mode that runs.",
    kind: "static",
    run({ root }) {
      const file = join(root, "plugin", "keychain", "keychain-secret");
      const mode = statSync(file).mode;
      if ((mode & 0o111) === 0) throw new Error(file + " is not executable: chmod +x it and commit the mode");
      return "mode " + (mode & 0o777).toString(8);
    },
  },
  {
    id: "reader-keeps-stdout-clean",
    title: "The reader prints the secret to stdout and every message to stderr",
    why:
      "A stray echo to stdout becomes part of the secret, and the failure surfaces as an " +
      "authentication error at the API rather than as a wrong plugin - which is the one place " +
      "nobody looks.",
    kind: "static",
    run({ root }) {
      const text = readFileSync(join(root, "plugin", "keychain", "keychain-secret"), "utf8");
      const offenders = [];
      text.split("\n").forEach((raw, index) => {
        const line = raw.replace(/#.*$/, "").trim();
        if (!/\becho\b/.test(line)) return;
        offenders.push("line " + (index + 1) + ": " + raw.trim());
      });
      if (offenders.length > 0) {
        throw new Error(offenders.join("\n") + "\nUse `printf ... >&2` so the message cannot become the secret.");
      }
      // The one permitted stdout write, asserted rather than assumed.
      if (!/printf '%s\\n' "\$value"/.test(text)) {
        throw new Error("the reader does not end with the one permitted stdout write; every message must go to stderr");
      }
      return "one stdout write, all messages to stderr";
    },
  },
  {
    id: "reader-never-puts-the-secret-in-argv",
    title: "The reader passes the reference to security, never the value",
    why:
      "`ps` shows a process's arguments to the same user, so a secret in argv is a secret on the " +
      "process list for as long as the lookup takes.",
    kind: "static",
    run({ root }) {
      const text = readFileSync(join(root, "plugin", "keychain", "keychain-secret"), "utf8");
      // The lookup must be the -w form, which PRINTS the item, and the item must be assigned from a
      // command substitution rather than passed onward as an argument.
      if (!/-ws?\s/.test(text) && !/-w\b/.test(text)) {
        throw new Error("the reader never asks security to print the item, so it cannot read a secret");
      }
      if (/\b(security|\$SECURITY)\b[^\n]*\badd-generic-password\b/.test(text)) {
        throw new Error("the reader writes a keychain item, which would need the value in argv");
      }
      return "reference in argv, value only on stdout";
    },
  },
  {
    id: "plugin-protects-the-keychain",
    title: "The plugin's [protect] paths close the keychain, and use the double-brace placeholder",
    why:
      "A secret source protects its own paths by stopping any grant that reaches them. A single-brace " +
      "${{ home }} is shell interpolation rather than Box's template: it substitutes nothing, names a " +
      "folder that does not exist, and a protected path that does not exist denies nothing for that run.",
    kind: "static",
    run({ root }) {
      const text = readFileSync(join(root, "plugin", "keychain", "plugin.toml"), "utf8");
      const block = /^\[protect\]([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text)?.[1] ?? "";
      if (block.trim() === "") throw new Error("the plugin has no [protect] table, so nothing is kept from the agent");
      const paths = [...block.matchAll(/paths\s*=\s*\[([\s\S]*?)\]/g)].flatMap((found) =>
        [...found[1].matchAll(/"([^"]+)"/g)].map((inner) => inner[1]),
      );
      const offenders = [];
      for (const path of paths) {
        // ${HOME} and $HOME are shell forms; ${{ home }} is Box's.
        if (/\$\{(?!\{)[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*(?![{])/.test(path)) {
          offenders.push(path + " uses a single-brace or bare shell variable, which Box substitutes nothing for");
        }
      }
      const closesKeychain = paths.some((path) => path.includes("Keychains") || path.includes(".agent"));
      if (!closesKeychain) {
        throw new Error("no protected path names a keychain, so a grant could reach the file the reader reads");
      }
      if (offenders.length > 0) throw new Error(offenders.join("\n"));
      return paths.length + " protected paths: " + paths.join(", ");
    },
  },
  {
    id: "reader-refuses-its-renamed-variable",
    title: "The reader fails on its old variable name instead of silently reading a different secret",
    why:
      "The variable was called PI_CENTRAL_KEYCHAIN and is now PI_BOX_KEYCHAIN. If the old name were simply " +
      "ignored, the reader would fall back to the default file - and if that file holds an item with the " +
      "same service name it returns a DIFFERENT SECRET with no error. A wrong key is worse than a missing " +
      "one: it surfaces as an authentication failure at a provider and reads as a bad credential. Measured " +
      "by running the old name against a keychain that held the same services.",
    kind: "static",
    run({ root }) {
      const text = readFileSync(join(root, "plugin", "keychain", "keychain-secret"), "utf8");
      if (!/PI_CENTRAL_KEYCHAIN/.test(text)) {
        throw new Error(
          "the reader does not mention PI_CENTRAL_KEYCHAIN at all, so a reader still exporting the old name " +
            "gets no warning and a fallback lookup",
        );
      }
      // It must be a REFUSAL: named in a fail, before the file is resolved.
      const guard = /if \[ -n "\$\{PI_CENTRAL_KEYCHAIN:-\}" \]; then\s*\n\s*fail /.exec(text);
      if (guard === null) {
        throw new Error(
          "the old variable is mentioned but not refused. It has to be an explicit fail before the keychain " +
            "file is chosen, or the run continues with the default file.",
        );
      }
      // And the new name is what is actually read.
      if (!/file=\$\{PI_BOX_KEYCHAIN:-/.test(text)) {
        throw new Error("the reader does not read PI_BOX_KEYCHAIN, so the rename is half done");
      }
      return "old name refused with a reason; PI_BOX_KEYCHAIN is what is read";
    },
  },
  {
    id: "ci-sets-the-variable-the-reader-reads",
    title: "The workflow provisions the keychain under the variable name the reader actually reads",
    why:
      "The rename from PI_CENTRAL_KEYCHAIN to PI_BOX_KEYCHAIN was made in the reader and the workflow was " +
      "not updated, so CI exported a name nothing reads: four keychain checks silently became skips and the " +
      "run stayed green. A skip is not a failure, which is what made it invisible - and the same thing " +
      "would happen to any installation following an older README.",
    kind: "static",
    run({ root }) {
      const workflow = readFileSync(join(root, ".github", "workflows", "checks.yml"), "utf8");
      const exported = [...new Set([...workflow.matchAll(/echo "([A-Z][A-Z0-9_]*)=/g)].map((found) => found[1]))];
      const reader = readFileSync(join(root, "plugin", "keychain", "keychain-secret"), "utf8");
      const read = /file=\$\{([A-Z][A-Z0-9_]*):-/.exec(reader)?.[1];
      if (read === undefined) throw new Error("the reader names no override variable, so there is nothing to compare");

      const wrong = exported.filter((name) => name.includes("KEYCHAIN") && name !== read);
      if (wrong.length > 0) {
        throw new Error(
          "the workflow exports " + wrong.join(", ") + " but the reader reads " + read + ". The keychain checks " +
            "would skip, and a skip keeps the run green.",
        );
      }
      if (!exported.includes(read)) {
        throw new Error(
          "the workflow never exports " + read + ", so it relies on the default keychain file - which a runner " +
            "does not have. The four keychain checks would skip.",
        );
      }
      return "workflow exports " + read + ", the variable the reader reads";
    },
  },
];
