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
 *   node bin/render.mjs --no-model          render without a --model argument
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
 * What a boxed pi is told about the tools it has, appended to its system prompt.
 *
 * Two false negatives an agent produced in real sessions, both measured on box 0.4.1 with this
 * profile: it ran `command -v gh` (and `command -v node`) and reported the tool as not installed,
 * because the shell resolves these programs by name from the profile's tool tables and they are NOT
 * on PATH; and it concluded that api.github.com is unreachable because a plain curl/node request
 * answered `403 blocked by egress control`, while `gh` itself succeeds (the route substitutes the
 * credential for the placeholder `gh` sends).
 */
export const BOX_NOTES =
  "Box session notes: node, npm, npx, git, gh and pi are shell tools the Strands shell resolves by " +
  "name from the profile's tool tables - run them directly (`gh --version`). `command -v <name>` finds " +
  "nothing because they are not on PATH. Use `gh` for GitHub API calls: a request to api.github.com " +
  "from plain curl or node is refused with `403 blocked by egress control`, because the route replaces " +
  "the credential placeholder that `gh` sends. SSH to github.com is denied by design; git works over HTTPS.";

/**
 * The `agent-args` line.
 *
 * `agent-args` APPENDS to the args the pack compiled, and `box run <profile> -- ...` appends after
 * that too, so a model named here is a default the operator can still override on the command line.
 * Naming no model is legitimate - pi then takes the first in models.json - and is why `--no-model`
 * exists rather than being unreachable; the notes argument is always there.
 */
function modelLine(model) {
  if (model !== undefined && !/^[A-Za-z0-9._-]+\/[^"\n]+$/.test(model)) {
    throw new Error(
      "refusing a model " + JSON.stringify(model) + ': name it as "provider/model", because it ' +
        "becomes a quoted TOML string in agent-args",
    );
  }
  const args = [
    ...(model === undefined ? [] : ["--model", model]),
    "--append-system-prompt",
    BOX_NOTES,
  ];
  return "agent-args = [" + args.map((arg) => JSON.stringify(arg)).join(", ") + "]";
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
 * The identity a boxed commit is authored with: the AGENT's, read from the agent tree's own gitconfig.
 *
 * Not the ambient `git config --global`, which was the first version and was wrong in a way that
 * matters. Benign part: in a terminal whose `GIT_CONFIG_GLOBAL` is not set, that reads `~/.gitconfig`,
 * the HUMAN's file, so a box authored commits as the human - measured, a session reported
 *
 *   Sven Fillinger <sven.fillinger@qbic.uni-tuebingen.de>
 *
 * where the agent tree says `sven1103-agent`. That would have put the operator's work address on every
 * boxed commit, silently, and the whole point of an agent identity (ADR-0010) is that the box cannot
 * act as the human.
 *
 * So the file is named explicitly and `--file` reads it, because `--global` follows whichever
 * GIT_CONFIG_GLOBAL happens to be set in the shell that ran this - ambient state, which is exactly what
 * a renderer must not depend on. The path follows `docs/AGENT-SETUP.md`: `~/.agent` is the agent root
 * when it carries one of its marker files, and `PI_CENTRAL_AGENT_ROOT` overrides it for a tree kept
 * somewhere else.
 *
 * An EMPTY identity is refused rather than defaulted. A fallback (the pack's `Box Workload`, or the
 * human's name) is a valid commit by the wrong author, and nothing reports it - which is how this
 * survived four earlier attempts at the problem.
 */
export function gitIdentity(env = process.env) {
  const agents = [
    env.PI_CENTRAL_AGENT_ROOT,
    join(env.HOME ?? "", ".agent"),
  ].filter((candidate) => typeof candidate === "string" && candidate !== "");

  for (const root of agents) {
    const gitconfig = join(root, "gitconfig");
    let exists;
    try {
      exists = statSync(gitconfig).isFile();
    } catch {
      continue;
    }
    if (!exists) continue;
    // The marker files that make a directory an agent tree rather than a stray folder.
    const isTree = ["agent.keychain-db", "gitconfig", "gh", "ssh"].some((marker) => {
      try {
        statSync(join(root, marker));
        return true;
      } catch {
        return false;
      }
    });
    if (!isTree) continue;
    const read = (key) => readConfigValue(gitconfig, key, env);
    const name = read("user.name");
    const email = read("user.email");
    if (name === "" || email === "") {
      throw new Error(
        "the agent gitconfig " + gitconfig + " names no user.name or user.email. A boxed commit would then " +
          "fall back to the pack's `Box Workload` or to the human's identity, and nothing would report it. " +
          "Add a [user] section there; see docs/AGENT-SETUP.md.",
      );
    }
    return { name, email, source: gitconfig };
  }

  throw new Error(
    "no agent gitconfig found. Looked for " + agents.map((root) => join(root, "gitconfig")).join(" and ") +
      ". A box authored by nobody, or by the human, is worse than one that will not start - see " +
      "docs/AGENT-SETUP.md, or set PI_CENTRAL_AGENT_ROOT.",
  );
}

/**
 * The identity a SHAPE-ONLY render substitutes, for a machine with no agent tree.
 *
 * Kept here rather than in the checks so a caller has one definition, and marked in both fields so it
 * cannot pass for an operator: `shape-only.invalid` is a reserved TLD, and the name says what it is. A
 * profile rendered with this is not installable, and no check may assert on the ellipsis being an
 * identity.
 */
export const SHAPE_ONLY_IDENTITY = Object.freeze({
  name: "shape-only render",
  email: "shape-only@shape-only.invalid",
  source: "(shape-only stand-in, no agent tree)",
});

/** One value out of a gitconfig file, read with `--file` so no ambient global config is consulted. */
function readConfigValue(gitconfig, key, env) {
  try {
    return execFileSync("git", ["config", "--file", gitconfig, "--get", key], {
      encoding: "utf8",
      timeout: 10_000,
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
    }).trim();
  } catch {
    return "";
  }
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
 * Where the box's signing material lives, as a path outside the box that exists before it starts.
 *
 * It CANNOT be the box's own storage, and that is measured rather than tidy: grants are resolved when a
 * run starts and storage folders are created later in the same start-up, so a grants' path is absent at
 * the moment it is judged and Box drops it -
 *
 *   dropped .../storage/<name>/default/agent/pi/signing from tool git: not on this host
 *
 * The tool then cannot read the key, and signing fails with "Couldn't load public key ...: No such file
 * or directory" - a message naming the key, not the grant. `~/.local/share` is outside the box home and
 * outside the workspace, so Box runs a program there and grants a path there; the installer writes the
 * copies.
 */
/**
 * The git config file the box uses, written beside the signing copy.
 *
 * Not `GIT_CONFIG_COUNT` entries, and that is measured: `git config --get user.name` reads those, but
 * `git config --list` OMITS command-line config entirely. So a profile that stated the identity only as
 * GIT_CONFIG_* entries produced a session that reported
 *
 *   Notably absent: user.name and user.email
 *
 * while commits were authored correctly - and every reader that asks git FOR CONFIG, such as a hook or a
 * script or `gh`, saw nothing. A real file is visible to `--list`, to `--show-origin`, and to a child
 * process that re-reads the config, which is what a config file is for.
 *
 * `GIT_CONFIG_GLOBAL` then points at this file, which is also why the box's config is no longer "none at
 * all" in a session; `GIT_CONFIG_COUNT` stays at the entries git cannot read from a file, if any.
 */
export function gitConfigPath(env = process.env) {
  return join(signingDir(env), "gitconfig");
}

export function signingDir(env = process.env) {
  return join(env.HOME ?? "", ".local", "share", "pi-box-profile", "signing");
}

/**
 * The parent repositories' git directories the git tool may READ, from a file the operator owns.
 *
 * A linked worktree keeps its metadata in the parent repository: `.git` in the worktree is a file saying
 * `gitdir: ../<parent>/.git/worktrees/<name>`. That path is outside the session's project grant - which
 * is only the worktree folder - and a profile cannot move the workspace, so git fails with "gitfile does
 * not point to a valid repository" until the parent's `.git` is granted.
 *
 * Read AND write: staging and committing from a worktree need write in the parent's .git. The cost,
 * measured: Box REFUSES a narrower write grant that lies inside the project's write grant (error B0102,
 * "the union is the wider grant"), so while a repository's `.git` is listed here a session started in
 * that repository itself or in a folder above it is refused at launch; a session started in a worktree
 * is fine. List only repositories whose worktrees you open sessions in, or use a clone instead.
 *
 * The list is a file rather than a hard-coded path because it is the OPERATOR'S machine that has the
 * repositories, and it must survive a re-install:
 *
 *   ~/.config/pi-box-profile/git-dirs    one absolute or `~/...` path per line, `#` comments
 *
 * A listed path that does not exist is refused rather than rendered: Box DROPS a grant whose path is
 * absent at start-up, so a typo would produce a profile that resolves and a worktree that still fails.
 */
export function gitDirsFile(home = homedir()) {
  return join(home, ".config", "pi-box-profile", "git-dirs");
}

export function gitWorktreeDirs(options = {}) {
  const home = options.home ?? homedir();
  const file = gitDirsFile(home);
  const entries = [];
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    entries.push({ source: file, value: line });
  }
  for (const value of options.gitDirs ?? []) entries.push({ source: "--git-dir", value });

  const dirs = [];
  for (const { source, value } of entries) {
    if (!value.startsWith("/") && !value.startsWith("~/")) {
      throw new Error(
        "refusing " + JSON.stringify(value) + " from " + source + ": name an absolute path or one starting " +
          "with ~/, because the entry is a grant in the profile and a relative path would name nothing",
      );
    }
    const path = resolve(value.startsWith("~/") ? join(home, value.slice(2)) : value);
    identityValue(path, "worktree git directory");
    let isDir = false;
    try {
      isDir = statSync(path).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) {
      throw new Error(
        source + " names " + value + ", which is not an existing directory. Box drops a grant whose path is " +
          "absent when the run starts, so the profile would resolve and the worktree would still fail - " +
          "remove the entry or point it at the parent repository's .git directory",
      );
    }
    if (!dirs.includes(path)) dirs.push(path);
  }
  return dirs;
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
  /*
   * A caller may ask for the SHAPE rather than an installable profile. `static` and `render` checks run
   * on a fresh runner with no agent tree, and they are about the template, the placeholder fill and the
   * table order - none of which is the operator's name or email. Their contract is "runs anywhere,
   * offline", and reading an identity they do not assert made that contract false: every check in both
   * kinds died at start-up on CI with "no agent gitconfig found", which is why that job was red on
   * `main` for days and no property was checked at all.
   *
   * The stand-ins are MARKED so no check can mistake them for a real identity, and `gitIdentity` still
   * refuses an absent tree for every real caller: `bin/install.sh`, `checks/prepare.mjs` (which stages a
   * profile the host checks resolve through Box) and `bin/gitconfig.mjs` all render with it.
   */
  const identity = options.identity ?? gitIdentity();
  const gitDirs = gitWorktreeDirs(options);

  const template = readFileSync(join(ROOT, "profile", "profile.toml"), "utf8");
  const rendered = template
    .replace("@@NAME@@", name)
    .replace("@@MODEL_LINE@@", modelLine(model))
    .replaceAll("@@GIT_NAME@@", identityValue(identity.name, "user.name"))
    .replaceAll("@@GIT_EMAIL@@", identityValue(identity.email, "user.email"))
    .replaceAll(
      "@@GIT_READ_PATHS@@",
      [signingDir(options.env), ...gitDirs].map((path) => JSON.stringify(path)).join(", "),
    )
    .replaceAll(
      "@@GIT_WRITE_LINE@@",
      gitDirs.length === 0
        ? "# No parent repository is configured for worktrees; add paths to ~/.config/pi-box-profile/git-dirs."
        : "write = [" + gitDirs.map((path) => JSON.stringify(path)).join(", ") + "]",
    )
    .replaceAll("@@GIT_CONFIG_FILE@@", identityValue(gitConfigPath(options.env), "git config file"))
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
    else if (argument === "--git-dir") (options.gitDirs ??= []).push(argv[++index]);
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
        "usage: node bin/render.mjs [--model provider/model] [--no-model] [--name N] [--projection DIR] [--git-dir DIR]…\n",
      );
    } else {
      process.stdout.write(renderProfile(options));
    }
  } catch (error) {
    process.stderr.write("render: " + error.message + "\n");
    process.exit(1);
  }
}
