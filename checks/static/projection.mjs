/**
 * The projection must be able to start a boxed pi, and it fails silently in four measured ways.
 *
 * @box/pi copies neither models.json nor auth.json, so the profile projects its own two files.
 * Each of the four defects below produces the SAME observable outcome - pi prints
 *
 *   No models available. Use /login to log into a provider via OAuth or API key.
 *
 * - and none of them names the file or the field that caused it. That is why they are checks
 * rather than a paragraph of advice.
 *
 *   1. an auth.json entry with an EMPTY key suppresses models.json entirely
 *   2. an auth.json entry holding a `!command` cannot run in a box, and yields zero models
 *   3. a hand-declared provider with no `api` field reports no models
 *   4. a literal apiKey is refused at the gateway with `403 blocked by egress control`, which
 *      the agent reports as a provider error because that is how the failure is shaped
 *
 * Falsification: change any `$VAR` apiKey to a literal, or add an apiKey to a provider with no
 * route, and watch the named check fail.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** A JSON file from the repository, with its $comment keys stripped so checks see only data. */
export function projectionFile(root, name) {
  const parsed = JSON.parse(readFileSync(join(root, "projection", name), "utf8"));
  delete parsed.$comment;
  return parsed;
}

/** The projected providers, each with the models it declares. */
export function projectedProviders(root) {
  return Object.entries(projectionFile(root, "models.json").providers ?? {}).map(([name, entry]) => ({
    name,
    entry,
    models: entry.models ?? [],
  }));
}

/** The `$VAR` a credential field names, or undefined when it names something else. */
export function varOf(value) {
  if (typeof value !== "string") return undefined;
  const match = /^\$([A-Za-z_][A-Za-z0-9_]*)$/.exec(value);
  return match?.[1];
}

/**
 * Providers pi's OWN model lists cover, so models.json need not declare them.
 *
 * Measured against pi 1.7.0: openrouter's models are built in. Such a provider still needs an
 * auth.json entry or pi treats it as unusable, and PACK's `secretEnvFor` still gives it a route -
 * so its absence from models.json is correct rather than a defect.
 *
 * This list is deliberately short and hand-kept. pi's built-in coverage is not published as data
 * this repository can read, so a new built-in provider would appear here as a failure with a
 * message naming it - which is the right shape: the fix is to either declare the provider or add
 * it here, and both require someone to decide.
 */
const BUILTIN_PROVIDERS = new Set(["openrouter", "anthropic", "openai", "google"]);

export const checks = [
  {
    id: "every-api-key-is-an-env-placeholder",
    title: "models.json gives every provider a $VAR apiKey, never a literal and never a !command",
    why:
      "Box provisions a placeholder in the route's variable and adds the real credential only to a " +
      "request carrying it. A literal is such a request and is refused with `403 blocked by egress " +
      "control`, which pi reports as a provider error. A !command cannot run in a box at all.",
    kind: "static",
    run({ root }) {
      const offenders = [];
      for (const { name, entry } of projectedProviders(root)) {
        const value = entry.apiKey;
        if (value === undefined) continue;
        if (typeof value === "string" && value.startsWith("!")) {
          offenders.push(name + ": apiKey is a !command, which cannot run inside a box");
        } else if (varOf(value) === undefined) {
          offenders.push(name + ': apiKey is ' + JSON.stringify(value) + ', not a "$NAME" placeholder');
        }
      }
      if (offenders.length > 0) {
        throw new Error(offenders.join("\n") + '\nWrite apiKey as "$NAME", the variable the provider\'s route names.');
      }
      return projectedProviders(root).length + " providers, each with a placeholder";
    },
  },
  {
    id: "auth-keys-are-placeholders-and-non-empty",
    title: "auth.json holds one non-empty $VAR per provider and no !command",
    why:
      "Two measured ways to zero models: an entry with an EMPTY key suppresses models.json entirely, " +
      "and an entry holding a !command cannot run in a box. Both are silent.",
    kind: "static",
    run({ root }) {
      const providers = projectionFile(root, "models.json").providers ?? {};
      const auth = projectionFile(root, "auth.json");
      const offenders = [];
      for (const [name, entry] of Object.entries(auth)) {
        if (typeof entry !== "object" || entry === null) {
          offenders.push(name + " is not an object");
          continue;
        }
        if (entry.type !== "api_key") {
          offenders.push(name + ': type is ' + JSON.stringify(entry.type) + '; a box can only use "api_key"');
        }
        const value = entry.key;
        if (typeof value !== "string" || value === "") {
          offenders.push(name + ": key is empty, which suppresses models.json entirely");
        } else if (value.startsWith("!")) {
          offenders.push(name + ": key is a !command, which cannot run inside a box");
        } else if (varOf(value) === undefined) {
          offenders.push(name + ": key is " + JSON.stringify(value) + ', not a "$NAME" placeholder');
        }
        if (providers[name] === undefined && !BUILTIN_PROVIDERS.has(name)) {
          offenders.push(
            name + " has an auth entry but no models.json entry, and is not a provider pi knows by itself, " +
              "so it resolves to nothing",
          );
        }
      }
      if (offenders.length > 0) throw new Error(offenders.join("\n"));
      return Object.keys(auth).length + " credential entries, all placeholders";
    },
  },
  {
    id: "declared-providers-name-their-api",
    title: "Every provider declared in models.json carries an `api` field",
    why:
      "Measured: a hand-declared provider without `api` reports NO models at all, and the message is " +
      "the same 'No models available' as every other shape defect.",
    kind: "static",
    run({ root }) {
      const offenders = projectedProviders(root).filter(({ entry }) => typeof entry.api !== "string" || entry.api === "");
      if (offenders.length > 0) {
        throw new Error(
          offenders.map(({ name }) => name + " declares models but no api").join("\n") +
            '\nSet api = "openai-completions" for an OpenAI-compatible endpoint.',
        );
      }
      return projectedProviders(root).length + " providers name their api";
    },
  },
  {
    id: "every-projection-var-is-routed",
    title: "Every $VAR the projection uses is named by a route, so no credential outlives its route",
    why:
      "A credential entry for a provider with no route WINS pi's fallback pick - step 3 of model " +
      "resolution takes the first provider in its built-in map that has a credential - and the " +
      "session then dies at the proxy with a 403 that names no host.",
    kind: "static",
    run({ root }) {
      const routes = readFileSync(join(root, "projection", "routes.toml"), "utf8");
      const routedVars = new Set([...routes.matchAll(/^secret\.env\s*=\s*"([^"]+)"/gm)].map((found) => found[1]));
      const used = new Set();
      for (const { entry } of projectedProviders(root)) {
        const name = varOf(entry.apiKey);
        if (name !== undefined) used.add(name);
      }
      for (const entry of Object.values(projectionFile(root, "auth.json"))) {
        const name = varOf(entry?.key);
        if (name !== undefined) used.add(name);
      }
      const unrouted = [...used].filter((name) => !routedVars.has(name));
      if (unrouted.length > 0) {
        throw new Error(
          unrouted.join(", ") + " is used by the projection but no route names it. Either add an " +
            "[egress.<provider>] route with that secret.env, or remove the provider from models.json and " +
            "auth.json. A credential without a route wins pi's fallback pick and dies at the gateway.",
        );
      }
      return used.size + " credential variables, all routed";
    },
  },
  {
    id: "routes-carry-no-nested-secret-form",
    title: "Routes use the bare [egress.<name>] form, not the pack-override [egress.<name>.secret]",
    why:
      "The nested form overrides the secret of a route a PACK already declared. Written as the bare " +
      "form it REPLACES the pack's destinations rather than adding to them, and the session reaches " +
      "no host at all. @box/pi declares no egress today, so every route here must be the bare form.",
    kind: "static",
    run({ root }) {
      const routes = readFileSync(join(root, "projection", "routes.toml"), "utf8");
      const offenders = [];
      let table = "";
      routes.split("\n").forEach((raw, index) => {
        const header = /^\s*\[([^\]]+)\]/.exec(raw.replace(/#.*$/, ""));
        if (header !== null) table = header[1].trim();
        // `[egress.x.secret]` is legal only when the profile ADDS that provider's secret to a pack's
        // own route. Nothing in this repository is written that way, so its presence is a mistake
        // worth refusing rather than a shape worth supporting.
        if (/^egress\.[^.]+\.[^.]+$/.test(table) && table.endsWith(".secret")) {
          offenders.push("line " + (index + 1) + ": [" + table + "]");
        }
      });
      if (offenders.length > 0) {
        throw new Error(
          offenders.join("\n") +
            "\nWrite [egress.<provider>] with destinations, secret.ref and secret.env. The nested form is an " +
            "override for a route a pack declared, and this profile's packs declare none.",
        );
      }
      return "all routes are the bare form";
    },
  },
  {
    id: "every-projected-model-states-its-reasoning-capability",
    title: "Every model in the projection carries an explicit `reasoning` flag, so thinking levels exist",
    why:
      "`reasoning` defaults to FALSE in pi's models schema, and pi's getSupportedThinkingLevels() returns " +
      "[\"off\"] as the only level when it is false - so a session under this profile offered no thinking " +
      "level above off, on any model, and the host offered five. Measured with pi's own function: absent " +
      "gives [\"off\"]; `reasoning: true` gives [\"off\",\"minimal\",\"low\",\"medium\",\"high\"]. The " +
      "host never hits it because it declares litellm with modelOverrides only and discovers each model " +
      "live; a projection cannot, since discovery needs a request and a failed one leaves zero models.",
    kind: "static",
    run({ root }) {
      const offenders = [];
      let counted = 0;
      for (const { name, entry } of projectedProviders(root)) {
        for (const model of entry.models ?? []) {
          counted += 1;
          if (typeof model.reasoning !== "boolean") {
            offenders.push(
              name + "/" + model.id + ": reasoning is " + (model.reasoning === undefined ? "absent" : JSON.stringify(model.reasoning)),
            );
          }
        }
      }
      if (counted === 0) throw new Error("the projection declares no models, so the check proves nothing");
      if (offenders.length > 0) {
        throw new Error(
          offenders.join("\n") +
            "\n\nA model with no `reasoning` offers only the 'off' thinking level, silently. Write " +
            "`\"reasoning\": true` or `\"reasoning\": false` from what the provider reports - `pi --list-models` " +
            "prints the thinking column, and /v1/model/info carries supports_reasoning.",
        );
      }
      return counted + " models, each stating reasoning explicitly";
    },
  },
  {
    id: "every-projected-model-pins-its-token-limits",
    title: "Every model pins its context window and max output, so compaction and the footer are not guesses",
    why:
      "pi defaults an undeclared contextWindow to a small number, so a model with a 1M window was reported as " +
      "131072: auto-compaction fired far too early and the footer understated what was left. The host reads " +
      "these from /v1/model/info at discovery; a projection has no such call, so the numbers have to be " +
      "written down and kept true - and pi SKIPS a discovered model with no usable max_input_tokens, which is " +
      "why one litellm model appeared in this file and not in the host's list.",
    kind: "static",
    run({ root }) {
      const offenders = [];
      let counted = 0;
      for (const { name, entry } of projectedProviders(root)) {
        for (const model of entry.models ?? []) {
          counted += 1;
          for (const field of ["contextWindow", "maxTokens"]) {
            const value = model[field];
            if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
              offenders.push(name + "/" + model.id + ": " + field + " is " + JSON.stringify(value ?? null));
            }
          }
        }
      }
      if (counted === 0) throw new Error("the projection declares no models, so the check proves nothing");
      if (offenders.length > 0) {
        throw new Error(
          offenders.join("\n") +
            "\n\nBoth numbers matter: contextWindow decides when auto-compaction runs, and maxTokens caps a " +
            "response. Read them from `pi --list-models` on the host, or from the provider.",
        );
      }
      return counted + " models, each pinning both limits";
    },
  },
];

checks.push(
  {
  
    id: "projection-declares-the-input-modality",
    title: "Every model in the projection names its input modalities explicitly",
    why:
      "pi defaults a model's input to [\"text\"] when models.json does not say, and the composer's image " +
      "affordance appears only for a model whose input includes image. This check used to demand image on " +
      "EVERY projected model, which held while every projected model happened to be multimodal; the mistral " +
      "and deepseek families are not, so the blanket rule forced a choice between a false claim and leaving " +
      "the good coding models out. Declaring image for a text-only model is worse than the rule it served: " +
      "the paste affordance appears and the request then fails at the provider. What this check refuses is an " +
      "ABSENT input, because pi then reports a modality nobody chose, and image on anything but a text-only " +
      "model - the modalities here were read from openrouter's own catalog, so a model that takes images says " +
      "so and one that does not, does not.",
    kind: "static",
    run({ root }) {
      const projection = JSON.parse(readFileSync(join(root, "projection", "models.json"), "utf8"));
      const missing = [];
      for (const [provider, config] of Object.entries(projection.providers ?? {})) {
        for (const model of config.models ?? []) {
          const input = model.input;
          if (!Array.isArray(input) || input.length === 0 || !input.includes("text")) missing.push(provider + "/" + model.id);
        }
      }
      if (missing.length > 0) {
        throw new Error(
          "these models name no input modalities, so pi decides them silently and the composer shows the wrong " +
            "affordance: " + missing.join(", "),
        );
      }
      return "every projected model names its input modalities";
    }
  },
);
