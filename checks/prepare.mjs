#!/usr/bin/env node
/**
 * Stage this repository's profile into a scratch Box home, so a check can ask Box about it.
 *
 * ## Why a scratch home and not ~/.strands
 *
 * The host checks answer "is THIS REPOSITORY's profile valid". Staging into the operator's own
 * ~/.strands would make them answer a different question, about a file a person owns - and would
 * let a check overwrite it, which is the one thing this repository must never do to ~/.strands.
 * BOX_HOME decides both, so a staged copy is one environment variable away.
 *
 * ## Why it is staged outside the repository, and why that is not tidiness
 *
 * Box refuses a host program that lives where a box can WRITE, and the workspace is such a place.
 * Measured on box 0.3.3, with the scratch home at `<repo>/.check-box-home`:
 *
 *   no `keychain-secret` that the box can run in the folders `[inputs.keychain.reader] search`
 *   names; passed over /<repo>/.check-box-home-bin/keychain-secret
 *   (in the workspace, which a box can write)
 *
 * So the staging root is the OS temp directory, which is neither the workspace nor the Box home. The
 * same rule is why `install.sh` puts the reader in ~/.local/bin rather than in this repository.
 *
 * ## Order, and the one thing that must be true when Box resolves
 *
 * The plugin and the projection go in before the profile. Box resolves a profile's `plugins` and its
 * storage sources while resolving the profile itself, so a profile staged first would be examined
 * with its own dependencies missing - and the refusal names the plugin rather than the ordering.
 *
 *   node checks/prepare.mjs             stage into $TMPDIR, print the three variables
 *   node checks/prepare.mjs --clean     remove the previous staging first
 *   node checks/prepare.mjs --json      machine-readable paths
 */
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderProfile } from "../bin/render.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const NAME = process.env.PI_BOX_PROFILE_NAME ?? "pi-box-profile";

/**
 * The staging root, and it must be SHORT.
 *
 * Box builds a broker socket inside its box directory and refuses a path that exceeds the platform
 * limit - measured on box 0.3.3 with the staging root under $TMPDIR on macOS:
 *
 *   error[B0122]: unsafe box directory .../r/b-.../box: its broker socket path
 *   exceeds the platform limit
 *
 * $TMPDIR on macOS is `/var/folders/<2>/<30 chars>/T/`, which leaves too little room for Box's own
 * `/r/<box-id>/box/bin/bash` suffix. `/tmp` is a symlink to `/private/tmp`, so a root there is short
 * enough on both sides of the link and no check has to reason about which spelling Box picked.
 *
 * A run that does NOT fit still proves the secrets resolved - the socket is bound after the secret
 * sources run - so this is about getting the last few centimetres of the run, not about the checks
 * that matter most.
 */
export const DEFAULT_CHECK_HOME = "/tmp/pi-box-profile-check";

export function stagingPaths(home = process.env.PI_BOX_CHECK_HOME ?? DEFAULT_CHECK_HOME) {
  return {
    home,
    profiles: join(home, "profiles"),
    profile: join(home, "profiles", NAME, "profile.toml"),
    plugins: join(home, "plugins"),
    // The projection is a SIBLING, not a child: Box refuses a storage source inside its own home
    // ("lies in the box home; box copies no file from there").
    projection: home + "-projection",
    // The reader's own folder, also outside the Box home, because ~/.local/bin is not writable from
    // every environment and Box refuses a reader inside the Box home or the workspace.
    readerDir: home + "-bin",
    reader: join(home + "-bin", "keychain-secret"),
    policy: join(home, "profiles", NAME, "policy.dw"),
  };
}

export function stage({ clean = false } = {}) {
  const paths = stagingPaths();
  if (clean) {
    for (const path of [paths.home, paths.projection, paths.readerDir]) {
      rmSync(path, { recursive: true, force: true });
    }
  }
  mkdirSync(join(paths.profiles, NAME), { recursive: true });
  mkdirSync(join(paths.plugins, "keychain"), { recursive: true });
  mkdirSync(paths.projection, { recursive: true });
  /*
   * The agent's TMPDIR. Box REFUSES a non-optional [agent.filesystem] entry whose path is absent -
   * measured on this workflow: "a grant on a path that does not exist grants nothing and says so
   * nowhere", and the run stops. So the staging creates it, exactly as bin/install.sh does.
   *
   * It is under the OPERATOR's home, not the staged one: `renderProfile` below is given
   * `process.env.HOME`, so `${{ home }}` expands to the operator's home. Creating it under
   * `paths.home` looked right and left the run refusing a path under /Users/<runner>.
   */
  mkdirSync(join(process.env.HOME, ".cache", "pi-box-profile", "tmp"), { recursive: true });
  mkdirSync(paths.readerDir, { recursive: true });

  // Plugin and reader first: Box resolves `plugins` before the profile's own tables.
  cpSync(join(ROOT, "plugin", "keychain", "plugin.toml"), join(paths.plugins, "keychain", "plugin.toml"));
  cpSync(join(ROOT, "plugin", "keychain", "keychain-secret"), join(paths.plugins, "keychain", "keychain-secret"));
  cpSync(join(ROOT, "plugin", "keychain", "keychain-secret"), paths.reader);

  cpSync(join(ROOT, "projection", "models.json"), join(paths.projection, "models.json"));
  cpSync(join(ROOT, "projection", "auth.json"), join(paths.projection, "auth.json"));
  cpSync(join(ROOT, "profile", "policy.dw"), paths.policy);

  // The renderer takes the projection directory as an argument, which is what keeps the staged
  // profile's storage sources pointing at the staged projection rather than at ~/.config.
  writeFileSync(paths.profile, renderProfile({ name: NAME, projection: paths.projection, home: process.env.HOME }));
  return paths;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const paths = stage({ clean: process.argv.includes("--clean") });
  if (process.argv.includes("--json")) {
    process.stdout.write(JSON.stringify({ boxHome: paths.home, readerDir: paths.readerDir, profile: paths.profile }, null, 2) + "\n");
  } else {
    process.stdout.write(
      [
        "staged      " + paths.profile,
        "plugin      " + join(paths.plugins, "keychain"),
        "projection  " + paths.projection,
        "reader      " + paths.reader,
        "",
        "Run the checks with:",
        "",
        "  BOX_HOME=" + paths.home + " PATH=" + paths.readerDir + ":$PATH node checks/run.mjs",
        "",
      ].join("\n"),
    );
  }
}
