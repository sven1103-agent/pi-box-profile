/**
 * Assert what the renderer produces, without Box and without a keychain.
 *
 * The renderer fills three placeholders. Each one has a failure that is silent at Box start:
 * an unfilled `@@PROJECTION@@` becomes a literal directory name Box copies nothing from, and a
 * missing `agent-args` line is legal but means a boxed pi takes whatever model its provider file
 * lists first - measured, a model the provider listed and did not serve.
 *
 * Falsification: delete the leftover-placeholder guard in bin/render.mjs and remove one
 * `.replace(...)` call; the first check fails with the placeholder's name.
 *
 * ## Why these render the shape and not an installation
 *
 * `render` is the kind that must run on a fresh machine - no Box, no keychain, and on CI no agent tree.
 * An installation needs the operator's identity from `~/.agent/gitconfig`, which a fresh runner has none
 * of, so rendering the INSTALLABLE profile here made the kind's contract false: every check in `static`
 * and `render` died at start-up with "no agent gitconfig found", before a single property was checked.
 * The identity is passed as `SHAPE_ONLY_IDENTITY` instead, and it is deliberately marked so no check can
 * mistake it for an operator's. `render-still-refuses-a-real-render-with-no-agent-tree` asserts the
 * renderer still REFUSES a real render with no tree, so the stand-in has not become a silent fallback.
 */
import { renderProfile, projectionDir, DEFAULT_MODEL, PROFILE_NAME, SHAPE_ONLY_IDENTITY } from "../../bin/render.mjs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as os from "node:os";

/**
 * The body of one `[table]`, from its header to the next one.
 *
 * A rendered profile holds several tables with a `TMPDIR`-shaped key - `[tool.git.env]`, each MCP
 * server's `[env]` - so a bare regex over the whole file finds the first match and reports on the
 * wrong table. Written after exactly that happened while checking the temp directory by hand.
 */
function tableBody(text, name) {
  const header = new RegExp("^\\[" + name.replace(/\./g, "\\.") + "\\]\\s*$", "m").exec(text);
  if (header === null) throw new Error("no [" + name + "] table in the rendered profile");
  const after = text.slice(header.index + header[0].length);
  const next = /^\[/m.exec(after.slice(1));
  return next === null ? after : after.slice(0, next.index + 1);
}

export const checks = [
  {
    id: "render-gives-the-agent-a-temp-directory-it-can-reach",
    title: "The Shell is told a TMPDIR it is granted, and the agent's own TMPDIR is Box's storage",
    why:
      "A temp directory has TWO readers and they are separate sandboxes. pi's own file tools read " +
      "[agent.filesystem]; pi's Bash tool forwards to Strands Shell in the Box's trusted process, where only " +
      "an fs:* rule in policy.dw decides, and Box states the rule plainly (editing-box-profile.md): " +
      "'filesystem grants and shell policy are separate', and 'an fs:* rule decides only the Shell and Monty'. " +
      "The Shell also inherits no variable from the agent - measured, TMPDIR/TERM/LANG exported in the agent " +
      "all read as unset through $BOX_SHELL_PATH. So an [agent.env] TMPDIR grant alone leaves every shell " +
      "redirect, rm and mktemp in $TMPDIR refused while the agent's own tools succeed, which reads as a working " +
      "temp directory from the one seat that was never broken.",
    kind: "render",
    run({ root, home }) {
      const text = renderProfile({ home, identity: SHAPE_ONLY_IDENTITY });

      /*
       * The agent's value must be Box's declared storage, not a path of this repository's choosing. The
       * declared directory gets generated grants AND generated fs:* permits; a path of our own gets
       * neither and would need both authored here. ${{ storage.tmp }} is the pack's own default, so the
       * refusal is aimed at a HAND-PICKED path - the earlier revision of this profile named one.
       */
      const agentEnv = tableBody(text, "agent.env");
      const agentTmp = /^TMPDIR\s*=\s*"(.*)"\s*$/m.exec(agentEnv);
      if (agentTmp !== null) {
        throw new Error(
          "[agent.env] sets TMPDIR = " +
            agentTmp[1] +
            ". The agent's temp directory must stay ${{ storage.tmp }}, which is what the @box/pi pack " +
            "already sets: Box generates its filesystem grants and its four fs:* shell permits for declared " +
            "storage, and for a hand-picked path it generates neither. Remove the override.",
        );
      }

      /*
       * The Shell's copy, restored on every run. `set` and not `keep`: the pack's keep allowlist on
       * settings.json drops this key, and a keep row only runs at the initial copy.
       */
      const set = /^\[\[storage\.files\.set\]\]\s*$([\s\S]*?)(?=^\[|\Z)/m.exec(text);
      if (set === null) {
        throw new Error(
          "no [[storage.files.set]] row, so the Shell is told no TMPDIR at all. Strands Shell starts each " +
            "command with HOME and the credential placeholders and inherits nothing from the agent, so " +
            "`mktemp -d` falls to its hardcoded /tmp - which is not a hosted root and is refused.",
        );
      }
      const body = set[1];
      const key = /^key\s*=\s*\[([^\]]*)\]\s*$/m.exec(body);
      if (key === null || !/["']shellCommandPrefix["']/.test(key[1])) {
        throw new Error(
          "the [[storage.files.set]] row does not write shellCommandPrefix. That is the only hook pi gives " +
            "the Bash tool for a value the Shell must start with.",
        );
      }
      const value = /^value\s*=\s*"(.*)"\s*$/m.exec(body);
      if (value === null || !/\bTMPDIR=/.test(value[1])) {
        throw new Error(
          "the shellCommandPrefix set row does not export TMPDIR. The Shell inherits the agent's environment " +
            "in no respect, so a prefix that leaves TMPDIR alone changes nothing.",
        );
      }
      if (!/TMPDIR=\$\{\{\s*storage\.tmp\s*\}\}/.test(value[1])) {
        throw new Error(
          "the shellCommandPrefix set row names " +
            (value[1] || "nothing") +
            " rather than ${{ storage.tmp }}. The Shell writes only where policy permits, and Box writes " +
            "those permits for declared storage - so a prefix and the rules must name the same directory, " +
            "or the Shell is told to write where it will be refused.",
        );
      }

      /*
       * And the other half of the same agreement: the Shell's mktemp cannot produce a distinct name without
       * /dev/urandom. Box grants that read to the agent and to each tool, never to the Shell, so without
       * this rule every suffix collapses to `aaaaaa` and the second call fails with "File exists".
       */
      const policy = readFileSync(join(root, "profile", "policy.dw"), "utf8");
      if (!/Box::Action::"fs:read"[^;]*\/dev\/urandom/s.test(policy)) {
        throw new Error(
          "policy.dw grants the Shell no read of /dev/urandom. Strands Shell's mktemp takes its suffix from " +
            "that file; without the permit the read fails, every X maps to index 0, and every `mktemp -d` " +
            "returns the same .../tmp.aaaaaa - so the second one fails with 'File exists'.",
        );
      }
      return "agent TMPDIR is Box storage; the Shell exports the same directory and may read /dev/urandom";
    },
  },
  {
    id: "render-lets-the-browser-reach-the-network-it-was-given",
    title: "A contained browser would load nothing, so the server's egress is native and the table says so",
    why:
      "A contained leaf is rendered with outbound reach to the gateway's own port and NO resolver, and Chrome " +
      "does not read HTTPS_PROXY - so a contained browser answers every navigation with " +
      "ERR_NAME_NOT_RESOLVED or ERR_ACCESS_DENIED, and the run's records.jsonl holds no net:connect at all, " +
      "because the traffic never reached the gateway. Measured on box 0.4.1: removing " +
      "`[mcp.playwright.network] contain_egress = false` makes every page fail to load while the profile " +
      "still resolves and every other check still passes, which is exactly the silent failure this file is " +
      "for. The trade the setting makes is real - gateway decisions, credential injection and per-request " +
      "records are all lost for the browser - so it is asserted rather than assumed, and asserted in the " +
      "server's OWN table, because a sibling table would not reach it.",
    kind: "render",
    run({ home }) {
      const text = renderProfile({ home, identity: SHAPE_ONLY_IDENTITY });
      const table = /^\[mcp\.playwright\.network\]\s*$([\s\S]*?)(?=^\[|\Z)/m.exec(text);
      if (table === null) {
        throw new Error(
          "no [mcp.playwright.network] table, so the browser is contained. A contained leaf reaches the " +
            "gateway's port and nothing else, and Chrome ignores HTTPS_PROXY, so every navigation fails " +
            "with ERR_NAME_NOT_RESOLVED or ERR_ACCESS_DENIED and no gateway record explains it.",
        );
      }
      if (!/^contain_egress\s*=\s*false\s*$/m.test(table[1])) {
        throw new Error(
          "[mcp.playwright.network] does not set contain_egress = false. Any other value leaves the browser " +
            "with no resolver and no proxy it honours, which is a browser that loads nothing.",
        );
      }
      /*
       * The two gates a `file:` page passes, and both are needed. The flag unblocks the scheme; the
       * server's filesystem table decides whether the browser may read the file. A profile with the flag
       * and no project grant is the shape that produced ERR_ACCESS_DENIED for a page in the workspace.
       */
      if (/contain_egress\s*=\s*false/.test(tableBody(text, "agent.env"))) {
        throw new Error("[agent.env] names contain_egress; it belongs in the server's own network table");
      }
      /*
       * Placement is load-bearing: the renderer appends projection/routes.toml to the end, so a table
       * written after the first [egress.*] header is parsed as a route key and the setting is lost.
       */
      const network = /^\[mcp\.playwright\.network\]\s*$/m.exec(text)?.index ?? -1;
      const firstRoute = text.search(/^\[egress\./m);
      if (firstRoute !== -1 && network > firstRoute) {
        throw new Error(
          "[mcp.playwright.network] is written after the first [egress.*] route, so TOML parses it as a " +
            "route key and the browser is contained again. Move it above the routes.",
        );
      }
      return "browser egress is native, in the server's own table, before the routes";
    },
  },
  {
    id: "render-still-refuses-a-real-render-with-no-agent-tree",
    title: "A render that would be installed refuses to run when no agent tree holds the operator's identity",
    why:
      "Every check in this file renders the SHAPE, with a marked stand-in, so the kind can run on a fresh " +
      "machine. That exemption is one call away from becoming a fallback: if `gitIdentity()` were ever " +
      "allowed to return a default, a boxed commit would be authored by a placeholder and nothing would " +
      "report it - the failure this repository already recorded for the pack's `Box Workload`. So the " +
      "refusal is asserted from a subprocess with no tree, rather than assumed.",
    kind: "render",
    run({ root }) {
      const emptyHome = mkdtempSync(join(os.tmpdir(), "pi-box-no-tree-"));
      const env = {
        ...process.env,
        HOME: emptyHome,
        PI_CENTRAL_AGENT_ROOT: "",
        PATH: process.env.PATH ?? "/usr/bin:/bin",
      };
      try {
        execFileSync(process.execPath, [join(root, "bin", "render.mjs"), "--name", "pi-box-profile"], {
          cwd: root,
          encoding: "utf8",
          timeout: 30_000,
          stdio: ["ignore", "pipe", "pipe"],
          env,
        });
        throw new Error(
          "bin/render.mjs rendered a profile with no agent tree. A real render must refuse: a placeholder " +
            "identity is a valid commit by the wrong author, and nothing reports it.",
        );
      } catch (error) {
        if (error.status === undefined) throw error; // our own throw, not the subprocess
        const stderr = String(error.stderr ?? "");
        if (!/no agent gitconfig found/.test(stderr)) {
          throw new Error(
            "bin/render.mjs failed with no agent tree, but not for the identity: " + stderr.trim().slice(0, 400),
          );
        }
        return "a real render still refuses an absent agent tree, naming what it looked for";
      } finally {
        rmSync(emptyHome, { recursive: true, force: true });
      }
    },
  },
  {
    id: "render-leaves-no-placeholder",
    title: "A rendered profile carries no @@PLACEHOLDER@@, so no path is called @@PROJECTION@@",
    why:
      "Box accepts a profile whose storage source is a literal directory named @@PROJECTION@@ and " +
      "copies nothing from it. pi then starts with no models, and the message names no file.",
    kind: "render",
    run({ home }) {
      const text = renderProfile({ home, identity: SHAPE_ONLY_IDENTITY });
      const leftover = /@@[A-Z_]+@@/.exec(text);
      if (leftover !== null) throw new Error("rendered output still contains " + leftover[0]);
      return "no placeholder in the output";
    },
  },
  {
    id: "render-names-the-projection-by-absolute-path",
    title: "Both storage sources are absolute paths under the caller's home, outside ~/.strands",
    why:
      "Box refuses a storage source inside its own home ('box copies no file from there') and one " +
      "inside the workspace ('which a box can write'). ~/.config is neither, and a relative path " +
      "would resolve against the project folder instead.",
    kind: "render",
    run({ home }) {
      const text = renderProfile({ home, identity: SHAPE_ONLY_IDENTITY });
      const sources = [...text.matchAll(/^source\s*=\s*"([^"]+)"/gm)].map((found) => found[1]);
      const offenders = [];
      for (const source of sources) {
        // A home-relative source is fine: Box substitutes it, and the pack's own rows use that form.
        if (source.startsWith("${{ home }}/")) continue;
        if (!source.startsWith("/")) {
          offenders.push(source + " is not absolute");
          continue;
        }
        if (source.includes("/.strands/box")) offenders.push(source + " lies inside the Box home, which Box refuses");
      }
      if (offenders.length > 0) throw new Error(offenders.join("\n"));
      const projected = sources.filter((source) => source.includes("/projection/"));
      if (projected.length !== 2) {
        throw new Error(
          "expected two projected storage rows (models.json and auth.json) and found " + projected.length + ". " +
            "@box/pi copies neither file, so a profile without both starts pi printing 'No models available'.",
        );
      }
      return projected.length + " projection sources under " + projectionDir(home);
    },
  },
  {
    id: "render-names-the-agent-directory-it-redirects-to",
    title: "The render enables PI_CODING_AGENT_DIR to the profile's own storage directory",
    why:
      "@box/pi sets PI_CODING_AGENT_DIR to a folder whose settings.json it filters through a 13-key " +
      "allowlist, dropping defaultProvider, defaultModel, enabledModels, codemode and defaultTools. " +
      "Those are the settings a working configuration is made of, so the profile redirects to a " +
      "second directory it populates itself.",
    kind: "render",
    run({ home }) {
      const text = renderProfile({ home, identity: SHAPE_ONLY_IDENTITY });
      if (!/PI_CODING_AGENT_DIR\s*=\s*"\$\{\{ storage\.pi \}\}"/.test(text)) {
        throw new Error(
          "no [agent.env] PI_CODING_AGENT_DIR line naming ${{ storage.pi }}. Without it the agent reads the " +
            "pack's filtered settings.json and loses its default model and provider.",
        );
      }
      /*
       * Scoped to the [storage] table, not the first `directories` line in the file: the profile now also
       * declares a TOOL's storage (`[tool.git.storage]` with `directories = ["config"]`), and matching the
       * first one made this check fail on a correct profile.
       */
      const storageTable = /^\[storage\]\ndirectories\s*=\s*\[([^\]]*)\]/m.exec(text)?.[1] ?? "";
      if (!storageTable.includes('"pi"')) {
        throw new Error("PI_CODING_AGENT_DIR names ${{ storage.pi }} but [storage] directories does not declare it");
      }
      // The rows that populate it, and the reason they must be there rather than only the directory.
      for (const key of ['["defaultProvider"]', '["defaultModel"]', '["enabledModels"]']) {
        if (!text.includes(key)) throw new Error("the settings keep list does not carry " + key);
      }
      return "agent directory redirected, keep list carries provider, model and enabled models";
    },
  },
  {
    id: "render-model-line-is-overridable",
    title: "The model is named on agent-args and can still be overridden on the command line",
    why:
      "@box/pi drops defaultModel and enabledModels, so a boxed pi takes the first model in " +
      "models.json - measured, a model the provider listed and did not serve. agent-args APPENDS " +
      "to the pack's own args, and `box run <profile> -- ...` appends after that, so naming a model " +
      "here does not take the choice away.",
    kind: "render",
    run({ home }) {
      const withModel = renderProfile({ home, identity: SHAPE_ONLY_IDENTITY });
      const line = /^agent-args\s*=\s*\[([^\]]*)\]/m.exec(withModel)?.[1];
      if (line === undefined) throw new Error("the rendered profile names no model, so pi takes the first in models.json");
      if (!/"--model"/.test(line)) throw new Error("agent-args does not pass --model: " + line);
      if (!withModel.includes(JSON.stringify(DEFAULT_MODEL))) {
        throw new Error("agent-args does not name the default model " + DEFAULT_MODEL);
      }

      const without = renderProfile({ home, model: undefined, identity: SHAPE_ONLY_IDENTITY });
      if (/^agent-args\s*=\s*\[[^\]]*"--model"/m.test(without)) {
        throw new Error("--no-model still passes --model, so the escape hatch does nothing");
      }
      if (!/^agent-args\s*=\s*\[[^\]]*"--append-system-prompt"/m.test(without)) {
        throw new Error("--no-model dropped the box notes prompt; only the --model argument is optional");
      }
      return "model defaulted to " + DEFAULT_MODEL + "; --no-model removes the line";
    },
  },
  {
    id: "render-puts-bare-keys-above-tables",
    title: "The rendered profile's bare keys all precede its first [table]",
    why:
      "The renderer substitutes into the template, so an insertion can move a bare key below a table " +
      "header even when the template was right. The result is a key sunk into the wrong table.",
    kind: "render",
    run({ home }) {
      const lines = renderProfile({ home, identity: SHAPE_ONLY_IDENTITY }).split("\n");
      const firstTable = lines.findIndex((line) => /^\s*\[/.test(line));
      const offenders = [];
      lines.forEach((line, index) => {
        if (index <= firstTable) return;
        if (/^\s*(plugins|packs|policies|agent-args|file-attributes)\s*=/.test(line)) {
          offenders.push("line " + (index + 1) + ": " + line.trim());
        }
      });
      if (offenders.length > 0) throw new Error(offenders.join("\n"));
      return "first table at line " + (firstTable + 1) + ", no bare key below it";
    },
  },
  {
    id: "render-appends-the-routes",
    title: "Every route in projection/routes.toml reaches the rendered profile",
    why:
      "A route is the only thing that lets a box reach a host. A renderer that dropped the file " +
      "would still produce a profile Box accepts - one that reaches nothing, including the model.",
    kind: "render",
    run({ root, home }) {
      const routes = readFileSync(join(root, "projection", "routes.toml"), "utf8");
      const names = [...routes.matchAll(/^\[egress\.([A-Za-z0-9_-]+)\]/gm)].map((found) => found[1]);
      if (names.length === 0) throw new Error("projection/routes.toml declares no route at all");
      const text = renderProfile({ home, identity: SHAPE_ONLY_IDENTITY });
      const missing = names.filter((name) => !text.includes("[egress." + name + "]"));
      if (missing.length > 0) throw new Error("the rendered profile lost " + missing.join(", "));
      for (const variable of [...routes.matchAll(/^secret\.env\s*=\s*"([^"]+)"/gm)].map((found) => found[1])) {
        if (!text.includes(variable)) throw new Error("the rendered profile lost the variable " + variable);
      }
      return names.length + " routes rendered: " + names.join(", ");
    },
  },
  {
    id: "render-runs-as-a-program-through-a-symlinked-path",
    title: "Running bin/render.mjs as a program prints a profile even when the path is a symlink",
    why:
      "The obvious main-module guard compares process.argv[1] with import.meta.url, and the two spellings " +
      "differ whenever a path component is a symlink - on macOS /tmp is a symlink to /private/tmp. The " +
      "guard then fails, the process exits 0, and a shell redirect writes an EMPTY profile, which Box " +
      "accepts because an empty TOML document is legal. Measured as an empty `bin/install.sh --print`.",
    kind: "render",
    run({ root }) {
      // The invariant under test is about the SCRIPT entry point, so the check has to run the script
      // rather than call the function: an import cannot reproduce a mangled argv[1].
      const script = join(root, "bin", "render.mjs");
      /*
       * The script is run as a PROGRAM, so it takes the real path through `gitIdentity()` and needs an
       * agent tree - which a fresh runner has none of. Rather than teach the renderer a flag that skips
       * the check it exists for, this builds the tree it needs. The invariant under test is the
       * main-module guard, and it does not care whose identity is in the file.
       */
      const tree = mkdtempSync(join(os.tmpdir(), "pi-box-render-tree-"));
      writeFileSync(
        join(tree, "gitconfig"),
        "[user]\n\tname = render-entry-point check\n\temail = render-entry-point@shape-only.invalid\n",
      );
      const treeEnv = { ...process.env, PI_CENTRAL_AGENT_ROOT: tree };
      const run = (cwd, path) =>
        execFileSync(process.execPath, [path, "--name", "pi-box-profile"], {
          cwd,
          encoding: "utf8",
          timeout: 30_000,
          stdio: ["ignore", "pipe", "pipe"],
          env: treeEnv,
        });
      const direct = run(root, script);
      if (direct.trim() === "") {
        throw new Error(
          "running " + script + " printed nothing and exited 0. The main-module guard did not recognise " +
            "this module as the program, so a redirect would write an empty profile.",
        );
      }
      if (/@@[A-Z_]+@@/.test(direct)) throw new Error("the program output still carries a placeholder");
      /*
       * The same script through a SYMLINKED spelling of the same directory, which is the case the obvious
       * guard gets wrong. A link is made explicitly rather than relying on `/tmp`, so the check does not
       * depend on the platform's own layout: on a machine where the repository already sits under a
       * symlink the direct run is the symlinked one and the comparison would prove nothing.
       */
      const linkRoot = join(os.tmpdir(), "pi-box-profile-symlink-check");
      rmSync(linkRoot, { recursive: true, force: true });
      mkdirSync(linkRoot, { recursive: true });
      const link = join(linkRoot, "repo");
      let linked;
      try {
        symlinkSync(root, link);
        linked = run(link, join(link, "bin", "render.mjs"));
      } catch (error) {
        throw new Error(
          "running the script through a symlinked path failed: " + String(error.message).split("\n")[0] +
            ". A redirect through such a path would write an empty profile.",
        );
      } finally {
        rmSync(linkRoot, { recursive: true, force: true });
        rmSync(tree, { recursive: true, force: true });
      }
      if (linked !== direct) {
        throw new Error(
          "the same script under a symlinked path printed " + linked.split("\n").length + " lines against " +
            direct.split("\n").length + " lines. The main-module guard compares path spellings rather than " +
            "canonical ones.",
        );
      }
      return "direct and symlinked invocations agree, " + direct.split("\n").length + " lines";
    },
  },
  {
    id: "render-grants-node-its-openssl-configuration",
    title: "The rendered profile grants read_file on node's OpenSSL configuration, ahead of the first table",
    why:
      "pi initialises OpenSSL before it serves a request, and a Homebrew node aborts with `OpenSSL " +
      "configuration error: ... Operation not permitted ... fopen(/opt/homebrew/etc/openssl@4/openssl.cnf)` " +
      "when that one file is unreadable. Box reports only `pi exited before responding (code=1)`, so the " +
      "symptom names neither node nor the file. Reproduced locally by pointing OPENSSL_CONF at a file with " +
      "mode 000: the same frame, crypto/bio/bss_file.c:73. A regression here is a box that starts and dies.",
    kind: "render",
    run({ home }) {
      const text = renderProfile({ home, identity: SHAPE_ONLY_IDENTITY });
      const rows = [...text.matchAll(/\{\s*path\s*=\s*"(\/opt\/homebrew\/etc\/openssl@\d+\/openssl\.cnf)"[^}]*\}/g)];
      if (rows.length === 0) {
        throw new Error(
          "the rendered profile grants no read on node's OpenSSL configuration. On this platform that is a " +
            "box whose agent exits 1 before its first request, reported only as `pi exited before responding`.",
        );
      }
      for (const row of rows) {
        // optional, or a node installed elsewhere cannot start at all.
        if (!/optional\s*=\s*true/.test(row[0])) {
          throw new Error(
            row[1] + " is granted without `optional = true`. Box Core REFUSES a required path that is absent, " +
              "so a machine whose openssl config lives elsewhere would fail to start rather than lose a grant.",
          );
        }
        // macos only: the path means nothing on Linux, where Box would drop it rather than refuse it.
        if (!/when\s*=\s*"macos"/.test(row[0])) {
          throw new Error(row[1] + " is granted without `when = \"macos\"`, so a Linux run carries a macOS path");
        }
      }
      /*
       * The grant has to be inside the [agent.filesystem] table, not a tool's. A tool table grants the
       * tool; the agent program is what reaches TLS first.
       */
      const table = /^\[agent\.filesystem\]\s*$/m.exec(text);
      if (table === null) throw new Error("the rendered profile has no [agent.filesystem] table");
      const after = text.slice(table.index);
      const nextTable = /^\[/m.exec(after.slice(1));
      const body = nextTable === null ? after : after.slice(0, nextTable.index + 1);
      if (!/openssl\.cnf/.test(body)) {
        throw new Error("[agent.filesystem] does not carry the openssl grant; it is under some other table");
      }
      // And it must not be BELOW a [table] header, which is the TOML trap this repository records.
      const misplaced = body.split("\n").findIndex((line) => /^read_file\s*=/.test(line));
      if (misplaced === -1) throw new Error("[agent.filesystem] has no read_file list");
      return rows.length + " openssl configurations granted, optional and macOS-only";
    },
  },
  {
    id: "render-grants-the-browser-to-the-mcp-server-that-starts-it",
    title: "The Chrome grant sits in [mcp.playwright.filesystem], which is the only table the server reads",
    why:
      "A stdio MCP server runs in its OWN sandbox. [agent.filesystem] grants do not reach it and the startup " +
      "report does not list its grants, so a browser it starts is permitted by [mcp.<name>.filesystem] or by " +
      "nothing at all. Measured with Playwright MCP on the host: the server starts and answers, then Chrome " +
      "aborts before a page opens, because the loader cannot read a framework library inside the bundle - " +
      "`Library not loaded: .../libaperitif.dylib ... (blocked by sandbox)`. A grant placed in the agent's table " +
      "therefore looks right and changes nothing.",
    kind: "render",
    run({ home }) {
      const text = renderProfile({ home, identity: SHAPE_ONLY_IDENTITY });
      /*
       * The FORM is what is checked, not the path: a bare folder under read would grant the bundle on a
       * machine that has no Chrome, and Box does not refuse an absent path - measured, an absent path in a
       * [mcp.<name>.filesystem] read list resolves without a word. So `optional = true` is the only thing
       * that keeps the grant honest, and `when = "macos"` keeps a Linux run from carrying it.
       */
      const row = /\{\s*path\s*=\s*"([^"]*Google Chrome\.app)"\s*,\s*optional\s*=\s*true\s*,\s*when\s*=\s*"macos"\s*\}/.exec(text);
      if (row === null) {
        throw new Error(
          "the rendered profile carries no optional, macOS-only read entry for the Google Chrome bundle. Either " +
            "the grant is gone, or it is a bare path - Box does not refuse an absent path, so a bare path would " +
            "silently grant nothing on a machine without Chrome while reading as a grant.",
        );
      }
      const table = /^\[mcp\.playwright\.filesystem\]\s*$/m.exec(text);
      if (table === null) {
        throw new Error("the rendered profile has no [mcp.playwright.filesystem] table, so no server grant exists");
      }
      const after = text.slice(table.index);
      const nextTable = /^\[/m.exec(after.slice(1));
      const body = nextTable === null ? after : after.slice(0, nextTable.index + 1);
      if (!/Google Chrome\.app/.test(body)) {
        throw new Error(
          "the Chrome grant is not inside [mcp.playwright.filesystem]. The agent's table does not reach an MCP " +
            "server's sandbox, so a grant there leaves the browser exactly as blocked as no grant at all.",
        );
      }
      /*
       * Playwright's OWN browsers need the same form. `--browser firefox`, `--browser webkit`, and a plain
       * `--headless` run all start a binary under `~/Library/Caches/ms-playwright`, which is a grant on this
       * table or nowhere: the agent's table does not reach a server's sandbox. Same `optional`/`when` rule as
       * the bundle, and for the same reason - an absent path in this list resolves without a word.
       */
      const cacheRow = /\{\s*path\s*=\s*"(\$\{\{\s*home\s*\}\}\/Library\/Caches\/ms-playwright)"\s*,\s*optional\s*=\s*true\s*,\s*when\s*=\s*"macos"\s*\}/.exec(text);
      if (cacheRow === null) {
        throw new Error(
          "the rendered profile carries no optional, macOS-only read entry for ~/Library/Caches/ms-playwright. " +
            "That is where Playwright keeps chrome-headless-shell, Chromium, Firefox and WebKit, so without it " +
            "every engine except --browser chrome fails on a cache read - which reads as a Playwright fault.",
        );
      }
      if (!body.includes("ms-playwright")) {
        throw new Error(
          "the ms-playwright grant is not inside [mcp.playwright.filesystem]. A grant in [agent.filesystem] " +
            "does not reach the MCP server's own sandbox, so the browser stays exactly as blocked.",
        );
      }
      /*
       * `exec` is refused BY NAME on a server table - measured, verbatim: "a stdio MCP server runs its whole
       * toolchain through broad exec on macOS, so it states no `exec` list; only `[agent.filesystem]` takes
       * `exec`". Writing one is a profile Box will not load, so it is refused here first.
       */
      if (/^exec\s*=/m.test(body)) {
        throw new Error(
          "[mcp.playwright.filesystem] holds an `exec` list, which Box refuses by name: a stdio server already " +
            "runs its toolchain through broad exec. The profile would not load at all.",
        );
      }
      return "Chrome and the Playwright browser cache both granted to the server's own sandbox, optional and macOS-only";
    },
  },
  {
    id: "render-grants-the-browser-its-mach-services",
    title: "Each engine's Mach services sit in [mcp.playwright.mach], narrow and with both grants",
    why:
      "The filesystem grant is only half of what a browser needs on macOS. A sandboxed process may register " +
      "and look up no Mach service Box does not add itself, and Chromium hands its own ports between " +
      "processes through org.chromium.Chromium.MachPortRendezvousServer. Box's own reference states the rule " +
      "and gives this table: Chromium's Mach names come from the tool's `mach` table, not from the filesystem " +
      "grant. So a profile with the Chrome read grant and no mach table still aborts the browser, and the " +
      "failure reads as a Playwright fault. `register` and `lookup` are separate grants and both are needed: " +
      "one lets Chromium own the name, the other lets its own processes find it.",
    kind: "render",
    run({ home }) {
      const text = renderProfile({ home, identity: SHAPE_ONLY_IDENTITY });
      const table = /^\[mcp\.playwright\.mach\]\s*$/m.exec(text);
      if (table === null) {
        throw new Error(
          "the rendered profile has no [mcp.playwright.mach] table. On macOS a sandboxed process may register " +
            "and look up no Mach service Box does not add itself, so Chromium aborts on its own rendezvous " +
            "port even with the Chrome bundle readable - and every browser_* tool then fails as if Playwright " +
            "were broken.",
        );
      }
      const after = text.slice(table.index);
      const nextTable = /^\[/m.exec(after.slice(1));
      const body = nextTable === null ? after : after.slice(0, nextTable.index + 1);

      /*
       * Both keys, not either. Measured on the Box 0.4.1 release notes and docs/user/config.md: register
       * lets the process take the name, lookup lets another process resolve it, and Chromium needs each for
       * a different half of the handoff.
       */
      for (const key of ["register", "lookup"]) {
        const list = new RegExp("^" + key + "\\s*=\\s*\\[([^\\]]*)\\]", "m").exec(body);
        if (list === null) {
          throw new Error(
            "[mcp.playwright.mach] has no `" + key + "` list. Both are separate grants and Chromium needs " +
              "each: `register` lets it own the rendezvous name, `lookup` lets its own processes find it.",
          );
        }
        const entries = list[1].split(",").map((entry) => entry.trim()).filter(Boolean);
        if (entries.length === 0) {
          throw new Error("[mcp.playwright.mach] `" + key + "` is empty, so it grants nothing");
        }
        /*
         * Every entry must be the rendezvous prefix and nothing wider. A `register` grant that covers
         * org.chromium.* lets the box shadow every name a Chrome outside it uses, so the host browser can
         * fail to start while the box runs - the cost Box's own containment page states for a wide prefix.
         */
        /*
         * Each entry must be a vendor prefix this profile can justify, and no `com.apple.` name ever. Box
         * refuses Apple's services outright - measured, `Mach service "com.apple.windowserver.*" is refused` -
         * because they reach the clipboard, the keychain and app launch.
         *
         * The set is per ENGINE, not per profile: Chromium hands its ports between processes over its
         * rendezvous service, Firefox over `org.mozilla.machname.<pid>` (and its plugin container), and the
         * profile must carry each because `--browser` selects among them at run time.
         */
        const ALLOWED = [
          /^org\.chromium\.Chromium\.MachPortRendezvousServer\.\*$/,
          /^org\.mozilla\.machname\.\*$/,
          /^org\.mozilla\.plugincontainer$/,
        ];
        for (const entry of entries) {
          const name = /^"([^"]*)"$/.exec(entry)?.[1];
          if (name === undefined) {
            throw new Error("[mcp.playwright.mach] `" + key + "` holds a value that is not a quoted string: " + entry);
          }
          if (/^com\.apple\./i.test(name)) {
            throw new Error(
              "[mcp.playwright.mach] `" + key + "` names " + name + ". Box refuses every Apple service, in any " +
                "letter case, because they reach the clipboard, the keychain and app launch.",
            );
          }
          if (!ALLOWED.some((pattern) => pattern.test(name))) {
            throw new Error(
              "[mcp.playwright.mach] `" + key + "` names " + name + ", which is not a browser engine's own " +
                "service. Keep each entry to Chromium's rendezvous prefix or Firefox's machname/plugincontainer: " +
                "a wider `register` prefix lets the box take names a browser outside it uses.",
            );
          }
        }
      }
      return "both engines' Mach services granted under register and lookup, narrow and Apple-free";
    },
  },
  {
    id: "render-grants-a-configured-parent-git-directory-to-git",
    title: "A parent repository .git listed in git-dirs reaches [tool.git.filesystem] as read AND write",
    why:
      "A linked worktree's .git is a file naming <parent>/.git/worktrees/<name>, outside the session's " +
      "project grant, so git cannot resolve it; staging and committing from the worktree need write in that " +
      "directory. The cost, measured: Box refuses a narrower write grant inside the project's write grant " +
      "(error B0102), so while a repository is listed here sessions started in the repository itself or " +
      "above it are refused - sessions in a worktree are fine.",
    kind: "render",
    run() {
      const scratch = mkdtempSync(join(os.tmpdir(), "pi-box-profile-gitdirs-"));
      try {
        const home = join(scratch, "home");
        const parentGit = join(scratch, "parent", ".git");
        mkdirSync(join(home, ".config", "pi-box-profile"), { recursive: true });
        mkdirSync(parentGit, { recursive: true });
        writeFileSync(join(home, ".config", "pi-box-profile", "git-dirs"), "# worktrees\n" + parentGit + "\n");

        const text = renderProfile({ home, identity: SHAPE_ONLY_IDENTITY });
        const body = tableBody(text, "tool.git.filesystem");
        const read = /^read\s*=\s*\[([^\]]*)\]/m.exec(body)?.[1] ?? "";
        const write = /^write\s*=\s*\[([^\]]*)\]/m.exec(body)?.[1] ?? "";
        if (!read.includes(JSON.stringify(parentGit))) {
          throw new Error("[tool.git.filesystem] read does not carry " + parentGit + ": " + (read || "(none)"));
        }
        if (!write.includes(JSON.stringify(parentGit))) {
          throw new Error("[tool.git.filesystem] write does not carry " + parentGit + ": " + (write || "(none)"));
        }
        return "parent .git granted for read and write: " + parentGit;
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    },
  },
  {
    id: "render-refuses-a-git-dir-that-is-not-there",
    title: "A path in git-dirs that does not exist is refused, not rendered",
    why:
      "Box drops a grant whose path is absent when the run starts. A typo in git-dirs would otherwise " +
      "produce a profile that resolves and a worktree that still cannot find its parent repository.",
    kind: "render",
    run() {
      const scratch = mkdtempSync(join(os.tmpdir(), "pi-box-profile-gitdirs-missing-"));
      try {
        const home = join(scratch, "home");
        mkdirSync(join(home, ".config", "pi-box-profile"), { recursive: true });
        writeFileSync(join(home, ".config", "pi-box-profile", "git-dirs"), join(scratch, "nowhere", ".git") + "\n");
        let message = "";
        try {
          renderProfile({ home, identity: SHAPE_ONLY_IDENTITY });
        } catch (error) {
          message = error.message;
        }
        if (!/not an existing directory/.test(message)) {
          throw new Error("a missing git-dirs entry rendered without a refusal; message was: " + (message || "(none)"));
        }
        return "a missing path is refused by name";
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    },
  },
  {
    id: "render-tells-the-agent-its-tools-are-shell-tools",
    title: "agent-args appends a system note that node/gh/git are shell tools, and that gh reaches the GitHub API",
    why:
      "Measured from a real boxed session: an agent ran `command -v gh` (nothing on PATH) and reported the " +
      "GH CLI as not installed, and read the gateway's `403 blocked by egress control` on a plain request to " +
      "api.github.com as the host being unreachable - while `gh` itself works (it sends the placeholder the " +
      "route substitutes). The note tells pi once, in the system prompt, instead of failing per session.",
    kind: "render",
    run() {
      const text = renderProfile({ home: process.env.HOME, identity: SHAPE_ONLY_IDENTITY });
      const line = /^agent-args\s*=\s*\[(.*)\]/m.exec(text)?.[1] ?? "";
      for (const needle of ["--append-system-prompt", "shell tools", "command -v", "api.github.com"]) {
        if (!line.includes(needle)) {
          throw new Error("agent-args carries no box notes (" + needle + " missing): " + (line || "(none)"));
        }
      }
      return "box notes appended to the system prompt via agent-args";
    },
  },
];
checks.push(
  {
    id: "render-carries-the-box-web-search-route-and-extension",
    title: "The rendered profile routes Brave Search with a keychain secret, and copies the search extension in",
    why:
      "Measured in a box: with the route, the process gets a placeholder in BRAVE_SEARCH_TOKEN and a request to " +
      "api.search.brave.com with X-Subscription-Token: <placeholder> answers HTTP 200 — the gateway swaps in the " +
      "keychain value, so the real key never enters the box. Without the route the request is `403 blocked by " +
      "egress control`; without the storage row pi inside the box has no search tool at all.",
    kind: "render",
    run() {
      const text = renderProfile({ home: process.env.HOME, identity: SHAPE_ONLY_IDENTITY });
      const has = (needle, what) => {
        if (!text.includes(needle)) throw new Error("the rendered profile has no " + what + " (" + needle + ")");
      };
      has("[egress.brave]", "Brave Search route");
      has('destinations = ["api.search.brave.com"]', "api.search.brave.com destination");
      has('ref = "keychain://brave-search"', "keychain secret ref for Brave");
      has('env = "BRAVE_SEARCH_TOKEN"', "placeholder env var");
      has('header = "X-Subscription-Token"', "placeholder header");
      has('target = "pi/extensions/brave-search.ts"', "storage row for the extension");
      return "Brave route with keychain secret and the extension row are rendered";
    },
  },
);
checks.push(
  {
    id: "render-syncs-the-host-model-catalog-into-the-box",
    title: "The rendered profile copies the host's models-store.json into the box's agent directory",
    why:
      "Measured: @box/pi sets PI_OFFLINE=1 and pi builds its model runtime with modelNetworkEnabled = " +
      "process.env.PI_OFFLINE === undefined, so a boxed pi never fetches the pi.dev model catalogs. The host " +
      "cache held 528 openrouter models; the box showed far fewer. The cache is metadata only (no keys).",
    kind: "render",
    run() {
      const text = renderProfile({ home: process.env.HOME, identity: SHAPE_ONLY_IDENTITY });
      if (!text.includes('target = "pi/models-store.json"')) {
        throw new Error("the rendered profile has no storage row for pi/models-store.json");
      }
      if (!/source = "\$\{\{ home \}\}\/\.pi\/agent\/models-store\.json"/.test(text)) {
        throw new Error("the models-store.json row does not read the host cache");
      }
      return "host models-store.json synced into pi/models-store.json";
    },
  },
);
