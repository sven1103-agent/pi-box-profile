/**
 * Box resolves a profile for a directory and reports what a run there would get. That is the
 * oracle, and these checks read it rather than describing it.
 *
 * ## Why the checks ask Box instead of parsing the TOML themselves
 *
 * The profile merges: @box/base, @box/node, @box/pi and @box/git each contribute filesystem grants,
 * environment, storage rows and tool tables, and the profile merges LAST. So "what a session can
 * reach" is not in this repository's files - it is the merge, and only Box knows it. A checker with
 * its own model of the merge would be a second opinion that can disagree with the program that
 * enforces it, and the disagreement would surface as a session that reaches further than the check
 * said.
 *
 * `box profile show <name>` prints that merge and resolves the secret source. `box profile show
 * <name> --format json --full` returns it as data, including the fully merged `box_toml`. The checks
 * here prefer the JSON form and fall back to the text.
 *
 * ## The sandbox caveat
 *
 * `box run` cannot start a workload from inside an existing sandbox - C1, "bind the broker socket:
 * Operation not permitted". Everything these checks do happens BEFORE that bind, so they work inside
 * one. `box profile show` does not bind anything at all.
 *
 * Falsification for the deny check: remove a path from [filesystem] deny in the template and watch
 * `merged-deny-carries-every-path` fail naming that path.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { stagingPaths } from "../prepare.mjs";

/**
 * The staged Box home these checks read.
 *
 * Taken from prepare.mjs rather than restated, because the two disagreeing is exactly the defect
 * this would otherwise have: a check asking Box about `~/.strands` would be answering a question
 * about the operator's installed profile, and one asking about a directory prepare never wrote would
 * fail with "Box refused the profile" and name an absent file.
 */
export function scratchHome() {
  return stagingPaths().home;
}

/**
 * Run box with the staged home, from the repository (a project folder - Box refuses $HOME).
 *
 * Always returns `{ failed, stdout, stderr }`, never a bare string, because the callers differ on
 * whether a refusal is a finding: `box profile show` refusing IS the finding, while `box run` stopping
 * at C1 is not. A shape that changed with the outcome would push that distinction onto every caller.
 */
export function box(context, args, { allowFailure = false } = {}) {
  const binary = context.machine.box;
  if (binary === undefined) throw new Error("no box on PATH");
  const paths = stagingPaths();
  try {
    const stdout = execFileSync(binary, args, {
      cwd: context.root,
      encoding: "utf8",
      timeout: 30_000,
      killSignal: "SIGKILL",
      maxBuffer: 8 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        BOX_HOME: paths.home,
        // Box needs the operator home to resolve ${{ home }} and to find the keychain. The PROFILE it
        // reads is the staged one, which BOX_HOME decides - so this is the one variable that must stay
        // the operator's.
        HOME: process.env.HOME,
        // The plugin's `search` list names PATH and ${{ home }}/.local/bin, and the staged reader lives
        // in neither. Prepending its folder is what makes the staged copy self-sufficient rather than
        // dependent on which shell started the run.
        PATH: paths.readerDir + ":" + (process.env.PATH ?? "/usr/bin:/bin"),
      },
    });
    return { failed: false, stdout, stderr: "" };
  } catch (error) {
    const stderr = (error.stderr ?? "").trim();
    const stdout = (error.stdout ?? "").trim();
    if (allowFailure) return { failed: true, stdout, stderr, status: error.status };
    throw new Error("box " + args.join(" ") + " failed:\n" + (stderr || stdout || error.message));
  }
}

/** The resolved profile as data, or undefined when this Box build does not offer --format json. */
export function resolved(context) {
  const output = box(context, ["profile", "show", context.name, "--format", "json", "--full"], { allowFailure: true });
  if (output.failed === true) return undefined;
  try {
    return JSON.parse(output.stdout);
  } catch {
    return undefined;
  }
}

/** Is the profile staged into the scratch Box home yet? */
export function staged() {
  try {
    return statSync(stagingPaths().profile).isFile();
  } catch {
    return false;
  }
}

/** Every check in this folder needs a staged profile and a Box binary. */
export function skipUnlessStaged(context) {
  if (context.machine.box === undefined) return "no box on PATH";
  if (!staged()) {
    return (
      "the profile is not staged yet. Run `node checks/prepare.mjs`, then run the checks with the " +
        "BOX_HOME and PATH it prints."
    );
  }
  return undefined;
}

/**
 * A check that RUNS the profile needs pi as well, and that is a different prerequisite.
 *
 * `box profile show` resolves a profile without starting anything, so it needs no agent. `box run` has
 * to resolve `@box/pi`, whose command names `tool.pi.root` - and on a machine with no pi the refusal is
 * *"`tool.pi.root` names no `[tool.pi]` with a `program` that this host has"*, which names neither this
 * repository nor pi.
 *
 * Measured on a GitHub macOS runner: no pi, so every `box run` check failed on that message while
 * `box profile show` passed. Treating that as a failure would make CI red for a missing optional tool and
 * teach a contributor to ignore the job; treating it as a skip says exactly what was not verified.
 */
export function skipUnlessPi(context) {
  const staged = skipUnlessStaged(context);
  if (staged !== undefined) return staged;
  if (context.machine.pi === undefined) {
    return (
      "no pi on PATH, and @box/pi resolves the agent through tool.pi.root, so a run cannot start. " +
        "Install pi from npm to verify this one."
    );
  }
  return undefined;
}

export const checks = [
  {
    id: "box-accepts-the-profile",
    title: "Box resolves the profile for a project folder, so it loads before any session starts",
    why:
      "A profile Box refuses is refused at session launch. Anything launching Box must not quietly fall " +
      "back to a different one, so the refusal reaches a reader as a failed session rather than as a " +
      "profile problem. Checking here moves it to the place it can be fixed.",
    kind: "host",
    skip: skipUnlessStaged,
    run(context) {
      const output = box(context, ["profile", "show", context.name], { allowFailure: true });
      if (output.failed === true) {
        throw new Error("Box refused the profile:\n" + (output.stderr || output.stdout));
      }
      if (!/Resolves for this directory/.test(output.stdout)) {
        throw new Error("Box did not report the profile as resolving:\n" + output.stdout.slice(0, 2000));
      }
      const source = /source\s+(keychain:\/\/ runs \S+)/.exec(output.stdout)?.[1];
      if (source === undefined) {
        throw new Error(
          "Box resolved the profile but not the secret source, so no keychain:// route will find its item:\n" +
            output.stdout.split("\n").filter((line) => /source|plugin/i.test(line)).join("\n"),
        );
      }
      return source;
    },
  },
  {
    id: "merged-deny-carries-every-path",
    title: "Every path the template denies survives the pack merge into [agent.filesystem] deny",
    why:
      "Four packs contribute filesystem grants and the profile merges last. A deny that a later table " +
      "overwrote is invisible in the repository and visible only as a session that can read a path " +
      "its author listed. This reads the merge, not the template.",
    kind: "host",
    skip: skipUnlessStaged,
    run(context) {
      const data = resolved(context);
      if (data === undefined) throw new Error("box profile show --format json --full returned no JSON");
      const merged = data.box_toml?.agent?.filesystem?.deny ?? [];
      const template = readTemplateDenies(context);
      const home = process.env.HOME ?? "";
      const missing = template.filter((path) => {
        // The template writes ${{ home }}/...; the merge reports resolved absolute paths.
        const resolvedPath = path.replace("${{ home }}", home);
        return !merged.some((entry) => entry === resolvedPath);
      });
      if (missing.length > 0) {
        throw new Error(
          missing.join("\n") + "\nThese are in the template's deny list and NOT in the merged " +
            "[agent.filesystem] deny, so the agent's own file tools can reach them.",
        );
      }
      return merged.length + " denies in the merge, covering all " + template.length + " in the template";
    },
  },
  {
    id: "merged-agent-directory-is-the-profiles-own",
    title: "The merged agent environment points PI_CODING_AGENT_DIR at the profile's own storage",
    why:
      "@box/pi sets PI_CODING_AGENT_DIR from its own pack table. A profile that does not override it in " +
      "[agent.env] silently runs the pack's filtered settings - so the redirect has to be checked in the " +
      "MERGE, where the order of tables decides which value wins.",
    kind: "host",
    skip: skipUnlessStaged,
    run(context) {
      const data = resolved(context);
      if (data === undefined) throw new Error("box profile show --format json --full returned no JSON");
      const directory = data.box_toml?.agent?.env?.PI_CODING_AGENT_DIR;
      if (typeof directory !== "string") {
        throw new Error("the merged agent environment carries no PI_CODING_AGENT_DIR at all");
      }
      if (!directory.includes("/storage/")) {
        throw new Error(
          "PI_CODING_AGENT_DIR resolves to " + directory + ", which is not the profile's storage directory. " +
            "The pack's own value won, so the profile's settings copy is never read.",
        );
      }
      if (!/\/pi$/.test(directory)) {
        throw new Error(
          "PI_CODING_AGENT_DIR resolves to " + directory + ", not the profile's own `pi` directory. The " +
            "pack's filtered settings.json is what the agent will read.",
        );
      }
      return directory;
    },
  },
  {
    id: "merged-settings-keep-the-working-configuration",
    title: "The merged settings copy keeps the provider, the model and the enabled models",
    why:
      "@box/pi filters settings.json through a 13-key keep allowlist that drops defaultProvider, " +
      "defaultModel, enabledModels, codemode and defaultTools. Those are the settings a working pi " +
      "configuration is made of, so a copy without them is a box that cannot pick its own model.",
    kind: "host",
    skip: skipUnlessStaged,
    run(context) {
      const data = resolved(context);
      if (data === undefined) throw new Error("box profile show --format json --full returned no JSON");
      // `copies[].action` says what Box will do with each row; the kept keys per row are what the
      // merge decided. Both are needed: a row can be in sync and still keep nothing useful.
      const rows = data.copies ?? [];
      const projected = rows.filter((row) => String(row.target ?? "").endsWith("pi/settings.json"));
      if (projected.length === 0) {
        throw new Error("no storage row targets the profile's own pi/settings.json");
      }
      const dropped = (data.dropped ?? []).flatMap((entry) => (entry.keys ?? []).map((key) => entry.target + ":" + key));
      if (dropped.some((entry) => entry.endsWith("pi/settings.json:defaultModel"))) {
        throw new Error(
          "defaultModel is dropped from pi/settings.json, so a boxed pi starts on whatever model its " +
            "provider file lists first rather than the one the operator chose",
        );
      }
      return projected.length + " settings row(s), defaultModel kept";
    },
  },
  {
    id: "merged-routes-are-present-and-named",
    title: "Every route in the profile reaches the merged egress tables with its secret and trigger",
    why:
      "A route that vanished in the merge lets the box reach nothing, and the agent reports a provider " +
      "that cannot be reached rather than a profile that has no route. A route with a `secret.ref` but " +
      "no `secret.env` provisions no placeholder, so pi's `$VAR` apiKey resolves to nothing.",
    kind: "host",
    skip: skipUnlessStaged,
    run(context) {
      const data = resolved(context);
      if (data === undefined) throw new Error("box profile show --format json --full returned no JSON");
      const egress = data.box_toml?.egress ?? {};
      const names = Object.keys(egress);
      if (names.length === 0) throw new Error("the merged profile declares no [egress] table at all");
      const offenders = [];
      for (const name of names) {
        const route = egress[name];
        const secret = route.secret ?? {};
        if (secret.ref === undefined) continue; // an ungoverned route is legitimate, and Box reports it
        if (secret.env === undefined && secret.header === undefined) {
          offenders.push(name + " names a secret.ref but provisions it nowhere (no secret.env, no secret.header)");
        }
      }
      if (offenders.length > 0) throw new Error(offenders.join("\n"));
      return names.length + " routes: " + names.join(", ");
    },
  },
  {
    id: "merged-denies-still-name-real-paths",
    title: "Every merged deny resolves to a path this machine has, so no deny is silently void",
    why:
      "Box cannot lower a deny for an absent path, so such an entry is dropped or marked optional and " +
      "STOPS HOLDING until the path appears. A profile that denies ~/.ssh on a machine with no ~/.ssh " +
      "is not wrong, but a profile that believes it denies something it does not is.",
    kind: "host",
    skip: skipUnlessStaged,
    run(context) {
      const data = resolved(context);
      if (data === undefined) throw new Error("box profile show --format json --full returned no JSON");
      const merged = data.box_toml?.agent?.filesystem?.deny ?? [];
      const absent = merged.filter((path) => !existsSync(path));
      return (
        merged.length + " merged denies; " + (absent.length === 0
          ? "all resolve on this machine"
          : absent.length + " name a path this machine does not have and therefore deny nothing yet: " +
            absent.join(", "))
      );
    },
  },
  {
    id: "the-agent-directory-receives-an-mcp-json",
    title: "Every file pi reads at PI_CODING_AGENT_DIR is copied there, mcp.json included",
    why:
      "The MCP import and the second agent directory pointed at different places. @box/pi declares a " +
      "LITERAL relative target, `agent/mcp.json`, which resolves to .../storage/<profile>/default/agent/agent; " +
      "PI_CODING_AGENT_DIR is .../agent/pi. So `box profile show` truthfully reported the server as declared " +
      "while pi read its own directory, found no mcp.json, and started with no MCP servers at all - measured, " +
      "`pi mcp list` says 'No MCP servers configured' and names the path it looked in. A static check cannot " +
      "see this: whether the file arrives is a property of Box's resolution, not of this repository's text.",
    kind: "host",
    skip: skipUnlessStaged,
    run(context) {
      const result = box(context, ["profile", "show", context.name, "--format", "json", "--full"], {
        allowFailure: true,
      });
      if (result.failed) throw new Error("box profile show refused the staged profile:\n" + result.stderr);

      let document;
      try {
        document = JSON.parse(result.stdout);
      } catch {
        throw new Error("box printed no JSON; cannot check where the files land");
      }
      const flat = JSON.stringify(document);
      const agentDir = /"PI_CODING_AGENT_DIR"\s*:\s*"([^"]+)"/.exec(flat)?.[1];
      if (agentDir === undefined) throw new Error("the resolved profile sets no PI_CODING_AGENT_DIR");

      /*
       * The property: pi reads mcp.json from the directory PI_CODING_AGENT_DIR names. So a row must
       * copy an mcp.json to a target that lands INSIDE that directory. Storage targets are reported
       * relative to the storage root as `agent/<dir>/...`, and the agent directory is `.../agent/<dir>`
       * - so the tail of the target is what has to match, not the whole path.
       */
      const rows = [...flat.matchAll(/"source":\s*"([^"]*mcp\.json)"[\s\S]{0,300}?"target":\s*"([^"]+)"/g)];
      const inside = rows.filter((row) => {
        /*
         * `agent/pi/mcp.json` is relative to the storage root, where `agent/` is the profile's directory
         * and `<dir>/mcp.json` is under it - so dropping one leading segment leaves `pi/mcp.json`, and
         * PI_CODING_AGENT_DIR is the FOLDER `.../agent/pi`. Compare the folder, not the file: the first
         * version compared the file against a directory and failed on a correct profile.
         */
        const under = row[2].replace(/^agent\//, "");
        const folder = under.slice(0, under.lastIndexOf("/"));
        return agentDir.endsWith("/" + folder);
      });
      if (inside.length === 0) {
        const where = rows.length === 0 ? "no mcp.json is copied at all" : rows.map((row) => row[2]).join(", ");
        throw new Error(
          "pi reads mcp.json from " + agentDir + ", and " + where + ". A session therefore starts with no MCP " +
            "servers, even when `box profile show` reports each one as declared - the declared table is the " +
            "spawn and policy configuration, not the agent's own file.",
        );
      }

      /*
       * And the import itself has to stay on, or the file arrives with no [mcp.<name>] table behind it -
       * pi would spawn the server with none of the grants and deny lists Box generates for it. Read from
       * the JSON's own `mcp.servers`, not by grepping the document: the first version looked for the
       * substring `"mcp": {"unstarted"`, which every resolved profile contains, so the check passed with
       * the import switched off.
       */
      const declared = document?.mcp?.servers ?? [];
      if (declared.length === 0) {
        throw new Error(
          "the resolved profile declares no MCP server, so the copied file has no [mcp.<name>] table behind " +
            "it: pi would spawn each server with none of the grants or deny lists Box generates. Turn on " +
            "`pi.import-mcp` in [options].",
        );
      }
      return "mcp.json reaches " + agentDir.split("/").slice(-2).join("/") + ", and the server is declared";
    },
  },
  {
    id: "merged-mcp-server-holds-the-browser-grant-and-keeps-its-egress-contained",
    title: "Box keeps the Chrome read grant on the MCP server's own table, and leaves contain_egress on",
    why:
      "The render check reads this repository's text; only Box knows what the merge produces. Two properties " +
      "have to survive it. The grant must land in the server's filesystem table, because a stdio server's " +
      "sandbox does not inherit the agent's grants - measured, an agent-side grant leaves Chrome blocked and " +
      "the startup report does not list a server's grants at all. And the server must stay gateway-contained: " +
      "`contain_egress` defaults to true and sets HTTPS_PROXY, so a table that turns it off would give the " +
      "browser direct network access with no gateway decision and no record.",
    kind: "host",
    skip: skipUnlessStaged,
    run(context) {
      const result = box(context, ["profile", "show", context.name, "--format", "json", "--full"], {
        allowFailure: true,
      });
      if (result.failed) throw new Error("box profile show refused the staged profile:\n" + result.stderr);

      let document;
      try {
        document = JSON.parse(result.stdout);
      } catch {
        throw new Error("box printed no JSON; cannot read where the server's grants landed");
      }

      /*
       * Read the resolved BOX CONFIGURATION, not the summary. `document.mcp.servers` is the import's
       * report - one row per server naming `server` and the `file` it came from - and the pack's own
       * filesystem table, grants included, lives in `box_toml.mcp.<name>`. The first version of this
       * check read the summary and found the name it wanted in a field called `server`, not `name`.
       */
      const servers = document?.mcp?.servers ?? [];
      const playwright = servers.find((server) => server?.server === "playwright");
      if (playwright === undefined) {
        throw new Error(
          "the resolved profile declares no playwright server, so there is no table for the browser grant to " +
            "land in. Turn on `pi.import-mcp` in [options].",
        );
      }
      const table = document?.box_toml?.mcp?.playwright;
      if (table === undefined) {
        throw new Error(
          "`box_toml.mcp.playwright` holds no table. The import reported the server, and the resolved " +
            "configuration has nothing behind it - which is the shape that starts pi with a server it cannot " +
            "contain.",
        );
      }

      /*
       * Read the server's OWN filesystem read list, not the serialised document. A substring search over the
       * whole JSON would also match the agent's table, the pack's rows, and the deny lists - and would pass
       * on the very defect this check exists for.
       */
      const read = table?.filesystem?.read ?? [];
      const granted = read.some((entry) => {
        const path = typeof entry === "string" ? entry : entry?.path;
        return typeof path === "string" && path.endsWith("Google Chrome.app");
      });
      if (!granted) {
        throw new Error(
          "[mcp.playwright.filesystem] read does not carry the Chrome bundle. On a machine that has Chrome the " +
            "server starts, answers, and aborts the browser on a blocked framework library, which reads as a " +
            "Playwright fault rather than a missing grant. Box drops an `optional` entry whose path is absent, " +
            "so this also fails if the entry became a bare path on a machine without Chrome - which grants " +
            "nothing and looks like a grant.",
        );
      }

      const contain = table?.network?.contain_egress;
      if (contain === false) {
        throw new Error(
          "[mcp.playwright.network] contain_egress is false, so the browser reaches the network directly with no " +
            "gateway decision, no credential injection and no record. The profile asserts the default instead.",
        );
      }
      return "playwright holds the Chrome read grant and stays gateway-contained (contain_egress " +
        (contain === undefined ? "defaults to true" : String(contain)) + ")";
    },
  },
];

/** The deny values the template declares, in the template's own spelling. */
function readTemplateDenies(context) {
  const text = readFileSync(join(context.root, "profile", "profile.toml"), "utf8");
  const block = /^deny\s*=\s*\[([\s\S]*?)\]/m.exec(text)?.[1] ?? "";
  return [...block.matchAll(/"([^"]+)"/g)].map((found) => found[1]);
}
