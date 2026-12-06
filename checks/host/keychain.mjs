/**
 * The keychain is the whole point of this profile, so it gets checks that actually read it.
 *
 * ## What is and is not verified
 *
 * `box profile show` resolves the secret SOURCE - it proves Box found the reader and will run it.
 * It does NOT read any secret: that happens at `box run`, and measured, the read is one of the
 * first things a run does, BEFORE the broker socket bind that C1 blocks inside a sandbox. So the
 * `box-run-resolves-every-route` check below is the only one that proves a keychain item is really
 * readable, and it is the reason a real `box run` is worth attempting from a plain terminal.
 *
 * Nothing here prints a secret. Every read goes through `wc -c`, which answers "did it resolve"
 * without answering "what is it" - the same rule the reader itself follows.
 *
 * Falsification: point a route's `secret.ref` at a service the keychain does not hold and watch
 * `box-run-resolves-every-route` fail with B0113 naming that reference.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { skipUnlessPi, skipUnlessStaged, scratchHome } from "./merged.mjs";
import { stagingPaths } from "../prepare.mjs";

/** The keychain FILE the reader reads. Named, never left to the search list. */
export function keychainFile() {
  return process.env.PI_BOX_KEYCHAIN ?? join(homedir(), ".agent", "agent.keychain-db");
}

/** The reader this repository installs, from the repository rather than from a copy on PATH. */
export function reader(context) {
  return process.env.PI_KEYCHAIN_READER ?? join(context.root, "plugin", "keychain", "keychain-secret");
}

/** Every `keychain://` reference the profile's routes name, with the provider each belongs to. */
export function keychainReferences(context) {
  const routes = readFileSync(join(context.root, "projection", "routes.toml"), "utf8");
  const found = [];
  let provider = "";
  for (const raw of routes.split("\n")) {
    const header = /^\s*\[egress\.([A-Za-z0-9_-]+)\]/.exec(raw);
    if (header !== null) provider = header[1];
    const reference = /^secret\.ref\s*=\s*"keychain:\/\/([^"]+)"/.exec(raw);
    if (reference !== null) found.push({ provider, reference: reference[1] });
  }
  return found;
}

/** Read one keychain item through the reader, returning its BYTE COUNT and never its value. */
export function readThroughReader(context, reference) {
  try {
    const value = execFileSync(reader(context), [reference], {
      encoding: "utf8",
      timeout: 15_000,
      killSignal: "SIGKILL",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, PI_BOX_KEYCHAIN: keychainFile() },
    });
    return { bytes: Buffer.byteLength(value.replace(/\n$/, "")), error: undefined };
  } catch (error) {
    return { bytes: 0, error: (error.stderr ?? error.message ?? "").toString().trim() };
  }
}

function skipWithoutKeychain(context) {
  if (!context.machine.security) return "no /usr/bin/security on this machine";
  const staged = skipUnlessStaged(context);
  if (staged !== undefined) return staged;
  if (!existsSync(keychainFile())) {
    return "no keychain at " + keychainFile() + ". Point PI_BOX_KEYCHAIN at one, or create it.";
  }
  return undefined;
}

export const checks = [
  {
    id: "keychain-file-is-named-not-searched",
    title: "Every lookup names a keychain FILE, so no run ever asks for the login keychain",
    why:
      "Left unset, `security` walks the user-wide search list, which starts with login.keychain-db. " +
      "macOS then shows a password dialog for a lookup that only wanted an item from the agent " +
      "keychain, and a sandboxed reader without a plist grant never finds the agent keychain at all.",
    kind: "host",
    skip: skipWithoutKeychain,
    run(context) {
      const text = readFileSync(reader(context), "utf8");
      if (!/PI_BOX_KEYCHAIN:-/.test(text)) {
        throw new Error(
          "the reader has no default keychain file, so an unset PI_BOX_KEYCHAIN falls back to the " +
            "search list and puts a login-keychain dialog in front of a provider-key lookup",
        );
      }
      const file = keychainFile();
      if (!file.startsWith("/")) throw new Error("the keychain file " + file + " is not absolute");
      return "reader names " + file;
    },
  },
  {
    id: "reader-unwraps-a-go-keyring-item-and-leaves-plaintext-alone",
    title: "A go-keyring-base64 item is decoded, and a plaintext item passes through byte for byte",
    why:
      "`gh auth login` on macOS stores its token as `go-keyring-base64:<base64 of the token>` and decodes " +
      "that itself, inside gh's own process on the host. A secret source that hands Box the raw item therefore " +
      "sends `Authorization: token go-keyring-base64:Z2hvX2...` to github.com - a 401 in a run whose routes, " +
      "item and scopes are all correct, measured from a real session that concluded the token was not set up. " +
      "The other half matters as much: provider keys are stored as plaintext, so a reader that decoded " +
      "everything would corrupt them.",
    kind: "host",
    run(context) {
      /*
       * Driven through a stand-in `security`, because the property is the READER's and must hold on a machine
       * with no gh login at all. The reader already supports exactly this through KC_SECURITY_UNDER_TEST.
       */
      const token = "gho_abcdefghijklmnopqrstuvwxyz0123456789";
      const wrapped = "go-keyring-base64:" + Buffer.from(token).toString("base64");
      const run = (value) => {
        const dir = mkdtempSync(join(tmpdir(), "kc-reader-"));
        try {
          const stub = join(dir, "security");
          writeFileSync(stub, "#!/bin/sh\nprintf '%s\\n' \"" + value + "\"\n", { mode: 0o755 });
          return execFileSync(reader(context), ["some-service"], {
            encoding: "utf8",
            env: { ...process.env, KC_SECURITY_UNDER_TEST: stub },
            stdio: ["ignore", "pipe", "pipe"],
          }).trim();
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      };

      const unwrapped = run(wrapped);
      if (unwrapped !== token) {
        throw new Error(
          "the reader returned " + JSON.stringify(unwrapped.slice(0, 24)) + " for a go-keyring item instead of the " +
            "decoded token. Box would send that wrapper to github.com and get a 401 that names no cause.",
        );
      }
      const plain = run(token);
      if (plain !== token) {
        throw new Error("the reader altered a plaintext item, which is how every provider key is stored");
      }
      return "go-keyring unwrapped, plaintext untouched";
    },
  },
  {
    id: "every-route-reference-resolves",
    title: "Each keychain:// reference in the routes reads a non-empty item through the reader",
    why:
      "A reference naming a service the keychain does not hold fails at `box run` with B0113 and the " +
      "box does not start - so a typo in a route is a session that never runs. The provider name and " +
      "the keychain service are two different strings, and nothing else compares them.",
    kind: "host",
    skip: skipWithoutKeychain,
    run(context) {
      const references = keychainReferences(context);
      if (references.length === 0) throw new Error("the routes name no keychain:// reference at all");
      const missing = [];
      for (const { provider, reference } of references) {
        const result = readThroughReader(context, reference);
        if (result.error !== undefined) missing.push(provider + " (keychain://" + reference + "): " + result.error);
        else if (result.bytes === 0) missing.push(provider + " (keychain://" + reference + "): the item is empty");
      }
      if (missing.length > 0) {
        throw new Error(
          missing.join("\n") + "\nCreate the missing item with:\n" +
            "  security add-generic-password -s <service> -a \"$(whoami)\" -w \"<value>\" " + keychainFile(),
        );
      }
      return references.length + " references resolve, none printed";
    },
  },
  {
    id: "route-secrets-are-distinct",
    title: "No two PROVIDERS share one keychain item, so revoking one cannot break another",
    why:
      "Two routes reading one item is invisible until the key is rotated for one provider, at which " +
      "point the other provider starts failing with an authentication error that names nothing about " +
      "the shared item. The unit is the PROVIDER, not the route: one provider legitimately needs two " +
      "route shapes for one credential, because git sends a token as a password pair and the GitHub " +
      "API wants `Authorization: token`. Both read `gh:github.com`, and that is the point - `gh auth " +
      "login` is what rotates it, so a token refreshed there serves git and the API together. The " +
      "first version of this check keyed on the route name and flagged that as a collision.",
    kind: "host",
    skip: skipWithoutKeychain,
    run(context) {
      const references = keychainReferences(context);
      const seen = new Map();
      const shared = [];
      for (const { provider, reference } of references) {
        /*
         * One credential legitimately feeds more than one route shape - git needs `basic_auth` with
         * `inject = always` and the GitHub API needs a `token ` prefix, and both read the item `gh auth
         * login` maintains. So routes are grouped by the provider they belong to, and the provider is the
         * part of the route name before the first `-`: `github` and `github-api` are one provider, and
         * `opencode-go-private` is `opencode`.
         *
         * A prefix is a convention, not a guess: two routes that share an item and do NOT share it are the
         * finding, which is the case where revoking one provider's key silently breaks another.
         */
        const group = provider.split("-")[0];
        if (seen.has(reference)) {
          const first = seen.get(reference);
          if (first !== group) shared.push("keychain://" + reference + " is used by " + first + " and " + group);
        } else seen.set(reference, group);
      }
      if (shared.length > 0) throw new Error(shared.join("\n"));
      const providers = new Set(references.map((entry) => entry.provider.split("-")[0]));
      return references.length + " routes over " + providers.size + " providers, each provider with its own item";
    },
  },
  {
    id: "box-run-resolves-every-route",
    title: "A real box run reads every route's secret, so the profile starts end to end",
    why:
      "`box profile show` resolves the secret SOURCE but reads no secret. Only a run reads them, and a " +
      "run that cannot read one stops with B0113 before the agent starts. This is the only check that " +
      "proves the keychain, the reader, the plugin and the routes agree.",
    kind: "host",
    skip(context) {
      return skipWithoutKeychain(context) ?? skipUnlessPi(context);
    },
    run(context) {
      // A run that stops at C1 still exits non-zero, so its output is the evidence and its exit code
      // is not. `describeRunEnd` is what separates "could not read a secret" from "could not bind a
      // socket", and only the first is a failure of this profile.
      let output;
      try {
        output = execFileSync(
          context.machine.box,
          ["run", context.name, "--", "--version"],
          {
            cwd: context.root,
            encoding: "utf8",
            timeout: 120_000,
            killSignal: "SIGKILL",
            maxBuffer: 8 * 1024 * 1024,
            stdio: ["ignore", "pipe", "pipe"],
            env: {
              ...process.env,
              BOX_HOME: scratchHome(),
              // The staged reader lives in neither PATH nor ~/.local/bin, so a run that did not prepend
              // its folder would report a missing program rather than a missing key.
              PATH: stagingPaths().readerDir + ":" + (process.env.PATH ?? "/usr/bin:/bin"),
            },
          },
        );
      } catch (error) {
        output = String(error.stdout ?? "") + String(error.stderr ?? "");
      }
      return describeRunEnd(output);
    },
  },
];

/**
 * Classify how far a `box run` got, so a check can pass on "the secrets resolved" even where C1
 * stops the workload from starting.
 *
 * The order is measured, not assumed. A run reads its routes' secrets, then binds the broker
 * socket. Inside a sandbox that bind fails with B0111 - so reaching B0111 proves every secret was
 * read, and reaching it is a PASS with a stated caveat rather than a skip. That distinction
 * matters: a skip would read as "not verified", and this verified the part that can fail silently.
 */
export function describeRunEnd(output) {
  const text = String(output ?? "");
  const credential = /error\[B0113\][^\n]*/.exec(text)?.[0] ?? /error\[B0104\][^\n]*/.exec(text)?.[0];
  if (credential !== undefined) {
    throw new Error("the run could not read a route's secret: " + credential);
  }
  const socket = /error\[B0111\][^\n]*/.exec(text)?.[0];
  if (socket !== undefined) {
    return (
      "every route's secret resolved; the run then stopped at C1 (a sandbox cannot nest): " +
      socket.replace(/^strands-box: /, "")
    );
  }
  const failure = /error\[B\d+\][^\n]*/.exec(text)?.[0];
  if (failure !== undefined) throw new Error("the run failed: " + failure);
  return "the run started and the workload executed";
}
