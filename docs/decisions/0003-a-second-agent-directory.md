# 0003 — A second agent directory carries pi's real settings

- **Status:** Accepted
- **Date:** the first commit
- **Related:** [Traps: two storage rows may not target one file](../TRAPS.md),
  [Traps: a row with `keep` refuses `sync`](../TRAPS.md)

## The decision

The profile declares a second storage directory, `pi`, and redirects pi to it:

```toml
[storage]
directories = ["agent", "tmp", "pi"]

[agent.env]
PI_CODING_AGENT_DIR = "${{ storage.pi }}"
```

`@box/pi` sets `PI_CODING_AGENT_DIR = ${{ storage.agent }}` in its own pack table. A later table wins —
measured — so the profile's `[agent.env]` value is what the agent reads.

## What it rests on

`@box/pi` copies `settings.json` through a **13-key `keep` allowlist**:

```
theme, defaultThinkingLevel, modelThinkingLevels, hideThinkingBlock, quietStartup,
steeringMode, followUpMode, doubleEscapeAction, editorPaddingX, outputPad,
autocompleteMaxVisible, markdown, tuiMode
```

Every key absent from that list is dropped, and the pack's own comment states the intent: *"Not the
provider or the model: the profile picks the provider."* So `defaultProvider`, `defaultModel`,
`enabledModels`, `codemode` and `defaultTools` never reach the box — which is fine for the pack's own
output but leaves a boxed pi unable to pick its own model. Measured consequence on this machine: pi
took the first model the provider file listed, which the provider then refused with
`400 "Model grok-4.6 isn't included in OpenCode Go."`

Two measured limits decide *how* the second copy is made:

```console
box: error: ... `[[storage.files]] target = "agent/settings.json"` is in both @box/pi and
            the profile; two rows cannot copy to one target or one inside another

box: error: ... `storage.files[N] sync = true` works only on a row without `kind`,
            `keep`, `set`, or `fill` for now
```

## What it costs

- **Two agent directories exist in one box.** `agent` holds what the pack copies; `pi` is what pi
  actually reads. A reader who inspects the box's storage will find both and must be told which is live.
- The settings copy is **taken once**. A `keep` row cannot sync, so a change to the host's
  `settings.json` does not reach an existing box. Re-running `bin/install.sh` re-copies the projection
  but not this row; a settings change needs `box profile reset <name>`.
- `packages` and `extensions` are deliberately absent from the profile's `keep` list even though the
  pack drops them. They name npm packages and TypeScript files; a box has no registry access unless a
  route is added, and an extension path is host-specific.

## What would change it

A `@box/pi` release whose allowlist carries `defaultProvider` and `defaultModel`. Then the pack's own
copy would be enough, the second directory would go, and the proxy through `[agent.env]` with it.

Or a Box release that let a `keep` row sync. Then the once-only limit disappears and this record keeps
only its first cost.
