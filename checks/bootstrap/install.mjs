/**
 * The install paths, run for real.
 *
 * Every other kind tests the profile, or the renderer, or Box's opinion of the two. None of them
 * runs the thing a reader actually types. That gap had a specific shape: `bin/install.sh` reads
 * `profile/`, `plugin/` and `projection/` from `$REPO`, so running it through a symlink, from
 * another directory, or piped into `sh` decides whether it writes a profile at all - and the
 * suite was green either way, because it never invoked it.
 *
 * So these checks run the installer into a throwaway `HOME` and assert what landed. The
 * temporary home is what makes them safe to run on any machine: nothing under the real `~` is
 * read or written, and a check that needs a keychain asks for one explicitly rather than picking
 * up whatever the developer has in `~/.agent`.
 *
 * The `curl | sh` path is checked the same way, from the local tree via `file://` rather than
 * against GitHub: a check that needs the network is a check that fails on a plane, and what has
 * to hold is not "GitHub is up" but "the bootstrapper hands `install.sh` a tree it can use".
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

/**
 * A throwaway HOME, removed by the caller.
 *
 * It carries an AGENT TREE from the start. `bin/install.sh` renders the installable profile, which reads
 * the operator's git identity and refuses without one - correctly, because a placeholder identity is a
 * valid commit by the wrong author. The check's subject is the five locations an install writes, not the
 * identity, so the tree is a fixture with a reserved `.invalid` address rather than a real person's.
 */
function freshHome() {
  const home = mkdtempSync(join(tmpdir(), "pi-box-home-"));
  mkdirSync(join(home, ".agent"), { recursive: true });
  writeFileSync(
    join(home, ".agent", "gitconfig"),
    "[user]\n\tname = bootstrap fixture\n\temail = bootstrap-fixture@install-check.invalid\n",
  );
  return home;
}

/**
 * Run the installer with `HOME` pointed at a scratch directory.
 *
 * `env` is REPLACED rather than extended for HOME, and PATH is kept because the installer checks for
 * `pi` there. Everything else is inherited so a developer's `PI_BOX_KEYCHAIN` reaches the check
 * under test - which is how the keychain checks below are pointed at a fixture instead of the real
 * one.
 */
function install({ root, home, args = [], cwd, script = "bin/install.sh" }) {
  // `script` may be absolute (the symlink check passes one), and join() would prefix root onto it.
  const path = isAbsolute(script) ? script : join(root, script);
  const command = path.endsWith(".sh") ? "sh" : "node";
  const argv = [path, ...args];
  try {
    const stdout = execFileSync(command, argv, {
      cwd: cwd ?? root,
      env: { ...process.env, HOME: home },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120_000,
    });
    return { ok: true, stdout };
  } catch (error) {
    return { ok: false, stdout: String(error.stdout ?? ""), stderr: String(error.stderr ?? error.message) };
  }
}

/** The four places an install writes, as paths under a home. */
function installedPaths(home, name = "pi-box-profile") {
  return {
    profile: join(home, ".strands", "box", "profiles", name, "profile.toml"),
    policy: join(home, ".strands", "box", "profiles", name, "policy.dw"),
    plugin: join(home, ".strands", "box", "plugins", "keychain", "plugin.toml"),
    pluginReader: join(home, ".strands", "box", "plugins", "keychain", "keychain-secret"),
    reader: join(home, ".local", "bin", "keychain-secret"),
    models: join(home, ".config", "pi-box-profile", "projection", "models.json"),
    auth: join(home, ".config", "pi-box-profile", "projection", "auth.json"),
  };
}

const ALL_FILES = [
  "profile", "policy", "plugin", "pluginReader", "reader", "models", "auth",
];

export const checks = [
  {
    id: "install-writes-all-four-locations",
    title: "An install into a clean home writes the profile, the plugin, the reader and the projection",
    why:
      "This is the only check that runs what a reader types. A renderer change that stopped producing a " +
      "key, a `cp` pointing at a moved file, or a `mkdir` dropped for a directory that did not exist yet " +
      "would all leave the rest of the suite green - every other kind reads the repository, and the " +
      "repository is what was already correct.",
    kind: "bootstrap",
    skip: ({ machine: m }) => (m.security === undefined ? "not macOS, and install.sh refuses a non-Darwin host by design" : undefined),
    run({ root }) {
      const home = freshHome();
      try {
        const result = install({ root, home, args: ["--no-verify"] });
        if (!result.ok) throw new Error("install.sh failed:\n" + (result.stderr || result.stdout));
        const paths = installedPaths(home);
        const missing = ALL_FILES.filter((key) => !existsSync(paths[key])).map((key) => key + " (" + paths[key] + ")");
        if (missing.length > 0) {
          throw new Error(
            "the install did not write " + missing.join(", ") + ". The installer's four destinations are the " +
              "contract; a profile that lands without its plugin or its projection resolves to a box with no " +
              "credential and no provider.",
          );
        }
        return "7 files across the four install locations";
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  },
  {
    id: "install-survives-a-symlinked-path",
    title: "The installer works when invoked through a symlink, as a `PATH` shim or a wrapper would",
    why:
      "`$0` is a symlink whenever the script is reached through one, and `$(dirname $0)` then names the " +
      "symlink's directory rather than the repository - so every `cp` source resolves to nothing. Measured " +
      "by symlinking the script into a scratch directory: before the fix the install died on a missing " +
      "`profile/policy.dw`, which reads as a broken repository rather than a broken invocation.",
    kind: "bootstrap",
    skip: ({ machine: m }) => (m.security === undefined ? "not macOS, and install.sh refuses a non-Darwin host by design" : undefined),
    run({ root }) {
      const home = freshHome();
      const elsewhere = mkdtempSync(join(tmpdir(), "pi-box-link-"));
      try {
        const link = join(elsewhere, "install.sh");
        symlinkSync(join(root, "bin", "install.sh"), link);
        const result = install({ root, home, args: ["--no-verify"], script: link });
        if (!result.ok) {
          throw new Error(
            "install.sh failed when reached through a symlink:\n" + (result.stderr || result.stdout) +
              "\n\nA script reached through a symlink must still find the repository it lives in.",
          );
        }
        if (!existsSync(installedPaths(home).profile)) throw new Error("the symlinked install wrote no profile");
        return "resolved its repository through the symlink";
      } finally {
        rmSync(home, { recursive: true, force: true });
        rmSync(elsewhere, { recursive: true, force: true });
      }
    },
  },
  {
    id: "install-refuses-a-name-that-is-a-path",
    title: "A profile name containing a slash is refused, so no install escapes ~/.strands/box/profiles",
    why:
      "The name is interpolated into a path. `--name ../../../../tmp/x` would write outside the profiles " +
      "directory entirely, and the failure is silent: the install reports success at a path nobody expects. " +
      "Box also refuses a name that is a path, but that refusal comes at session launch, long after the " +
      "files were written.",
    kind: "bootstrap",
    skip: ({ machine: m }) => (m.security === undefined ? "not macOS, and install.sh refuses a non-Darwin host by design" : undefined),
    run({ root }) {
      const home = freshHome();
      try {
        const result = install({ root, home, args: ["--no-verify", "--name", "../../escape"] });
        if (result.ok) {
          throw new Error(
            "install.sh accepted --name ../../escape. A name is a directory under ~/.strands/box/profiles, so " +
              "a slash in it writes somewhere else entirely while reporting success.",
          );
        }
        return "refused a name containing a path separator";
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  },
  {
    id: "install-keeps-the-reader-executable",
    title: "Both copies of the reader land executable, since Box refuses to run a file that is not",
    why:
      "The reader is copied to two places on purpose - the plugin folder Box resolves, and `~/.local/bin` so " +
      "an operator can run it by hand. A copy that loses its mode is a program Box will not start, and the " +
      "error it gives names the program rather than the mode. Measured by dropping the `chmod` from the " +
      "installer and watching a box run stop at the secret source.",
    kind: "bootstrap",
    skip: ({ machine: m }) => (m.security === undefined ? "not macOS, and install.sh refuses a non-Darwin host by design" : undefined),
    run({ root }) {
      const home = freshHome();
      try {
        const result = install({ root, home, args: ["--no-verify"] });
        if (!result.ok) throw new Error("install.sh failed:\n" + (result.stderr || result.stdout));
        const paths = installedPaths(home);
        for (const key of ["reader", "pluginReader"]) {
          const mode = statSync(paths[key]).mode;
          if ((mode & 0o111) === 0) {
            throw new Error(
              paths[key] + " landed without an execute bit (mode " + (mode & 0o777).toString(8) + "). Box runs " +
                "the reader as a host program; a mode it cannot execute is a failed secret read.",
            );
          }
        }
        return "both copies executable";
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  },
  {
    id: "install-is-idempotent",
    title: "A second install over the first changes nothing and still succeeds",
    why:
      "Re-running the installer is how a change in this repository reaches a machine, so the second run is " +
      "the normal one, not the edge case. It has to be safe when the profile already exists, when the plugin " +
      "folder already holds an older reader, and when nothing was cleaned up by hand.",
    kind: "bootstrap",
    skip: ({ machine: m }) => (m.security === undefined ? "not macOS, and install.sh refuses a non-Darwin host by design" : undefined),
    run({ root }) {
      const home = freshHome();
      try {
        const first = install({ root, home, args: ["--no-verify"] });
        if (!first.ok) throw new Error("the first install failed:\n" + (first.stderr || first.stdout));
        const before = readFileSync(installedPaths(home).profile, "utf8");
        const second = install({ root, home, args: ["--no-verify"] });
        if (!second.ok) throw new Error("the second install failed:\n" + (second.stderr || second.stdout));
        const after = readFileSync(installedPaths(home).profile, "utf8");
        if (before !== after) {
          throw new Error(
            "the second install produced a different profile.toml. Re-running is the supported update path, so " +
              "a diff here means the profile depends on what was already installed rather than on the repository.",
          );
        }
        return "byte-identical on the second run";
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  },
  {
    id: "install-print-changes-nothing",
    title: "`--print` writes no file at all, so a reader can inspect before committing",
    why:
      "`--print` is the flag a careful reader uses first. If it wrote anything, the inspection would be the " +
      "install - and the one flag documented as safe to run before deciding would be the one that decided.",
    kind: "bootstrap",
    skip: ({ machine: m }) => (m.security === undefined ? "not macOS, and install.sh refuses a non-Darwin host by design" : undefined),
    run({ root }) {
      const home = freshHome();
      try {
        const result = install({ root, home, args: ["--print"] });
        if (!result.ok) throw new Error("--print failed:\n" + (result.stderr || result.stdout));
        if (!/profile\.toml/.test(result.stdout)) {
          throw new Error("--print printed nothing that looks like a profile, so it inspected nothing");
        }
        const paths = installedPaths(home);
        const wrote = ALL_FILES.filter((key) => existsSync(paths[key]));
        if (wrote.length > 0) {
          throw new Error("--print wrote " + wrote.join(", ") + ". It is documented as changing nothing.");
        }
        return "printed the profile, wrote no file";
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  },
  {
    id: "bootstrap-needs-no-checkout",
    title: "The curl-and-pipe path installs from a fetched tree, with no repository on disk",
    why:
      "Piped into `sh`, `$0` is `sh` and nothing of this repository exists beside the script - so a " +
      "bootstrapper that merely called `bin/install.sh` would find no `profile/`, `plugin/` or `projection/`. " +
      "This is the failure it exists to prevent, and it is invisible from a checkout: the script works when " +
      "run as `sh bin/bootstrap.sh` and fails when piped, which is the only way it is documented to be used.",
    kind: "bootstrap",
    skip: ({ machine: m }) => (m.security === undefined ? "not macOS, and install.sh refuses a non-Darwin host by design" : undefined),
    run({ root }) {
      const home = freshHome();
      const staging = mkdtempSync(join(tmpdir(), "pi-box-boot-"));
      try {
        /*
         * PIPED, and that is the whole test. `sh <script>` sets `$0` to the path; piping sets it to `sh`,
         * which is the condition the bootstrapper has to survive. Reading the file into stdin reproduces
         * `curl ... | sh` without a network.
         */
        const body = readFileSync(join(root, "bin", "bootstrap.sh"), "utf8");
        const result = execFileSync("sh", ["-s", "--", "--ref", "FILE", "--no-verify"], {
          cwd: staging,
          env: {
            ...process.env,
            HOME: home,
            // The tarball URL is replaced with the local tree, so this checks the bootstrapper's logic and
            // not github.com's availability. The substitution is the scheme a real fetch uses.
            // file:// so the same curl invocation is exercised, just against a local archive.
            PI_BOX_BOOTSTRAP_TARBALL: "file://" + localTarball(root, staging),
          },
          input: body,
          encoding: "utf8",
          stdio: ["pipe", "pipe", "pipe"],
          timeout: 120_000,
        });
        const paths = installedPaths(home);
        const missing = ALL_FILES.filter((key) => !existsSync(paths[key]));
        if (missing.length > 0) {
          throw new Error(
            "piping bootstrap.sh into sh wrote no " + missing.join(", ") + ".\n\n" +
              "Output was:\n" + result +
              "\nPiped, `$0` is `sh`, so the bootstrapper cannot rely on finding the repository beside itself.",
          );
        }
        return "installed from a fetched tree, invoked as `sh -s`";
      } finally {
        rmSync(home, { recursive: true, force: true });
        rmSync(staging, { recursive: true, force: true });
      }
    },
  },
  {
    id: "install-leaves-no-download-behind",
    title: "The bootstrapper removes its temporary tree, so repeated installs do not accumulate copies",
    why:
      "The bootstrapper downloads the whole repository, and `exec`ing the installer replaces the process — " +
      "so the EXIT trap that removes the download never ran. Measured: fourteen pi-box-profile.* folders in " +
      "the temporary directory, each a full copy of the repository. Nothing fails, which is why only a check " +
      "counting the directories can see it, and why an operator would find out when the disk filled.",
    kind: "bootstrap",
    skip: ({ machine: m }) => (m.security === undefined ? "not macOS, and install.sh refuses a non-Darwin host by design" : undefined),
    run({ root }) {
      const home = freshHome();
      const staging = mkdtempSync(join(tmpdir(), "pi-box-leak-"));
      try {
        const before = downloadsIn(tmpdir());
        const body = readFileSync(join(root, "bin", "bootstrap.sh"), "utf8");
        execFileSync("sh", ["-s", "--", "--ref", "FILE", "--no-verify"], {
          cwd: staging,
          env: { ...process.env, HOME: home, PI_BOX_BOOTSTRAP_TARBALL: "file://" + localTarball(root, staging) },
          input: body,
          encoding: "utf8",
          stdio: ["pipe", "pipe", "pipe"],
          timeout: 120_000,
        });
        const after = downloadsIn(tmpdir());
        if (after > before) {
          throw new Error(
            "the bootstrapper left " + (after - before) + " temporary tree(s) in " + tmpdir() + ". Each holds a " +
              "full copy of the repository. `exec`ing the installer replaces the shell, so an EXIT trap cannot run.",
          );
        }
        return "temporary tree removed (was " + before + ", still " + after + ")";
      } finally {
        rmSync(home, { recursive: true, force: true });
        rmSync(staging, { recursive: true, force: true });
      }
    },
  },
];

/** How many downloaded trees the bootstrapper has left in `dir`. */
function downloadsIn(dir) {
  return readdirSync(dir).filter((name) => name.startsWith("pi-box-profile.")).length;
}

/**
 * Pack the repository the way GitHub's tarball does, under a `pi-box-profile-<ref>/` prefix.
 *
 * Made here rather than downloaded so the check is offline and fast. `tar` with an explicit prefix is
 * what codeload produces, and the bootstrapper's only assumption about the archive is that prefix.
 */
function localTarball(root, staging) {
  const parent = join(staging, "src");
  const inner = join(parent, "pi-box-profile-file");
  mkdirSync(inner, { recursive: true });
  execFileSync("cp", ["-R", join(root, "bin"), join(root, "profile"), join(root, "plugin"), join(root, "projection"), inner], {
    encoding: "utf8",
  });
  const tarball = join(staging, "tree.tar.gz");
  execFileSync("tar", ["-czf", tarball, "-C", parent, "pi-box-profile-file"], { encoding: "utf8" });
  return tarball;
}
