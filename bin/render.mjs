#!/usr/bin/env node
/**
 * Render the profile template into a profile Box accepts.
 *
 * ## Why a renderer and not a checked-in profile
 *
 * Two facts have to be filled in per machine, and neither may be hand-edited in a file that
 * is reviewed:
 *
 *   - the model a boxed session starts on, because @box/pi DROPS defaultModel and
 *     enabledModels from the settings it copies, so a boxed pi takes the first model its
 *     provider file declares. On this machine that was a model the provider listed and did
 *     not serve, answered with `400 "Model grok-4.6 isn't included in OpenCode Go."`
 *   - the projection directory, which is `~/.config/pi-box-profile/projection` and must be
 *     absolute in the TOML. Box's own placeholders name the box's storage, not the host's
 *     config, so there is no template for it.
 *
 * Everything else is `${{ home }}/...` and renders identically on every machine.
 *
 * ## Three placeholders, and refusing to guess
 *
 * `@@NAME@@`, `@@MODEL_LINE@@`, `@@PROJECTION@@`, `@@GIT_NAME@@` and `@@GIT_EMAIL@@`. A template with an unfilled placeholder
 * left in it is a Box profile naming a literal path called `@@PROJECTION@@`, which Box
 * accepts and then copies nothing from. So every placeholder is checked after rendering, and
 * an unknown one is refused by name.
 *
 *   node bin/render.mjs                     render to stdout
 *   node bin/render.mjs --model P/M         name the model line explicitly
 *   node bin/render.mjs --no-model          render without an agent-args line
 *   node bin/render.mjs --name other        a different [profile] name
 *   node bin/render.mjs --projection DIR    a different projection directory
 */
import { execFileSync } from "node:child_process";
import { realpathSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The name the profile is installed under, and the name a launcher passes to Box. */
export const PROFILE_NAME = "pi-box-profile";

/** The model a boxed session starts on when nothing else is named. */
export const DEFAULT_MODEL = "litellm/deepseek-ai/DeepSeek-V4.1-Flash-1017";

/** Where the projection lives. Outside ~/.strands/box: Box refuses a storage source there. */
export function projectionDir(home = homedir()) {
  return join(home, ".config", "pi-box-profile", "projection");
}

/**
 * The `agent-args` line, or an empty string.
 *
 * `agent-args` APPENDS to the args the pack compiled, and `box run <profile> -- ...` appends
 * after that too, so a model named here is a default the operator can still override on the
 * command line. Naming no model is legitimate - pi then takes the first in models.json - and
 * is why `--no-model` exists rather than being unreachable.
 */
function modelLine(model) {
  if (model === undefined) return "";
  if (!/^[A-Za-z0-9._-]+\/[^"\n]+$/.test(model)) {
    throw new Error(
      "refusing a model " + JSON.stringify(model) + ': name it as "provider/model", because it ' +
        "becomes a quoted TOML string in agent-args",
    );
  }
  return "agent-args = [\"--model\", " + JSON.stringify(model) + "]";
}

/**
 * The git identity lines, read from the operator's own global git config.
 *
 * The identity goes into `[tool.git.env]` rather than a copied config file because it needs no path to
 * exist at start-up - see the long comment beside it in profile/profile.toml. The cost is that the
 * values are literal, so they are read here rather than written into the template: a hardcoded name
 * would ship one person's identity to everyone who copies this repository.
 *
 * `git config --global` is asked with the same environment a session gets - `GIT_CONFIG_NOSYSTEM=1` and
 * no `-f` - so this reads the operator's config and nothing else. A machine without a name or an email
 * renders the pack's own fallback rather than an empty string, because an empty author is a refused
 * commit rather than a wrong one.
 */
/**
 * The operator's git identity, read from their own global git config.
 *
 * The identity goes into `[tool.git] command` as `-c user.name=...`, because every other route needs
 * something to exist first: a copied config file needs a grant on a storage folder that does not exist
 * on a fresh run, a tool's own storage is dropped from a profile, and `[tool.git.env]` did not reach the
 * tool. `-c` is read from git's own argv.
 *
 * The values are read here rather than written into the template: a hardcoded name would ship one
 * person's identity to everyone who copies this repository. An empty one is refused by git, so a
 * machine with no `user.name` falls back to the pack's own values - a wrong author, which is what
 * this whole exercise was fixing, but better than a repository nobody can commit to.
 *
 * `git config --global` is asked with `GIT_CONFIG_NOSYSTEM=1`, so it reads the operator's config and
 * nothing else.
 */
export function gitIdentity(env = process.env) {
  const ask = (key) => {
    try {
      return execFileSync("git", ["config", "--global", key], {
        encoding: "utf8",
        timeout: 10_000,
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...env, GIT_CONFIG_NOSYSTEM: "1" },
      }).trim();
    } catch {
      return "";
    }
  };
  return {
    name: ask("user.name") || "Box Workload",
    email: ask("user.email") || "workload@example.invalid",
    /*
     * The git PROGRAM, resolved here for the same reason: a template holding /opt/homebrew/bin/git would
     * ship one machine's prefix, and `no-absolute-host-paths` refuses it. @box/git resolves the same
     * program from PATH, so this follows the same order - the operator's PATH, first match wins.
     */
    program: which("git", env) ?? "/usr/bin/git",
  };
}

/** The first `git` on PATH, resolved to a real path, or undefined. */
function which(program, env) {
  for (const dir of String(env.PATH ?? "/usr/bin:/bin").split(":")) {
    if (dir === "") continue;
    const candidate = join(dir, program);
    try {
      if (statSync(candidate).isFile()) return realpathSync(candidate);
    } catch {
      /* the next one */
    }
  }
  return undefined;
}

/** A git identity value as one TOML string element, refused if it would break the array. */
function identityValue(value, what) {
  if (/["\\\n]/.test(value)) {
    throw new Error(
      "refusing the git " + what + " " + JSON.stringify(value) + ": it holds a quote, backslash or newline, " +
        "and becomes a quoted TOML string inside [tool.git] command",
    );
  }
  return value;
}

/** The routes file, as text, or an empty string when the projection carries none. */
function routes() {
  try {
    return readFileSync(join(ROOT, "projection", "routes.toml"), "utf8").trimEnd();
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
}

/**
 * The policy file, with the same substitutions as the profile.
 *
 * `policy.dw` carries one zealous thing: the `shell:spawn` rule for a tool whose command the profile
 * overrides. Box generates that rule only for a command a PACK supplies, so a profile that changes git's
 * command to carry `-c user.name=...` has to write the permit itself - and the permit must name the path
 * Box resolved, which is a property of the machine. Hence the substitution rather than a literal.
 */
export function renderPolicy(options = {}) {
  const identity = gitIdentity(options.env);
  const template = readFileSync(join(ROOT, "profile", "policy.dw"), "utf8");
  const rendered = template.split("@@GIT_PROGRAM@@").join(identityValue(identity.program, "program"));
  const leftover = /@@[A-Z_]+@@/.exec(rendered);
  if (leftover !== null) throw new Error("unfilled placeholder " + leftover[0] + " in the rendered policy");
  return rendered;
}

export function renderProfile(options = {}) {
  const name = options.name ?? PROFILE_NAME;
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) {
    throw new Error(
      "refusing a profile name " + JSON.stringify(name) + ": use lowercase letters, digits and " +
        "dashes, because the name is also a directory under ~/.strands/box/profiles",
    );
  }
  const dir = resolve(options.projection ?? projectionDir(options.home));
  const model = "model" in options ? options.model : DEFAULT_MODEL;
  const identity = gitIdentity();

  const template = readFileSync(join(ROOT, "profile", "profile.toml"), "utf8");
  const rendered = template
    .replace("@@NAME@@", name)
    .replace("@@MODEL_LINE@@", modelLine(model))
    .replaceAll("@@GIT_PROGRAM@@", identityValue(identity.program, "program"))
    .replaceAll("@@GIT_NAME@@", identityValue(identity.name, "user.name"))
    .replaceAll("@@GIT_EMAIL@@", identityValue(identity.email, "user.email"))
    .replaceAll("@@PROJECTION@@", dir);

  // A placeholder left in the output is a literal path Box will accept and copy nothing from.
  const leftover = /@@[A-Z_]+@@/.exec(rendered);
  if (leftover !== null) throw new Error("unfilled placeholder " + leftover[0] + " in the rendered profile");

  const body = routes();
  return body === "" ? rendered : rendered.trimEnd() + "\n\n" + body + "\n";
}

/**
 * Parse the flags a caller actually needs. Kept tiny rather than pulling in a parser.
 *
 * `model` is always SET on the returned object, possibly to undefined, because
 * `"model" in options` is what tells renderProfile the difference between "no agent-args
 * line" and "use the default model".
 */
function parse(argv) {
  const options = { model: DEFAULT_MODEL };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--no-model") options.model = undefined;
    else if (argument === "--model") options.model = argv[++index];
    else if (argument === "--name") options.name = argv[++index];
    else if (argument === "--projection") options.projection = argv[++index];
    else if (argument === "--help" || argument === "-h") options.help = true;
    else throw new Error("unknown argument: " + argument);
  }
  return options;
}

/**
 * Is this module the program, or a library a check imported?
 *
 * NOT `process.argv[1] === fileURLToPath(import.meta.url)`, which is the obvious form and is wrong
 * whenever the two spellings of the path differ. On macOS `/tmp` is a symlink to `/private/tmp`, so
 * running `/tmp/repo/bin/render.mjs` gives `argv[1]` = `/tmp/...` while `import.meta.url` resolves to
 * `/private/tmp/...`. The comparison fails, `main` never runs, the process exits 0, and a shell
 * redirect writes an EMPTY profile - which Box then accepts, because an empty TOML document is legal.
 *
 * Measured as an empty `bin/install.sh --print`. Both sides are canonicalised instead.
 */
function isProgram() {
  const canonical = (path) => {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  };
  return process.argv[1] !== undefined && canonical(process.argv[1]) === canonical(fileURLToPath(import.meta.url));
}

if (isProgram()) {
  try {
    const options = parse(process.argv.slice(2));
    if (options.help === true) {
      process.stdout.write(
        "usage: node bin/render.mjs [--model provider/model] [--no-model] [--name N] [--projection DIR]\n",
      );
    } else {
      process.stdout.write(renderProfile(options));
    }
  } catch (error) {
    process.stderr.write("render: " + error.message + "\n");
    process.exit(1);
  }
}
