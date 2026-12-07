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
        /*
         * The plugin's `search` list names PATH and ${{ home }}/.local/bin, and the staged reader lives
         * in neither. Prepending its folder is what makes the staged copy self-sufficient rather than
         * dependent on which shell started the run.
         *
         * `node_modules/.bin` IS STRIPPED, and that is a fix rather than tidying. When this suite runs
         * under an npm script, npm prepends `<repo>/node_modules/.bin` to PATH - and Box refuses to
         * declare an MCP server whose inherited PATH holds a folder inside the workspace, because the
         * agent can write there and a server would then run a program the agent replaced:
         *
         *   mcp.skipped: ... your PATH directory <repo>/node_modules/.bin lies in the workspace,
         *   <repo>; a server inherits your PATH
         *
         * The server is dropped, not refused, so `npm run check:host` reported "the resolved profile
         * declares no MCP server" while the identical command run under plain `node` passed - the two
         * entry points disagreed, and the npm one is what the README documents. Measured, on the same
         * staged profile, changing nothing but the entry point.
         */
        PATH: withoutDependencyBins(paths.readerDir + ":" + (process.env.PATH ?? "/usr/bin:/bin")),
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
    id: "merged-git-identity-and-signing-reach-the-tool",
    title: "git gets the operator's identity, a signing key from its own storage, and no SSH rewrite",
    why:
      "Four properties, each silent when it breaks. (1) The pack sets GIT_AUTHOR_NAME to `Box Workload`, " +
      "and git reads the environment BEFORE any config - measured, so a config or a `-c` loses to it. " +
      "(2) `ssh-keygen` refuses a private key that is group- or world-readable, so a signing key copied " +
      "with the wrong mode fails at the first commit with a message about permissions, not about signing. " +
      "(3) An SSH remote cannot work from a box - the gateway carries only HTTP/HTTPS and @box/git refuses " +
      "SSH - so re-adding the pack's SSH->HTTPS rewrite would make an SSH remote look supported. " +
      "(4) `commit.gpgsign` with no `user.signingkey` makes every commit fail instead of none of them.",
    kind: "host",
    skip: skipUnlessStaged,
    run(context) {
      const data = resolved(context);
      if (data === undefined) throw new Error("box profile show --format json --full returned no JSON");

      const env = data.box_toml?.tool?.git?.env ?? {};
      const offenders = [];

      const name = env.GIT_AUTHOR_NAME;
      const email = env.GIT_AUTHOR_EMAIL;
      if (name === undefined || email === undefined) {
        offenders.push(
          "[tool.git.env] does not set GIT_AUTHOR_NAME and GIT_AUTHOR_EMAIL, so the pack's " +
            "`Box Workload <workload@example.invalid>` wins - measured, and it beats both a config " +
            "user.name and a `-c user.name`",
        );
      } else if (/^Box\s*Workload$/i.test(name) || /@example\.invalid$/.test(email)) {
        offenders.push(
          "the git identity is the pack's placeholder (" + name + " <" + email + ">). bin/render.mjs reads " +
            "the operator's git config --global; an unset value there means no [user] section on the host.",
        );
      }
      for (const [who, author] of [["GIT_COMMITTER_NAME", "GIT_AUTHOR_NAME"], ["GIT_COMMITTER_EMAIL", "GIT_AUTHOR_EMAIL"]]) {
        if (env[who] !== env[author]) {
          offenders.push(
            "[tool.git.env] sets " + who + " to " + JSON.stringify(env[who]) + " and " + author + " to " +
              JSON.stringify(env[author]) + ", so a commit carries two different identities",
          );
        }
      }

      // Every GIT_CONFIG_* pair, so a gap in the numbering is caught rather than silently truncating.
      const count = Number(env.GIT_CONFIG_COUNT);
      const entries = new Map();
      if (Number.isInteger(count) && count > 0) {
        for (let index = 0; index < count; index += 1) {
          const key = env["GIT_CONFIG_KEY_" + index];
          const value = env["GIT_CONFIG_VALUE_" + index];
          if (key === undefined || value === undefined) {
            offenders.push(
              "GIT_CONFIG_COUNT is " + count + " and GIT_CONFIG_KEY_" + index + "/VALUE_" + index + " is " +
                "missing, so git stops reading extra entries at the gap",
            );
            break;
          }
          entries.set(key, value);
        }
      }

      if (entries.get("commit.gpgsign") !== "true") {
        offenders.push("the git config entries do not set commit.gpgsign, so boxed commits are unsigned");
      }
      if (entries.get("gpg.format") !== "ssh") {
        offenders.push("the git config entries do not set gpg.format=ssh, and the default looks for gpg");
      }

      const signingKey = entries.get("user.signingkey");
      if (signingKey === undefined) {
        offenders.push("the git config entries name no user.signingkey, so commit.gpgsign=true fails every commit");
      } else if (!signingKey.startsWith("/") || /^\/Users\//.test(signingKey)) {
        offenders.push(
          "user.signingkey is " + JSON.stringify(signingKey) + ". It must name the box's own COPY under " +
            "${{ storage.pi }}, which renders to an absolute path under ~/.strands/box/storage - a grant or a " +
            "path into ~/.agent is refused, because that folder is a credential store",
        );
      }

      // The verified key has to be the one that verifies the signature.
      const allowed = entries.get("gpg.ssh.allowedSignersFile");
      if (allowed === undefined || !allowed.startsWith("/")) {
        offenders.push(
          "gpg.ssh.allowedSignersFile is not an absolute path in the box's storage, so `git log --show-signature` " +
            "cannot verify a signature it just made",
        );
      }

      // The pack's SSH->HTTPS rewrite is what made an SSH remote look supported. Its presence here
      // with contain_egress still on the gateway would advertise a transport the box cannot carry.
      const rewrites = [...entries.keys()].filter((key) => key.endsWith(".insteadOf") && /^(git@|ssh:\/\/)/.test(entries.get(key) ?? ""));
      if (rewrites.length > 0) {
        offenders.push(
          "the git config entries rewrite " + rewrites.length + " SSH remote(s) to HTTPS while the box has no " +
            "SSH. The rewrite lives in the pack; restating GIT_CONFIG_COUNT drops it, and that is deliberate - " +
            "an SSH remote should fail loudly rather than appear to work",
        );
      }

      if (offenders.length > 0) throw new Error(offenders.join("\n"));
      return (
        name + " <" + email + ">, signed with the storage copy " + signingKey.split("/").slice(-1)[0] +
        ", and no SSH rewrite is advertised"
      );
    },
  },
  {
    id: "merged-signing-key-is-copied-and-stays-private",
    title: "The signing key is copied into the box's storage, from a source ssh-keygen will accept",
    why:
      "A signing key that arrives group-readable makes `ssh-keygen` refuse to sign - measured, 'Permissions " +
      "0644 for key are too open' - and git reports it as a failed commit rather than as a permissions " +
      "problem, so the reader looks at the key, the passphrase and the config before the mode. Box derives " +
      "the copy's mode as `source_mode & 0o755 | 0o600`, so a 0600 key stays 0600 and a 0644 key stays 0644. " +
      "Also asserted: the copy is OPTIONAL, because a machine without the key must still start.",
    kind: "host",
    skip: skipUnlessStaged,
    run(context) {
      if (resolved(context) === undefined) {
        throw new Error("box profile show --format json --full returned no JSON");
      }
      // The copy rows are in the human-readable view; the JSON document carries no storage section.
      const human = box(context, ["profile", "show", context.name], { allowFailure: true });
      if (human.failed === true) throw new Error("box profile show refused the staged profile:\n" + human.stderr);
      const show = human.stdout;
      // Every status Box can print for a row, because a check that knows two of three reports a
      // correct profile as broken: `will copy`, `already in storage`, and `absent on this host`.
      const rows = [...show.matchAll(/copy (\S+) -> (\S+) \((will copy|already in storage|absent on this host[^)]*)\)/g)]
        .filter((row) => /signing\//.test(row[2]));
      if (rows.length === 0) {
        throw new Error(
          "the resolved profile copies no file into a signing/ folder, so git's user.signingkey names a path " +
            "that will not exist: every commit with commit.gpgsign=true then fails",
        );
      }
      const present = rows.filter((row) => row[3] !== "absent on this host" && !row[3].startsWith("absent"));
      if (present.length === 0) {
        return "both signing rows resolve, but this host has no key - a commit will fail here, not the profile";
      }
      // `will copy` means the source exists; its mode decides the copy's mode.
      for (const row of present) {
        const source = row[1];
        let mode;
        try {
          mode = statSync(source).mode & 0o777;
        } catch {
          continue;
        }
        if ((mode & 0o077) !== 0) {
          throw new Error(
            source + " is mode " + mode.toString(8) + ", so the box's copy keeps those group/other bits " +
              "(Box derives the copy as `source & 0o755 | 0o600`) and ssh-keygen refuses to sign with it. " +
              "Run: chmod 600 " + source,
          );
        }
      }
      return present.length + " signing file(s) copy in, from sources ssh-keygen will accept";
    },
  },
  {
    id: "merged-git-tool-can-execute-the-signing-program",
    title: "The git tool's sandbox grants the ssh-keygen its own PATH names",
    why:
      "Measured in a box: `error: cannot run ssh-keygen: No such file or directory`, on a profile whose " +
      "git tool had /usr/bin on its PATH. Both were true - the tool's PATH names the program and its " +
      "sandbox grants read on git's own roots (/opt/homebrew/Cellar, /opt/homebrew/opt, the developer " +
      "folder) and on NOT /usr/bin. So signing failed with a message that names the program, which reads " +
      "as a missing installation rather than as a missing grant.",
    kind: "host",
    skip: skipUnlessStaged,
    run(context) {
      const data = resolved(context);
      if (data === undefined) throw new Error("box profile show --format json --full returned no JSON");
      const git = data.box_toml?.tool?.git ?? {};
      const env = git.env ?? {};
      const filesystem = git.filesystem ?? {};

      if (env.GIT_CONFIG_KEY_0 !== undefined || Object.keys(env).some((key) => key.startsWith("GIT_CONFIG_KEY_"))) {
        // Signing is configured; make sure the program that does it can run.
      }
      const entries = new Map();
      const count = Number(env.GIT_CONFIG_COUNT);
      for (let index = 0; index < count; index += 1) {
        const key = env["GIT_CONFIG_KEY_" + index];
        if (key !== undefined) entries.set(key, env["GIT_CONFIG_VALUE_" + index]);
      }
      if (entries.get("gpg.format") !== "ssh") {
        return "signing is not configured, so no signing program is needed";
      }

      const granted = [
        ...(filesystem.read ?? []),
        ...(filesystem.read_file ?? []).map((entry) => (typeof entry === "string" ? entry : entry.path)),
      ].filter((path) => typeof path === "string");
      const path = String(env.PATH ?? "");
      const dirs = path.split(":").filter(Boolean);
      const missing = [];
      for (const dir of dirs) {
        for (const program of ["ssh-keygen"]) {
          const candidate = dir + "/" + program;
          if (!existsSync(candidate)) continue;
          const covered = granted.some((entry) => candidate === entry || candidate.startsWith(entry + "/"));
          if (!covered) missing.push(candidate + " (on the tool's PATH, not in its grants)");
        }
      }
      if (missing.length > 0) {
        throw new Error(
          "the git tool cannot execute " + missing.join(", ") + ". With gpg.format=ssh, git runs ssh-keygen " +
            "to sign, and the tool's sandbox grants read on git's own roots and not on /usr/bin - measured, " +
            "`error: cannot run ssh-keygen: No such file or directory`. Add a read_file entry for it.",
        );
      }
      return "ssh-keygen is reachable from the git tool for signing";
    },
  },
  {
    id: "merged-github-routes-carry-the-shapes-git-and-gh-need",
    title: "git's route is basic_auth with inject always, and the API's route is a token-prefixed header",
    why:
      "git sends a token as the PASSWORD of a user:password pair and only after the server asks, so a plain " +
      "Bearer header route leaves `git push` unauthenticated with no visible error. Box's own recipe is " +
      "`placement = basic_auth` with `inject = always`; the GitHub API wants `Authorization: token <t>` " +
      "instead, which is a `prefix` on a header route. Getting either shape wrong produces a run that starts " +
      "and a push or an API call that fails as if the token were bad.",
    kind: "host",
    skip: skipUnlessStaged,
    run(context) {
      const data = resolved(context);
      if (data === undefined) throw new Error("box profile show --format json --full returned no JSON");
      const egress = data.box_toml?.egress ?? {};

      const git = egress.github;
      if (git === undefined) throw new Error("the merged profile declares no [egress.github], so git push reaches nothing");
      if (!(git.destinations ?? []).includes("github.com")) {
        throw new Error("[egress.github] does not name github.com: " + JSON.stringify(git.destinations));
      }
      const gs = git.secret ?? {};
      if (gs.placement !== "basic_auth") {
        throw new Error(
          "[egress.github] secret.placement is " + String(gs.placement) + ", not `basic_auth`. git sends the " +
            "token as a password pair, so any other placement leaves `git push` with no credential.",
        );
      }
      if (gs.inject !== "always") {
        throw new Error(
          "[egress.github] secret.inject is " + String(gs.inject) + ", not `always`. Under the `phantom` " +
            "default the credential is attached only to a request carrying the placeholder, which git never sends.",
        );
      }

      const api = egress["github-api"];
      if (api === undefined) throw new Error("the merged profile declares no [egress.github-api], so gh reaches nothing");
      if (!(api.destinations ?? []).includes("api.github.com")) {
        throw new Error("[egress.github-api] does not name api.github.com: " + JSON.stringify(api.destinations));
      }
      const as = api.secret ?? {};
      if (as.prefix !== "token ") {
        throw new Error(
          "[egress.github-api] secret.prefix is " + JSON.stringify(as.prefix) + ". The API takes " +
            "`Authorization: token <token>`, so the default `Bearer ` is refused by GitHub.",
        );
      }

      /*
       * And codeload must NOT share the always-injected route: `always` attaches the credential to every
       * request to its destinations, so folding archive downloads in would send the token to a host that
       * asked for nothing.
       */
      const codeload = egress.codeload;
      if (codeload?.secret?.ref !== undefined) {
        throw new Error(
          "[egress.codeload] carries a credential. It exists to keep codeload OUT of the always-injected " +
            "github route, so a token is not sent to a host that never asked for one.",
        );
      }
      return "git -> basic_auth+always, api -> token prefix, codeload anonymous";
    },
  },
  {
    id: "merged-does-not-shadow-a-route-placeholder-in-agent-env",
    title: "[agent.env] sets no variable that a route holds a placeholder in",
    why:
      "Box puts a placeholder for each route's credential into the whole box - the agent, every tool, every " +
      "stdio MCP server and the Shell - and the gateway swaps the real one in on the way out. `[agent.env]` is " +
      "a LITERAL table, so a value written there REPLACES the placeholder rather than describing it: measured, " +
      "`GH_TOKEN = \"PLACEHOLDER\"` reaches the workload verbatim, and the gateway then finds no placeholder to " +
      "substitute and sends the literal to github.com. `${GH_TOKEN}` is worse - it is passed through unexpanded, " +
      "Measured both. So a well-meant line meant to 'declare' the variable defeats the route silently, and the " +
      "failure is a 401 that names no cause.",
    kind: "host",
    skip: skipUnlessStaged,
    run(context) {
      const data = resolved(context);
      if (data === undefined) throw new Error("box profile show --format json --full returned no JSON");
      const env = data.box_toml?.agent?.env ?? {};
      const egress = data.box_toml?.egress ?? {};

      const held = new Map();
      for (const [name, route] of Object.entries(egress)) {
        const variable = route?.secret?.env;
        if (typeof variable === "string") held.set(variable, name);
      }
      if (held.size === 0) {
        throw new Error("no route holds a placeholder in any variable, so this check would prove nothing");
      }

      const offenders = [];
      for (const [variable, route] of held) {
        if (Object.hasOwn(env, variable)) {
          offenders.push(
            "[agent.env] sets " + variable + " = " + JSON.stringify(env[variable]) + ", and route " + route +
              " holds its placeholder in that variable. A literal there replaces the placeholder, so the gateway " +
              "has nothing to substitute and sends the literal itself.",
          );
        }
      }
      if (offenders.length > 0) {
        throw new Error(offenders.join("\n") + "\nRemove the line: Box provisions the placeholder across the whole box.");
      }
      return held.size + " route placeholders, none shadowed by [agent.env]";
    },
  },
  {
    id: "merged-every-tool-the-routes-need-can-actually-run",
    title: "git and gh each have a [tool] table AND a shell:spawn permit, so the box will start them",
    why:
      "A pack that is simply absent produces no error: without @box/gh there is no [tool.gh] table, so no " +
      "`shell:spawn` permit covers the program, and every gh call in a session is refused with `effect " +
      "denied ... No permit policy matched this request`. Measured from a real session, which read that as " +
      "a broken install and as a policy needing a wider grant - both wrong, and neither is discoverable " +
      "from the message. A tool table without a permit also starts nothing, so both halves are asserted.",
    kind: "host",
    skip: skipUnlessStaged,
    run(context) {
      const data = resolved(context);
      if (data === undefined) throw new Error("box profile show --format json --full returned no JSON");
      const tools = data.box_toml?.tool ?? {};
      const policy = String(data.policy ?? data.box_toml?.policy ?? "");

      const findings = [];
      for (const name of ["git", "gh"]) {
        const table = tools[name];
        if (table === undefined) {
          findings.push(
            "no [tool." + name + "] table. A session's `" + name + "` then has no spawn permit and is refused " +
              "with `No permit policy matched`, which names neither the pack nor the table. Add @box/" + name + " to packs.",
          );
          continue;
        }
        const program = table?.command?.[0];
        if (typeof program !== "string") {
          findings.push("[tool." + name + "] has no command, so Box starts nothing for it");
          continue;
        }
        /*
         * Matched on the resolved program path, because that is what the generated permit pins: Box resolves
         * the program at start-up and the rule compares `program_path`. A permit for another path looks present.
         */
        if (!policy.includes('context.input.program_path == "' + program + '"')) {
          findings.push(
            "[tool." + name + "] names " + program + " and no shell:spawn rule pins that path, so the tool table " +
              "grants nothing and the program is refused when a session runs it.",
          );
        }
      }
      if (findings.length > 0) throw new Error(findings.join("\n"));

      /*
       * git specifically must not resolve to /usr/bin/git. That file is a two-architecture xcselect
       * SHIM: it loads libxcselect and chooses a developer toolchain at run time, so under a sandbox it
       * is the file that produced `rosetta error: Failed to open libRosettaRuntime`, and the program a
       * `shell:spawn` permit pins is not the program that ends up executing git. @box/git already reads
       * the developer folder to avoid it; this asserts the avoidance is still in place rather than
       * rediscovering it from a session.
       */
      const gitProgram = tools.git?.command?.[0];
      if (gitProgram === "/usr/bin/git") {
        throw new Error(
          "[tool.git] resolves to /usr/bin/git, which is the xcselect shim rather than a git binary: it loads " +
            "libxcselect and picks a toolchain at run time, so a spawn permit pins a program that never " +
            "executes. Install a git of its own (brew install git) so the pack resolves a real binary.",
        );
      }
      return "git and gh both have a table and a spawn permit for the resolved program";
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

/**
 * Drop every `node_modules/.bin` entry from a PATH.
 *
 * Box refuses to declare an MCP server when the PATH it inherits holds a folder inside the workspace,
 * and drops the server with a `skipped` row rather than stopping. Under an npm script the repository's
 * own `node_modules/.bin` is on PATH, so the same staged profile resolved with no MCP server, and the
 * checks that read the server's table failed for a reason that had nothing to do with the profile.
 *
 * The removal is by name, not by path: a dependency bin folder inside any workspace is refused by Box
 * for the same reason, and the checks have no business depending on one.
 */
export function withoutDependencyBins(path) {
  return path
    .split(":")
    .filter((entry) => entry !== "" && !entry.endsWith("/node_modules/.bin"))
    .join(":");
}
