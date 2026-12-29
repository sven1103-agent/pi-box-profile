/**
 * The template's top-level keys must precede its first table.
 *
 * TOML is order-sensitive for bare keys in a way that fails quietly: a bare key written after a
 * `[table]` header becomes an entry OF that table. `plugins = ["keychain"]` after `[profile]`
 * becomes `[profile] plugins`, and Box then reports it as an unknown key in whichever table it
 * reads next - a message naming neither `plugins` nor the line that sank it.
 *
 * Measured on box 0.3.3. The cost was a run that loaded, resolved, and then could not find the
 * secret source its routes named.
 *
 * Falsification: move `plugins` below `[profile]` and watch this fail.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Keys TOML treats as bare. Everything else in a profile is inside a table. */
const TOP_LEVEL_KEYS = ["plugins", "packs", "policies", "agent-args", "file-attributes"];

export const checks = [
  {
    id: "top-level-keys-precede-tables",
    title: "Every bare key sits above the first [table], so none sinks into it",
    why:
      "A bare key after a table header becomes an entry of that table. Box refuses the profile " +
      "with a message naming a key in the wrong table, never the line that put it there.",
    kind: "static",
    run({ root }) {
      const lines = readFileSync(join(root, "profile", "profile.toml"), "utf8").split("\n");
      const firstTable = lines.findIndex((line) => /^\s*\[/.test(line));
      if (firstTable === -1) throw new Error("the template has no [table] at all, which cannot be right");
      const offenders = [];
      lines.forEach((line, index) => {
        if (index > firstTable) {
          for (const key of TOP_LEVEL_KEYS) {
            if (new RegExp("^\\s*" + key + "\\s*=").test(line)) {
              offenders.push("line " + (index + 1) + ": " + key + " sits after the first [table] on line " + (firstTable + 1));
            }
          }
        }
      });
      if (offenders.length > 0) {
        throw new Error(offenders.join("\n") + "\nMove each key above the first table header.");
      }
      return TOP_LEVEL_KEYS.length + " top-level keys checked";
    },
  },
  {
    id: "no-absolute-host-paths",
    title: "The template names no /Users/... path, so it renders the same on every machine",
    why:
      "A profile carrying one machine's home prefix ships that machine's layout to everyone who " +
      "copies it, and rots silently when the prefix changes. Box's ${{ home }} placeholder exists " +
      "so the file does not have to.",
    kind: "static",
    run({ root }) {
      const text = readFileSync(join(root, "profile", "profile.toml"), "utf8");
      /*
       * Two exceptions are about paths that exist on every machine: /dev/null is a device, and
       * /Library/Keychains is the System keychain, which is not under a home.
       *
       * The third is narrower and needed more care. A Homebrew node at 26.14 reads
       * /opt/homebrew/etc/openssl@<major>/openssl.cnf at OpenSSL init, and pi has exited 1 on it
       * before it ever serves a request. There is no placeholder for "where node's build put its
       * openssl config": it is a property of the keg, not of a home. So the path is literal and the
       * exemption is limited to an `optional = true` entry under read_file - a FORM, not a string
       * match, because the grant that made this necessary is safe for exactly one reason: Box drops
       * it on a machine where the file is absent, and it grants one read of a configuration file
       * rather than a folder.
       */
      const isOptionalReadFileEntry = (line) =>
        /read_file\s*=/.test(line) === false &&
        /\{\s*path\s*=\s*"\/opt\/homebrew\/etc\/openssl@\d+\/openssl\.cnf"\s*,\s*optional\s*=\s*true\s*,\s*when\s*=\s*"macos"\s*\}/.test(line);
      const inReadFileList = (lines, index) => {
        for (let up = index; up >= 0; up -= 1) {
          if (/^read_file\s*=\s*\[/.test(lines[up])) return true;
          if (/^\w/.test(lines[up]) || /^\[/.test(lines[up])) return false;
        }
        return false;
      };
      const allowed = new Set(["/dev/null", "/Library/Keychains"]);
      const offenders = [];
      const lines = text.split("\n");
      for (const [index, raw] of lines.entries()) {
        const line = raw.replace(/#.*$/, "");
        if (isOptionalReadFileEntry(line) && inReadFileList(lines, index)) continue;
        for (const match of line.matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
          const value = match[1];
          if (!/^\/(Users|home|opt|usr\/local|private)\b/.test(value)) continue;
          if (allowed.has(value)) continue;
          offenders.push(value);
        }
      }
      if (offenders.length > 0) {
        throw new Error(
          "the template names " + offenders.join(", ") + ". Use ${{ home }}/... for anything under a home " +
            "directory, and put a package-manager path in an installation overlay rather than here.",
        );
      }
      return "no package-manager or home prefix in the template";
    },
  },
  {
    id: "policy-permits-every-browser-playwright-can-launch",
    title: "policy.dw permits shell:spawn for each engine --browser can select, which no table can grant",
    why:
      "Box generates a `shell:spawn` permit for each server's OWN program and for each `[tool]`, and " +
      "nothing for a program those then start. Measured on box 0.4.1 from a Pi Central session: " +
      "Playwright MCP started, answered, and the browser was refused as " +
      "`shell:spawn <binary> <default-deny>`. No `[mcp.<name>]` table can grant it - `filesystem` bounds " +
      "the server's own file operations and a spawn is not one. Playwright selects among four binaries " +
      "(`chrome`, `chromium`, `chromium-headless-shell`, `firefox`, `webkit`), so a profile that permits " +
      "only Chrome works for one of five and fails the rest as if Playwright were broken.",
    kind: "static",
    run({ root }) {
      const text = readFileSync(join(root, "profile", "policy.dw"), "utf8");
      /*
       * Each required permit, and what its absence costs. The DEFAULTS are the trap: `--headless` alone
       * selects `chromium-headless-shell`, NOT Chrome, so the Chrome rule - the one added first - admits
       * nothing in the configuration a reader is most likely to have.
       */
      const required = [
        {
          id: "browser_spawn_chrome",
          match: /==\s*"\/Applications\/Google Chrome\.app\/Contents\/MacOS\/Google Chrome"/,
          why: "--browser chrome runs the operator's installed Chrome",
        },
        {
          id: "browser_spawn_chromium_headless_shell",
          match: /like\s*"~\/Library\/Caches\/ms-playwright\/chromium_headless_shell-\*\/[^"]*chrome-headless-shell"/,
          why: "the DEFAULT --headless run uses chrome-headless-shell, not Chrome",
        },
        {
          id: "browser_spawn_chromium",
          match: /like\s*"~\/Library\/Caches\/ms-playwright\/chromium-\*\/[^"]*Google Chrome for Testing"/,
          why: "a headed run without --browser chrome uses Playwright's own Chromium",
        },
        {
          id: "browser_spawn_firefox",
          match: /like\s*"~\/Library\/Caches\/ms-playwright\/firefox-\*\/[^"]*Nightly\.app\/Contents\/MacOS\/firefox"/,
          why: "--browser firefox runs Playwright's Nightly build; there is no system-Firefox channel",
        },
        {
          id: "browser_spawn_firefox_gpu_helper",
          match: /like\s*"~\/Library\/Caches\/ms-playwright\/firefox-\*\/[^"]*Nightly GPU Helper"/,
          why: "Firefox forks its GPU helper as a separate binary, so it is a separate spawn",
        },
        {
          id: "browser_spawn_webkit_launcher",
          match: /like\s*"~\/Library\/Caches\/ms-playwright\/webkit-\*\/pw_run\.sh"/,
          why: "--browser webkit starts pw_run.sh, which selects and execs Playwright.app",
        },
        {
          id: "browser_spawn_webkit",
          match: /like\s*"~\/Library\/Caches\/ms-playwright\/webkit-\*\/[^"]*Playwright\.app\/Contents\/MacOS\/Playwright"/,
          why: "the binary pw_run.sh execs is judged as its own spawn",
        },
      ];

      const missing = [];
      for (const want of required) {
        const rule = new RegExp('@id\\("' + want.id + '\\"\\)[\\s\\S]*?;').exec(text);
        if (rule === null) {
          missing.push("no @id(\"" + want.id + "\") rule, but " + want.why);
          continue;
        }
        if (!/action == Box::Action::"shell:spawn"/.test(rule[0])) {
          missing.push("@id(\"" + want.id + "\") is not a shell:spawn permit");
          continue;
        }
        if (!want.match.test(rule[0])) {
          missing.push("@id(\"" + want.id + "\") does not name the program it exists for (" + want.why + ")");
          continue;
        }
        /*
         * Every program rule must be anchored under the Playwright cache or the Chrome bundle. A pattern
         * that also matched, say, `~/Downloads/firefox` would admit a browser nothing here reviewed.
         */
        for (const [, pattern] of rule[0].matchAll(/like\s*"([^"]+)"/g)) {
          if (!pattern.startsWith("~/Library/Caches/ms-playwright/")) {
            missing.push("@id(\"" + want.id + "\") matches outside the Playwright cache: " + pattern);
          }
        }
      }
      if (missing.length > 0) {
        throw new Error(
          missing.join("\n") +
            "\nBox generates no spawn permit for a program an MCP server launches, so each engine needs its " +
            "own rule here or it is refused as <default-deny>.",
        );
      }
      return required.length + " engine spawn permits present, each inside the Playwright cache or Chrome's bundle";
    },
  },
  {
    id: "policy-carries-no-path-denies",
    title: "policy.dw denies no path, because only [filesystem] binds the agent's own tools",
    why:
      "Box confines in two places, and a rule in the Dogwood policy binds only the box's shell and " +
      "its interpreter. A path deny written there confines a shell nobody uses while the agent's " +
      "Read tool stays open - the profile looks migrated and is not.",
    kind: "static",
    run({ root }) {
      const text = readFileSync(join(root, "profile", "policy.dw"), "utf8");
      const offenders = [];
      let lineNumber = 0;
      for (const raw of text.split("\n")) {
        lineNumber += 1;
        const line = raw.replace(/\/\/.*$/, "");
        if (/\bforbid\b/.test(line)) {
          offenders.push("line " + lineNumber + " is a forbid: " + raw.trim());
        }
        // A path-shaped condition is the tell. The exceptions are the two device files a shell needs
        // in order to function at all, and each is one absolute path with no wildcard:
        //   /dev/null   - every program that redirects to it
        //   /dev/urandom - mktemp's suffix, without which every name it generates is the same
        // Anything else here is a path rule in the wrong file, and it confines a shell nobody uses.
        const allowed = ["/dev/null", "/dev/urandom"];
        const path = /context\.input\.path\s*==\s*"([^"]+)"/.exec(line);
        if (path !== null && !allowed.includes(path[1])) {
          offenders.push("line " + lineNumber + " conditions on the path " + path[1]);
        }
      }
      if (offenders.length > 0) {
        throw new Error(
          offenders.join("\n") +
            "\nMove the deny into [filesystem] in profile.toml, which is enforced through the mount view " +
            "and therefore binds the agent's own file tools.",
        );
      }
      return "policy.dw carries permits for the shell, /dev/null and /dev/urandom only";
    },
  },
  {
    id: "policy-permits-both-loopback-decisions",
    title: "policy.dw permits http:request on the same loopback band as net:connect",
    why:
      "The gateway asks net:connect for a connection and then http:request for the request inside it, and a " +
      "permit on one does not cover the other. Measured on box 0.4.1, an agent reaching a loopback service " +
      "with only the connect rule present got `http:request gate: policy denied this operation on " +
      "'127.0.0.1:3125/mcp' [default-deny]`, which reaches the agent as `403 blocked by egress control` and " +
      "reads like a rejected credential. The two rules must also name the same hosts and the same band, or a " +
      "connection is admitted to a destination its request is then refused at.",
    kind: "static",
    run({ root }) {
      const text = readFileSync(join(root, "profile", "policy.dw"), "utf8");
      const bands = {};
      for (const block of text.split(/\n(?=@id\()/)) {
        const code = block.split("\n").filter((line) => !/^\s*\/\//.test(line)).join("\n");
        if (!/localhost|127\.0\.0\.1/.test(code)) continue;
        const action = /Box::Action::"([a-z:]+)"/.exec(code)?.[1];
        if (action === undefined) continue;
        const bounds = [...code.matchAll(/context\.input\.port\s*([<>]=?)\s*(\d+)/g)].map((found) => found[1] + found[2]);
        bands[action] = bounds.sort().join(" ");
      }
      const missing = ["net:connect", "http:request"].filter((action) => bands[action] === undefined);
      if (missing.length > 0) {
        throw new Error(
          "policy.dw grants no loopback " +
            missing.join(" and no ") +
            ". A loopback client needs both: the gateway decides the connection as net:connect and the " +
            "request inside it as http:request, and the agent sees the second refusal as a 403.",
        );
      }
      if (bands["net:connect"] !== bands["http:request"]) {
        throw new Error(
          "the loopback band differs between net:connect (" +
            bands["net:connect"] +
            ") and http:request (" +
            bands["http:request"] +
            "). A connection admitted by one and refused by the other reaches the agent as a 403 on a " +
            "destination the policy appears to allow.",
        );
      }
      const hosts = ["localhost", "127.0.0.1", "::1"].filter((name) => !text.includes('"' + name + '"'));
      if (hosts.length > 0) {
        throw new Error(
          "no loopback rule names " +
            hosts.join(", ") +
            ". Playwright's client connects to `localhost` and a config may name any spelling, so a rule " +
            "listing one of the three reads correct and never matches another.",
        );
      }
      return "loopback permissions agree on both decisions over " + bands["net:connect"];
    },
  },
  {
    id: "policy-grants-no-network",
    title: "policy.dw hands out no network permit; every destination comes from a route",
    why:
      "A hand-written net:connect permit is a second way to reach a host that no route governs, so it " +
      "would not appear in the list of routes anyone reviews. Box generates the permits for each " +
      "route itself. The ONE exception is a loopback address on a narrow port range, and it is the " +
      "CLIENT side: an agent reaching a service the profile declares no route for. A loopback client needs BOTH " +
      "net:connect and http:request - the gateway asks one and then the other - so the exception covers " +
      "each on the same band. A loopback DESTINATION renders as a route and is refused at the connect, " +
      "so no provider in this profile reaches one - docs/TRAPS.md has the measurements. Any permit that " +
      "omits an id, or reaches a non-loopback host, is refused.",
    kind: "static",
    run({ root }) {
      const text = readFileSync(join(root, "profile", "policy.dw"), "utf8");
      const offenders = [];
      const loopback = [];
      // A rule is examined as a BLOCK, because the condition sits on the lines after the permit.
      for (const block of text.split(/\n(?=@id\()/)) {
        const code = block.split("\n").filter((line) => !/^\s*\/\//.test(line)).join("\n");
        if (!/\bpermit\b/.test(code)) continue;
        if (!/"net:connect"|"http:request"|"net:listen"/.test(code)) continue;

        const id = /@id\("([^"]+)"\)/.exec(code)?.[1];
        const coversOnlyLoopback =
          ["localhost", "127.0.0.1", "::1"].every((name) => code.includes('"' + name + '"')) &&
          /context\.input\.port\s*[<>]=?\s*\d+/.test(code) &&
          /context\.input\.port\s*[<>]=?\s*\d+/.test(code.slice(code.indexOf("port") + 1)) &&
          !/like\s*"\*"|like\s*"[^"]*\*[^"]*"/.test(code);

        if (id !== undefined && coversOnlyLoopback) {
          loopback.push(id);
          continue;
        }
        offenders.push((id === undefined ? "an @id-less rule" : id) + ": " + code.split("\n")[0].trim());
      }
      if (offenders.length > 0) {
        throw new Error(
          offenders.join("\n") + "\nAdd an [egress.<name>] route to profile.toml instead, so the destination " +
            "appears beside its credential and in the route list a reviewer reads. The only permitted " +
            "exception is an @id'd rule whose condition names all of localhost, 127.0.0.1 and ::1 and bounds " +
            "the port with two comparisons.",
        );
      }
      if (loopback.length > 0) return "no remote permit; loopback only, in " + loopback.join(", ");
      return "no net:connect or http:request permit";
    },
  },
  {
    id: "deny-write-names-nothing-the-deny-list-calls-a-file",
    title: "No deny_write entry is one of the FILE paths the deny list names",
    why:
      "deny and deny_write take different kinds of path: deny accepts a file, deny_write accepts only a " +
      "folder. A file pasted into both is refused by Box at resolve time ('is not a folder'), and the " +
      "temptation is real because the two lists look interchangeable. A FOLDER legitimately appears in " +
      "both, which is why this check looks at the file-shaped entries only.",
    kind: "static",
    run({ root }) {
      const text = readFileSync(join(root, "profile", "profile.toml"), "utf8");
      const section = (key) => {
        const match = new RegExp("^" + key + "\\s*=\\s*\\[([\\s\\S]*?)\\]", "m").exec(text);
        return match === null ? [] : [...match[1].matchAll(/"([^"]+)"/g)].map((found) => found[1]);
      };
      const deny = section("deny");
      const denyWrite = section("deny_write");
      if (denyWrite.length === 0) return "deny_write is empty, so no write deny is claimed at all";

      /*
       * Which deny entries are FILES is not typed anywhere, so it is read from the profile's own
       * spelling: every entry named in the deny list with a dot in its last segment, and not one of
       * the folder exceptions. The exceptions are listed rather than pattern-matched, because a guess
       * here would either miss a real file or refuse a legitimate folder.
       */
      const FOLDER_EXCEPTIONS = new Set(["${{ home }}/.ssh", "${{ home }}/.agent", "${{ home }}/.pi/agent"]);
      const files = new Set(
        deny.filter((entry) => {
          if (FOLDER_EXCEPTIONS.has(entry)) return false;
          const last = entry.slice(entry.lastIndexOf("/") + 1);
          return last.includes(".");
        }),
      );
      const offenders = denyWrite.filter((entry) => files.has(entry));
      if (offenders.length > 0) {
        throw new Error(
          offenders.join(", ") + " is a FILE in the deny list and a deny_write entry. Box refuses a " +
            "deny_write that names a file. Name the folder that holds it, or drop it from deny_write.",
        );
      }
      return denyWrite.length + " write-denied folders, none of them a deny-listed file";
    },
  },
  {
    id: "mcp-import-is-on",
    title: "The profile turns on the host MCP import, without which Box declares no server at all",
    why:
      "@box/pi declares the host's MCP servers only when `pi.import-mcp` is true, and the input DEFAULTS " +
      "TO FALSE. A profile that says nothing therefore starts pi in the box with no MCP servers at all, " +
      "while the host has several - and nothing fails: `box profile show` prints `(default)` and lists no " +
      "server, which reads the same as a machine that has none. Measured both ways on one profile.",
    kind: "static",
    run({ root }) {
      const text = readFileSync(join(root, "profile", "profile.toml"), "utf8");
      /*
       * The body runs to the next table header, or to the end of the file. The end alternative is a real
       * alternative, not `(?!\s*$)`: that lookahead is true at almost every position, so it ended the match
       * immediately, the body came back empty, and the check reported the setting as absent while it sat
       * on the next line. Measured on this profile.
       */
      const options = /^\[options\][ \t]*\r?\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(text);
      if (options === null) {
        throw new Error(
          "the profile has no [options] table, so `pi.import-mcp` keeps its default of false and every MCP " +
            "server in ~/.pi/agent/mcp.json is silently left out of the box.",
        );
      }
      if (!/^\s*pi\.import-mcp\s*=\s*true\s*$/m.test(options[1])) {
        const line = /^\s*pi\.import-mcp\s*=\s*(.+)$/m.exec(options[1]);
        throw new Error(
          "[options] does not set `pi.import-mcp = true`" + (line === null ? "" : "; it says " + line[1].trim()) +
            ". The default is false, so the box starts with no MCP servers and reports nothing wrong.",
        );
      }
      /*
       * [options] entries are LITERAL values. A placeholder here fails at resolve time with "a value is
       * literal", which is the trap the keychain reader note in profile.toml records for the same table.
       */
      if (/\$\{\{/.test(options[1])) {
        throw new Error("[options] holds a ${{ ... }} placeholder, which Box refuses as not literal");
      }
      return "pi.import-mcp = true, literal";
    },
  },
];

/**
 * The in-box self-test is what closes the gap the rest of this suite cannot: every other check reads a
 * resolved profile or drives the reader on the host, so none of them can tell whether `git` executes,
 * whether `gh` is admitted, or whether the credential GitHub receives is the one the reader returned.
 *
 * These two checks keep the self-test honest in the only way a static check can: it must be wired into
 * the profile as the agent command (or it never runs), and it must not print a secret (it runs in the
 * box, but its output goes to a terminal and into whatever the operator pastes into an issue).
 */
const selftestChecks = [
  {
    id: "git-identity-comes-from-the-agent-tree-not-the-human",
    title: "A boxed commit is authored by the agent identity from ~/.agent/gitconfig, never by the operator's ~/.gitconfig",
    why:
      "Measured in a box: `PASS git identity: Sven Fillinger <sven.fillinger@qbic.uni-tuebingen.de>` - the " +
      "HUMAN's name and work address, where the agent tree says sven1103-agent. The renderer had read " +
      "`git config --global`, which in a terminal without GIT_CONFIG_GLOBAL is ~/.gitconfig. Nothing " +
      "reported it: the commit succeeds and the author is wrong, which is exactly what an agent identity " +
      "(ADR-0010) exists to prevent.",
    kind: "static",
    run({ root }) {
      const render = readFileSync(join(root, "bin", "render.mjs"), "utf8");
      /*
       * `--global` is the defect itself, not a style choice: it reads whichever GIT_CONFIG_GLOBAL the
       * shell that ran the renderer happens to export, so the same checkout produced two identities
       * depending on who ran it. `--file` with a named path is the only form that answers about a
       * specific tree.
       */
      if (/git"\s*,\s*\[\s*"config"\s*,\s*"--global"/.test(render) || /"config",\s*"--global"/.test(render)) {
        throw new Error(
          "bin/render.mjs reads `git config --global`, which follows GIT_CONFIG_GLOBAL from the " +
            "environment - the human's ~/.gitconfig in a plain terminal. It must read the agent tree's " +
            "gitconfig by path.",
        );
      }
      if (!/"--file"/.test(render)) {
        throw new Error("bin/render.mjs does not read a gitconfig by --file, so it cannot answer about the agent tree");
      }
      // The failure must be loud, because a fallback is a valid commit by the wrong author.
      if (!/names no user\.name or user\.email/.test(render)) {
        throw new Error(
          "bin/render.mjs does not refuse an empty agent identity. A default there is a valid commit by " +
            "the wrong author, which is the defect this check exists for.",
        );
      }
      return "the agent gitconfig is read by path, and an empty identity is refused";
    },
  },
  {
    id: "selftest-asks-git-for-the-identity-not-the-shell",
    title: "The self-test reports git's identity and errors without agent-side utilities",
    why:
      "A real run printed `PASS gh:` without the version and `git printed nothing` after git exited 128. " +
      "Even a captured message is lost when an external formatter cannot execute in the agent. " +
      "Falsification: restore `head`/`tr` in the formatters or accept any angle-bracket identity before " +
      "checking for the pack's fallback; the mock run fails without Box or a model.",
    kind: "static",
    run({ root }) {
      const tmp = mkdtempSync(join(tmpdir(), "pi-box-selftest-check-"));
      const shell = join(tmp, "box-shell");
      try {
        writeFileSync(shell, `#!/bin/bash
case $2 in
    'git --version 2>&1') printf 'git version test\\n' ;;
    'git var GIT_AUTHOR_IDENT 2>&1')
        case $FIXTURE in
            good) printf 'Test Operator <operator@example.invalid> 1 +0000\\n' ;;
            fallback) printf 'Box Workload <workload@example.invalid> 1 +0000\\n' ;;
            failed) printf 'Author identity unknown\\nfatal: fixture failure\\n' >&2; exit 128 ;;
        esac ;;
    'git config --get-regexp '*' 2>&1') exit 1 ;;
    'git -c user.name=Selftest '*' 2>&1') printf 'Selftest <selftest@example.invalid> 1 +0000\\n' ;;
    'printf "%s|" "$(git config --get user.name)" "$(git config --get user.email)" 2>&1') printf 'sven1103-agent|sven1103-agent@users.noreply.github.com|\\n' ;;
    'd=$(mktemp -d ./.pi-box-signing.XXXXXX)'*) printf 'G\\n' ;;
    'gh --version 2>&1') printf 'gh version test\\nsecond line\\n' ;;
    'gh api user --jq .login 2>&1') printf 'fixture-user\\n' ;;
    *) printf 'unexpected box shell command: %s\\n' "$2" >&2; exit 125 ;;
esac
`, { mode: 0o700 });
        for (const [fixture, status, expected] of [
          ["good", 0, "PASS  git identity: Test Operator <operator@example.invalid>"],
          ["fallback", 1, "FAIL  git identity: git returned the pack's placeholder"],
          ["failed", 1, "exit 128: Author identity unknown; fatal: fixture failure"],
        ]) {
          const result = spawnSync("/bin/bash", [join(root, "checks", "selftest", "inside-box.sh")], {
            encoding: "utf8",
            env: {
              PATH: tmp, BOX_SHELL_PATH: shell, GH_TOKEN: "strands_box_fixture", FIXTURE: fixture,
              GIT_AUTHOR_NAME: "not the tool's identity",
            },
            timeout: 10_000,
          });
          if (result.error) throw result.error;
          const output = result.stdout ?? "";
          if (result.status !== status || !output.includes(expected) || !/^PASS  gh: gh version test$/m.test(output)) {
            throw new Error(`${fixture}: expected exit ${status} and ${expected}; got ${result.status}\n${output}${result.stderr}`);
          }
          if (fixture === "failed" && (!output.includes("user config (exit 1: no output)") ||
            !output.includes("explicit identity control (exit 0: Selftest <selftest@example.invalid>"))) {
            throw new Error("the identity failure needs both controls on its FAIL line:\n" + output);
          }
        }
        return "normal identity passes, fallback fails, and git's error and controls survive without head or tr";
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    },
  },
  {
    id: "selftest-reaches-tools-through-the-box-shell",
    title: "The self-test runs git and gh through BOX_SHELL_PATH, not directly",
    why:
      "Measured on a real run: the self-test reported `git: not on PATH` and `gh: not on PATH` on a box " +
      "whose disclosure listed a correct [tool.git] and [tool.gh] with valid spawn permits. Both readings " +
      "were true and the conclusion was wrong - git does not run in the AGENT's sandbox and is not on the " +
      "agent's PATH; Box resolves a bare name and runs it in that tool's own sandbox, and what resolves it " +
      "is Box's Shell. Calling git directly therefore tests a path no session takes, and a self-test that " +
      "does it reports four failures that are not real.",
    kind: "static",
    run({ root }) {
      const script = readFileSync(join(root, "checks", "selftest", "inside-box.sh"), "utf8");
      if (!/BOX_SHELL_PATH/.test(script)) {
        throw new Error(
          "the self-test never reads BOX_SHELL_PATH, so it runs tools in the agent's sandbox rather than " +
            "each tool's own. Measured: that reports `git: not on PATH` on a working box.",
        );
      }
      // Every tool invocation has to go through the helper that uses it.
      const direct = [...script.matchAll(/^\s*(git|gh) --version/gm)].map((found) => found[1]);
      if (direct.length > 0) {
        throw new Error(
          "the self-test calls " + direct.join(" and ") + " directly. A tool is reachable only through the " +
            "box's Shell, which is what a session's bash tool uses.",
        );
      }
      if (!/via_shell/.test(script)) throw new Error("the self-test has no via_shell helper to route tools through");
      return "tools are reached through BOX_SHELL_PATH";
    },
  },

  {
    id: "selftest-profile-can-actually-execute-its-command",
    title: "The throwaway profile grants exec on /bin/bash, and names a real binary rather than /bin/sh",
    why:
      "A command the agent's sandbox cannot exec starts and dies, and resolving cleanly proves nothing: " +
      "measured from a real self-test run, `command = [\"/bin/sh\", ...]` produced `Error opening " +
      "/private/var/select/sh: Operation not permitted` because /bin/sh is a two-level shim that execs " +
      "/bin/bash through that path. Naming /bin/bash then failed with `Failed to exec /bin/bash as variant " +
      "for /bin/sh`, because the pack grants exec on node alone, so the agent's sandbox reaches no shell at " +
      "all. Both halves are the difference between a self-test that reports and one that dies.",
    kind: "static",
    run({ root }) {
      /*
       * The script has to be READABLE, not merely executable: /bin/bash started and then could not open
       * it - measured, "/bin/bash: .../selftest-inside-box.sh: Operation not permitted". Asserted by
       * running the transformation rather than by matching text, because the file's own docstring
       * mentions `read_file` and an earlier version of this check passed on a broken merge.
       */
      const runner = "/tmp/selftest-check/inside-box.sh";
      const sample = [
        "[profile]",
        'name = "sample"',
        "agent-args = [\"--model\", \"x\"]",
        "",
        "[agent.filesystem]",
        "read_file = [",
        '  "/opt/homebrew/etc/openssl@4/openssl.cnf",',
        "]",
        "",
      ].join("\n");
      let out;
      try {
        out = execFileSync("python3", [join(root, "bin", "render-to-selftest.py"), runner], {
          input: sample,
          encoding: "utf8",
          timeout: 20_000,
        });
      } catch (error) {
        throw new Error("bin/render-to-selftest.py failed on a minimal profile: " + (error.stderr ?? error.message));
      }
      const filesystem = /^\[agent\.filesystem\]\n([\s\S]*?)(?=\n\[|\n$)/m.exec(out)?.[1] ?? "";
      if (!filesystem.includes("exec") || !/exec = \[".*\/bin\/bash"/.test(filesystem)) {
        throw new Error("the transformed profile grants no exec on /bin/bash, so the agent cannot start it");
      }
      /*
       * Scoped to the read_file LIST, not to the document: the runner path also appears in the generated
       * `[agent] command` line, so a whole-document search passed on a transformation that granted
       * nothing. Measured - that is exactly how the first version of this check stayed green while
       * /bin/bash could not open the script.
       */
      const readFileList = /^read_file = \[([\s\S]*?)\]/m.exec(filesystem)?.[1] ?? "";
      if (!readFileList.includes(runner)) {
        throw new Error(
          "the transformed profile does not name " + runner + " in [agent.filesystem] read_file, so /bin/bash " +
            "starts and cannot open the script: measured, 'Operation not permitted'.",
        );
      }
      // Counted as TABLE HEADERS, not as substrings: the generated comment names the table too, and an
      // earlier version of this line counted that mention and failed a correct transformation.
      const headers = out.split("\n").filter((line) => line.trim() === "[agent.filesystem]").length;
      if (headers !== 1) {
        throw new Error(
          "the transformation declares [agent.filesystem] twice. A second table of the same name is a TOML " +
            "parse error, not an addition.",
        );
      }
      if (/^agent-args/m.test(out)) {
        throw new Error("agent-args survived the transformation, and the self-test names no model");
      }
      // Merged, not appended: a second [agent.filesystem] header is a TOML parse error, not an addition.
      return "self-test profile names /bin/bash, grants exec on it, and grants read_file on the script";
    },
  },

  {
    id: "selftest-asserts-the-variables-the-profile-provisions",
    title: "The self-test checks GH_TOKEN and GIT_GITHUB, the names the routes actually provision",
    why:
      "A self-test that asks about a variable the profile does not provision passes by never checking " +
      "anything: it reads an empty string, and the failure it was written for shows up later in a session " +
      "instead. The names have to be the routes' `secret.env` values, not a copy of them.",
    kind: "static",
    run({ root }) {
      const routes = readFileSync(join(root, "projection", "routes.toml"), "utf8");
      const provisioned = [...routes.matchAll(/^secret\.env\s*=\s*"([^"]+)"/gm)].map((found) => found[1]);
      if (provisioned.length === 0) throw new Error("no route provisions a variable, so the self-test checks nothing");

      const script = readFileSync(join(root, "checks", "selftest", "inside-box.sh"), "utf8");
      /*
       * Only the variables the self-test can DECIDE something about. A provider key it cannot exercise would
       * make this check demand a meaningless assertion: reaching a model needs a model name, an API round trip
       * and a bill, which is what `box-run-resolves-every-route` already covers on the host side. So the rule
       * is narrower and still real - every variable the self-test reads must be one a route provisions, so a
       * renamed route cannot leave it reading an empty string and reporting health.
       */
      const read = [...script.matchAll(/\$\{?(GH_TOKEN|GIT_GITHUB|LITELLM_API_KEY|OPENROUTER_API_KEY|OPENCODE_GO_PRIVATE_API_KEY)\b/g)]
        .map((found) => found[1]);
      if (read.length === 0) throw new Error("the self-test reads no provisioned variable, so it exercises no credential");
      const unknown = read.filter((name) => !provisioned.includes(name));
      if (unknown.length > 0) {
        throw new Error(
          "the self-test reads " + unknown.join(", ") + ", which no route provisions. It would read an empty " +
            "string and report a healthy box.",
        );
      }
      return read.length + " route-provisioned variables read by the self-test";
    },
  },
  {
    id: "selftest-never-prints-a-secret",
    title: "The self-test prints placeholder length, never any part of a credential value",
    why:
      "The self-test's output goes to a terminal and, when something is wrong, into a bug report. Printing " +
      "the value would turn a diagnostic into a disclosure - and the reader it is diagnosing exists to keep " +
      "that value on the host.",
    kind: "static",
    run({ root }) {
      const script = readFileSync(join(root, "checks", "selftest", "inside-box.sh"), "utf8");
      const offenders = [...script.matchAll(/(?:printf|pass|fail)[^\n]*\$\{?(token|GH_TOKEN|GIT_GITHUB)\b[^}\n]*\}?/g)]
        .map((found) => found[0]);
      if (offenders.length > 0) {
        throw new Error("the self-test may print a credential value:\n" + offenders.join("\n"));
      }
      return "no credential value is printed";
    },
  },
];

checks.push(...selftestChecks);


checks.push(
  {
    id: "packs-include-npm-and-npx",
    title: "@box/npm and @box/npx are packs, so `npm` and `npx` are granted in the box shell",
    why:
      "Without these packs the npm program on PATH is not a declared tool, and the Strands shell refuses it: " +
      "`strands-shell: npm: effect denied: policy denied this operation on .../npm-cli.js [default-deny]: " +
      "No permit policy matched this request` — measured on box 0.4.1, where `node` worked (through " +
      "@box/pi's include of @box/node) and `npm` did not. A boxed agent then cannot run npm run build or " +
      "verify, and it reads as npm not being installed.",
    kind: "static",
    run({ root }) {
      const text = readFileSync(join(root, "profile", "profile.toml"), "utf8");
      const line = /^packs\s*=\s*\[([^\]]*)\]/m.exec(text)?.[1] ?? "";
      const missing = ["@box/npm", "@box/npx"].filter((pack) => !line.includes(JSON.stringify(pack)));
      if (missing.length > 0) {
        throw new Error(
          "packs names no " + missing.join(", ") + ". In a box, `npm`/`npx` without their pack is denied by the " +
            "shell policy with `No permit policy matched this request`.",
        );
      }
      return "npm and npx packs present in packs";
    },
  },
);
