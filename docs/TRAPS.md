# Traps

Hard limits this profile is shaped around. Each was measured, on `box 0.3.3` and macOS, and each cost a
debugging session. The command that produced it is given, because a claim without one is how a
quotation becomes a premise.

Everything here is a fact about **Box**, not about pi and not about this repository. Where a fact is
about pi or about `@box/pi`, it says so.

---

## A host program may not live where a box can write

A plugin's reader runs **on the host**, outside the box, with the operator's sign-in. So Box refuses a
reader that lives anywhere a box could replace it. Measured three ways:

```console
$ box profile show <name>     # reader at ~/.strands/box/plugins/keychain/keychain-secret
box: error: ... `inputs.keychain.reader` = "..." lies in the box home, which a box
            can write; box runs no program from there

$ box profile show <name>     # reader under the current project
box: error: ... lies in the workspace, which a box can write; box runs no program
            from there

$ box profile show <name>     # reader at ~/.local/bin/keychain-secret
✓ Resolves for this directory
```

The reasoning is stated upstream and it is a promise rather than an obstacle: whatever lets a profile
name a host program also lets a *project*-supplied one name it.

**What this repository does.** The reader is installed to `~/.local/bin/keychain-secret`, which is
neither the box home nor the workspace and is already on `PATH` on macOS. The plugin's `search` list
names it, so a bare `keychain-secret` is found even from a minimal `PATH`.

**Consequence for the checks.** The staging root for `checks/` cannot live in this repository, because
the repository *is* the workspace when Box runs from it. `checks/prepare.mjs` stages into `/tmp`.

---

## `[options]` takes literal values, so the reader cannot be named portably there

The intuitive way to name a home-relative reader is the profile's `[options]` table. It does not work:

```console
$ box profile show <name>     # [options] "keychain.reader" = "${{ home }}/.local/bin/keychain-secret"
box: error: ... `[options] keychain.reader` holds a placeholder; a value is literal
```

**What this repository does.** The reader is declared through the plugin's own
`[inputs.keychain.reader] search` list, which *does* accept `${{ home }}/...`. That is the only
home-relative way to name a host program, and it is why the plugin folder exists as a separate artifact
rather than the profile naming a program inline.

---

## A storage source may not live in the box home

`[[storage.files]]` is how the provider projection reaches the box. Its `source` is refused if it lies
inside `~/.strands/box`:

```console
$ box profile show <name>     # source = "${{ home }}/.strands/box/projection/models.json"
box: error: ... source /.../projection/models.json (a link to ...) lies in the box
            home, /.../.strands; box copies no file from there
```

A relative source is refused too, as "in the workspace, which a box can write".

**What this repository does.** The projection is installed to `~/.config/pi-box-profile/projection/`.
That is outside the box home, outside the workspace, and outside every write grant.

---

## A `[[storage.files]]` row with `keep` refuses `sync`

The pack's own `settings.json` row carries `sync = true` and no `keep`. Copying that shape with a wider
`keep` list fails:

```console
$ box profile show <name>
box: error: ... `storage.files[N] sync = true` works only on a row without `kind`,
            `keep`, `set`, or `fill` for now
```

**What this repository does.** The projection rows (`models.json`, `auth.json`) carry `sync = true` and
no `keep`; they are plain copies and sync fine. The settings row carries `keep` and **no** `sync`, so
the copy is taken once. Re-running `bin/install.sh` re-copies the projection; a settings change needs
the box's storage reset (`box profile reset <name>`) or a fresh profile name.

---

## Two storage rows may not target one file, nor a target inside another row's target

```console
$ box profile show <name>     # [[storage.files]] target = "agent/settings.json" beside the pack's own row
box: error: ... `[[storage.files]] target = "agent/settings.json"` is in both
            @box/pi and the profile; two rows cannot copy to one target or one
            inside another
```

**What this repository does.** A second storage directory, `pi`, is declared in `[storage] directories`,
and `[agent.env] PI_CODING_AGENT_DIR = "${{ storage.pi }}"` redirects pi to it. A later table wins over
an earlier pack's value — measured. Both targets therefore differ and both rows are accepted.

That redirect is not cosmetic: `@box/pi` filters `settings.json` through a **13-key `keep`
allowlist** that drops `defaultProvider`, `defaultModel`, `enabledModels`, `codemode` and
`defaultTools`. Those are exactly the settings a working pi configuration is made of, so the profile
copies `settings.json` itself with a wider list.

---

## Bare TOML keys must precede the first table

```toml
[profile]
name = "x"
plugins = ["keychain"]     # becomes [profile] plugins, and Box reports an unknown key elsewhere
```

TOML sinks a bare key into whatever table was declared last. Box then reports it as an unknown key in
the *next* table it reads, so the message names neither `plugins` nor the line that sank it.

**What this repository does.** `plugins`, `packs`, `policies` and `agent-args` sit at the top, above
`[profile]`. `checks/static/profile-shape.mjs` fails if one moves below the first table, and
`checks/render/render.mjs` fails if the *rendered* output has one there — the renderer inserts into the
middle of the file, so a correct template is not sufficient.

---

## A profile that runs by its path chooses no host program

`box profile show ./some/file.toml` refuses both `[options] <plugin>.path` and an inline
`[secret-source.<scheme>]`:

```console
box: error: a profile file that runs by its path declares no `[secret-source.op]`,
            because a secret source runs a program on the host, outside the box
```

**Consequence.** A tool that renders a profile and hands Box its **path** can never carry a
vault-backed secret. A `keychain://` route only works from a *named* profile in
`~/.strands/box/profiles/<name>/`, which is what this repository installs.

---

## `deny_write` takes folders only, and checks them against the disk

Two halves, and each refuted an assumption:

- `deny_write = ["~/.ssh/allowed_signers"]` — refused: *"is not a folder; `deny_write` names a folder,
  so list the folder that holds it"*. `deny` accepts the same file, so the two lists are **not**
  interchangeable.
- `deny_write = ["~/.ssh/maybe-later"]` (absent) — **accepted**, while an existing file is refused. The
  list is checked against the filesystem, so what a profile may name depends on what is on disk.

**What this repository does.** Every `deny_write` entry is a folder that exists on a machine with pi
installed (`~/.ssh`, `~/.agent`, `~/.pi/agent`). A file denied for reading but in an absent folder is
denied for reading only, and that is stated rather than assumed.

---

## A deny in the policy file binds nothing the agent uses

Box confines in two places, and only one of them binds the agent's own tools:

- `[filesystem] deny` in `profile.toml` is enforced through the mount view, so it binds **every** process
  in the box, the agent's `Read` and `Write` tools included.
- A rule in `policy.dw` binds the box's **shell** and its Monty interpreter, and nothing else.

A path deny written only in the policy therefore confines a shell nobody uses while the agent's file
tools stay open: it looks migrated and it is open.

**What this repository does.** `policy.dw` carries two permits — `shell:exec`, and `fs:read`/`fs:write`
for `/dev/null` — and **no forbids and no path conditions beyond `/dev/null`**.
`checks/static/profile-shape.mjs` refuses a forbid or a non-`/dev/null` path condition there, and
refuses a hand-written `net:connect` permit, because a route is the only governed way to reach a host.

---

## `box run` binds its broker socket before the workload, so C1 arrives early inside a sandbox

A process already inside `sandbox-exec` cannot apply another Seatbelt profile, so a box cannot be
created from one:

```console
strands-box: error[B0111]: bind the broker socket: Operation not permitted (os error 1)
```

Box's own message names a socket, not Seatbelt, which is why this reads as a Box defect.

**The order is what makes it useful.** Measured: a run reads its routes' **secrets** before it binds
the socket. So inside a sandbox, a run that reaches `B0111` has already proved every keychain item
resolved — and `checks/host/keychain.mjs` treats that as a pass with the caveat stated, rather than as a
skip. A run that fails *earlier*, with `B0113` or `B0104`, is the real failure: a route whose secret the
reader could not read.

---

## The box directory must be short, because of the socket path

```console
strands-box: error[B0122]: unsafe box directory /.../r/b-.../box: its broker
             socket path exceeds the platform limit
```

`$TMPDIR` on macOS is `/var/folders/<2>/<30 chars>/T/`, which leaves too little room for Box's own
`/r/<box-id>/box/bin/bash` suffix.

**What this repository does.** `checks/prepare.mjs` stages into `/tmp`, which is a symlink to
`/private/tmp` — short on both sides of the link, so no check has to reason about which spelling Box
picked.

---

## `$VAR`, never a literal, and a credential only on a routed provider

Both halves are about `models.json` and `auth.json`, and both failures are silent.

- A route's `secret.inject` defaults to `phantom`: Box puts a *placeholder* in `secret.env` and — its
  words — *"adds the credential only to a request that carries the placeholder, and refuses any other
  request to the destinations."* A literal API key in `models.json` is such a request, refused with
  `403 blocked by egress control` — which the agent reports as a provider error, because that is how
  the failure is shaped. pi's `apiKey` accepts a literal, `"$NAME"`, or a `!command`, so `"$NAME"` is
  the shape that works.
- A credential entry for a provider with **no route** wins pi's fallback pick: step 3 of model
  resolution takes the first provider in its built-in `defaultModelPerProvider` map that has
  credentials, and `openrouter` is in that map. The session then dies at the proxy with a `403 … HTTP
  Tunneling` that names no host.

**What this repository does.** `projection/models.json` and `projection/auth.json` hold `$VAR`
everywhere, `checks/static/projection.mjs` refuses anything else, and `every-projection-var-is-routed`
refuses a credential whose variable no route names.

---

## Four measured ways to get zero models

Every one of them prints the same line — *"No models available. Use /login …"* — and none names the
file or field at fault. `@box/pi` copies **neither** `models.json` nor `auth.json`, which is why this
repository projects both.

| what | models |
| --- | --- |
| an `auth.json` entry with an **empty** key | **0** — it suppresses `models.json` entirely |
| an `auth.json` entry holding a `!command` | **0** — the command cannot run in a box |
| a hand-declared provider with no `api` field | **0** |
| `models.json` present but naming a different provider | **0** |

---

## A nested `[egress.<name>.secret]` is an override, not an addition

Two route shapes that look alike:

```toml
[egress.github]              # a destination YOU are adding
destinations = ["api.github.com"]
secret.ref = "op://Personal/GitHub/token"

[egress.anthropic.secret]    # a PACK owns this route; you are only saying where the key comes from
ref = "op://Private/Anthropic/credential"
env = "ANTHROPIC_API_KEY"
```

Writing the second as the first **replaces** the pack's destinations rather than adding to them, and the
session then reaches no host at all.

**What this repository does.** Every route is the bare form, and
`checks/static/projection.mjs` refuses the nested one — `@box/pi` declares no egress of its own today, so
a nested table here would be a mistake rather than an override.

---

## A plugin is not a pack

Every program a **pack** names runs *inside* the box. A **plugin** names a program that runs on the
host. That is why a plugin follows stricter rules, why only a profile may list one, and why `[protect]`
exists: a secret source protects its own paths by stopping any grant that reaches them.

Note the **double brace** in `[protect] paths`: `${{ home }}` is Box's template. A single brace is shell
interpolation, substitutes nothing, names a directory that does not exist — and a protected path that
does not exist denies nothing for that run.

---

## 16. Piped into `sh`, `$0` is not your script

**Measured** by running the installer's old repository lookup through a pipe:

```
$ HOME=/tmp/h9 sh -s -- --no-verify < bin/install.sh
cp: /tmp/plugin/keychain/keychain-secret: No such file or directory
$ echo $?
1
```

`$(cd "$(dirname "$0")/.." && pwd)` resolved to `/tmp`. Reached through a symlink it resolves to the
*link's* directory. Both read as a broken repository rather than a broken invocation.

**Consequence.** Anything resolved relative to `$0` has to survive being piped and symlinked. `bin/install.sh`
resolves through `python3 -c 'os.path.realpath(...)'` and refuses with a message naming the path when it
cannot; `install-survives-a-symlinked-path` and `bootstrap-needs-no-checkout` fail if that regresses.

## 17. `exec` in a bootstrapper skips its own cleanup trap

**Measured** by counting temporary folders before and after a run:

```
temp trees before=14 after=14      # after the fix: rm -rf before exit
temp trees before=13 after=14      # with exec: the EXIT trap never ran
```

`exec` replaces the process, so `trap ... EXIT` never fires. Fourteen `pi-box-profile.*` folders had
accumulated, each a full copy of the repository, and nothing failed at any point.

**Consequence.** A bootstrapper that hands off with `exec` must remove its download before doing so, and
carry the exit code explicitly. `install-leaves-no-download-behind` counts the folders.

---

## 18. The agent gets no Homebrew layout reads, and OpenSSL needs one

**Measured** in the merged profile (`box profile show <name> --full`):

```
[agent.filesystem]
read = ["<workspace>", "/opt/homebrew/Cellar/node/26.14.0_1/bin/node", "<pi root>", "<pack>", ...]
       ^ no /opt/homebrew/etc/openssl@4

[tool.node.filesystem]
read = [..., "/opt/homebrew/Cellar/openssl@4/4.1.1", "/opt/homebrew/etc/openssl@4", ...]
[tool.pi.filesystem]
read = [..., "/opt/homebrew/Cellar/openssl@4/4.1.1", "/opt/homebrew/etc/openssl@4", ...]
```

`installation = ["homebrew"]` on the node pack adds runtime reads to **tools**. The agent program does
not get them, because pi *is* the agent rather than a tool. So a box whose agent is node — which is
every pi session — starts with no read on the OpenSSL configuration file that node opens at init:

```
pi exited before responding (code=1, signal=-)
/opt/homebrew/Cellar/node/26.14.0_1/bin/node: OpenSSL configuration error:
4062E7F801000000:error:80000001:system library:BIO_new_file:Operation not permitted:
    crypto/bio/bss_file.c:73:calling fopen(/opt/homebrew/etc/openssl@4/openssl.cnf, rb)
```

Reproduced locally without a box by pointing `OPENSSL_CONF` at a file with mode 000: same message, same
`crypto/bio/bss_file.c:73`. That is what identifies it as the config read and not a certificate problem.

**Consequence.** The profile needs an explicit grant, and `read` is the wrong one — it reaches paths under
a granted **folder**, and this file is in no folder the agent may read. `read_file` grants the file:

```toml
[agent.filesystem]
read_file = [
  { path = "/opt/homebrew/etc/openssl@4/openssl.cnf", optional = true, when = "macos" },
]
```

`optional = true` because a node installed by another manager, or built without a config file, would
otherwise have Box REFUSE the required path and fail the run. `when = "macos"` because the path is
meaningless on Linux. `render-grants-node-its-openssl-configuration` fails if any of the three is dropped,
and `no-absolute-host-paths` permits the literal path only in that exact entry form.

---

## 19. `reasoning` defaults to false, so a static model offers only `off`

**Measured** with pi's own resolution function:

```
$ node --input-type=module -e "... getSupportedThinkingLevels({...model, provider}) ..."
litellm/deepseek-ai/DeepSeek-V4.1-Flash-1017   reasoning=undefined → ["off"]
litellm/deepseek-ai/DeepSeek-V4.1-Flash-1017   reasoning=true      → ["off","minimal","low","medium","high"]
```

The implementation is one line — `if (!model.reasoning) return ["off"]` — and pi's models schema gives
`reasoning` a **default of false**. So a model declared without it offers no thinking level above off, on
any provider, with nothing printed anywhere.

The host does not hit this. Its `litellm` provider is declared with `modelOverrides` only, so pi discovers
every model at runtime from `/v1/model/info` and reads `supports_reasoning` there. A projection cannot do
that: discovery needs a request, and a failed one leaves **zero** models (C23). Measured, by dropping the
static list and keeping the provider:

```
$ PI_CODING_AGENT_DIR=<provider with no models> pi --list-models
No models available. Use /login ...
```

So the capability is copied in by hand, and it has to be kept true. Same for `contextWindow` and
`maxTokens`: pi defaults an undeclared window small, so a 1M model was reported as 131072 and
auto-compaction fired far too early.

**Consequence.** Every model in `projection/models.json` states `reasoning`, `contextWindow` and
`maxTokens` explicitly. The values come from `pi --list-models` on the host (its `thinking` column) or from
`/v1/model/info` (`supports_reasoning`, `max_tokens`).
`every-projected-model-states-its-reasoning-capability` and
`every-projected-model-pins-its-token-limits` fail when one is missing or the wrong type.

One model is deliberately absent from the host's list and present here: `Qwen/Qwen3.6-35B-A3B` has no
usable `max_input_tokens` in `/v1/model/info`, so pi's discovery SKIPS it. Naming it in the projection is
what makes it selectable inside the box.

---

## 20. The MCP import writes to the pack's directory, and pi reads its own

**Measured** from the resolved profile:

```
PI_CODING_AGENT_DIR = ".../storage/pi-box-profile/default/agent/pi"
copy  ~/.pi/agent/mcp.json -> agent/pi/mcp.json      # after the fix
mcp   playwright declared from ~/.pi/agent/mcp.json
```

`@box/pi` declares `[[mcp-servers]]` with a LITERAL relative target, `agent/mcp.json`, which resolves under
the storage root to `.../agent/agent/mcp.json`. This profile redirects pi to `.../agent/pi` (ADR-0003), so
the two never met. `box profile show` reported the server as declared and the session started with none:

```
$ PI_CODING_AGENT_DIR=/tmp/empty pi mcp list
No MCP servers configured. Add them to /tmp/empty/mcp.json or .pi/mcp.json.
```

**Consequence.** Two things are needed, and they are not interchangeable. `pi.import-mcp = true` makes Box
declare the server and generate its spawn, filesystem and policy configuration. A `[[storage.files]]` row
copying `~/.pi/agent/mcp.json` to `pi/mcp.json` is what puts the file where pi reads it. Neither alone is
enough, and neither fails loudly.

A profile cannot retarget the import: the target is the pack's, and a second row on the same target is
refused. `the-agent-directory-receives-an-mcp-json` resolves the profile with
`box profile show --format json --full` and asserts both halves - it is a `host` check precisely because a
grep over this repository cannot fail on the defect.

---

## 21. An MCP server's sandbox is not the agent's, and it refuses `exec` by name

A rule that is written on authority and wrong in the same direction: an MCP server runs in its **own**
sandbox. `[agent.filesystem]` grants do not reach it, so a grant written there looks correct, resolves
cleanly, and changes nothing about the program the server starts.

Measured on box 0.3.3, with Playwright MCP on the host and `pi.import-mcp = true`. The server started and
answered; every `browser_*` tool then failed, because Chrome aborted before a page opened:

```
Library not loaded: @executable_path/../Frameworks/Google Chrome Framework.framework/
  Versions/<v>/Libraries/libaperitif.dylib
Reason: tried: '.../libaperitif.dylib' (blocked by sandbox)
```

The obvious fix — add `exec` beside `read` on the server's table — does not load:

```console
$ box profile show <name>
box: error: Box Core cannot check the policy: ... carries `[mcp.<name>.filesystem] exec`,
            which this build does not read; write nothing — a stdio MCP server runs its
            whole toolchain through broad exec on macOS, so it states no `exec` list; only
            `[agent.filesystem]` takes `exec` instead.
```

So the server's six lists are `read`, `write`, `read_file`, `write_file`, `list`, `deny`. `exec` and
`metadata` belong to `[agent.filesystem]` alone.

**Falsification of `read` being enough.** Not reproducible in this repository's own environment: the
measurement was taken where the box had no grant, and the fixed profile has not been run end to end from
inside another sandbox (C1). The evidence is the removed denial plus Box's own vocabulary — `fs:read` on
the bundle, no `fs:execute` action at all — not a passing browser session.

**And `read` was only half of it.** Box 0.4.1 shipped `[mcp.<name>.mach]`, and its own reference states why:
a sandboxed process registers and looks up **no** Mach service Box does not add itself, and Chromium hands
its ports between processes through `org.chromium.Chromium.MachPortRendezvousServer`. Chromium's Mach names
come from the `mach` table, "not from this grant". So a profile with the bundle readable and no `mach` table
still aborts the browser, and the failure still reads as a Playwright fault. Both tables are load-bearing and
each one alone looks like the fix.

Two limits on that table, measured on 0.4.1 through `box profile show`: a `com.apple.` entry is refused at
resolution — ``Mach service "com.apple.windowserver.*" is refused: Apple's `com.apple.` services can reach the
clipboard or the keychain, or open apps outside the box`` — and a `register` prefix wider than `org.chromium.*`
is not merely untidier: holding it lets the box take any name under it before a host program, which can stop
a Chrome outside the box from starting while the box runs.

`register` and `lookup` are separate grants and both are needed; a table carrying one reads as done.

**And the browser needs a spawn permit, which no table grants.** Measured on 0.4.1 from a Pi Central session
running this profile: the server started, answered, and then

```
shell:spawn  /Applications/Google Chrome.app/Contents/MacOS/Google Chrome   <default-deny>
```

The same profile, with only that Chrome rule added, still failed in the next run - on a different binary:

```
shell:spawn  .../chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell
fs:read      ~/Library/Caches/ms-playwright
```

`--headless` does not run Chrome. Playwright's launch code reads
`options.headless ? "chromium-headless-shell" : "chromium"`, so the first rule admitted nothing in the
configuration the reader actually had. One permit per engine is the only shape that covers `--browser`: five
binaries, counting Firefox's own Nightly build and its GPU helper, and WebKit's `pw_run.sh` launcher that then
execs `Playwright.app`. There is no system-Firefox channel in Playwright, so `/Applications/Firefox.app`
cannot substitute for its Nightly.

Match the directory prefix, not the revision. Playwright pins a revision in `browsers.json` and downloads a new
one on upgrade, so a rule naming one build silently stops admitting anything the next time - and the report is
`Executable doesn't exist`, which names the browser and not the policy.

Firefox's Mach names are not Chromium's either. Read out of the shipped Nightly binary, they are
`org.mozilla.machname.<pid>` and the `org.mozilla.plugincontainer` shared list those processes use. A profile
carrying only `org.chromium.*` starts Firefox and then aborts it as the processes fail to find each other.

Box generates a `shell:spawn` permit for each server's own program and for each `[tool]`, and none for a
program those start. `[mcp.<name>].filesystem` bounds the server's own file operations and a spawn is not one,
so this is `policy.dw`'s business and there is no table that can express it. Three grants, each one alone
reading as the fix: the bundle `read`, the `mach` table, and the spawn permit.

An exact `program_path`, not `program`: Box's own generated rules pair the two, but the path alone identifies
this binary, and a rule on the name would admit anything else called `Google Chrome`.

**What this repository does.** `[mcp.playwright.filesystem]` carries two optional, macOS-only reads - the
Google Chrome bundle and `${{ home }}/Library/Caches/ms-playwright` - so every engine `--browser` can select
has its files. `[mcp.playwright.mach]` carries Chromium's rendezvous prefix and Firefox's `machname` and
`plugincontainer`, each under both `register` and `lookup`. `policy.dw` carries seven spawn permits, one per
engine binary, every pattern anchored at the Playwright cache or the Chrome bundle.

Two details are load-bearing and both are easy to lose:

- **`optional = true` is not tidiness.** Measured: an absent path in a server's `read` list resolves with
  no complaint, so a bare path on a machine without Chrome grants nothing while reading as a grant. An
  absent `optional` entry is dropped from the resolved table; a present one is kept.
- **No `[mcp.playwright.network]` table.** Containment is the default and sets `HTTPS_PROXY`. Turning it
  off would give the browser a direct connection with no gateway decision and no record.

`render-grants-the-browser-to-the-mcp-server-that-starts-it` reads the rendered text and refuses a bare
path or an `exec` list, and `render-grants-the-browser-its-mach-services` refuses a `mach` table that is
missing either grant or widened past the rendezvous prefix.
`merged-mcp-server-holds-the-browser-grant-and-keeps-its-egress-contained` asks Box for the resolved table,
for the same two properties plus the Mach grants, because the text check cannot see the merge.

---

## 22. A secret source's `[protect]` path covers a whole folder, and git's identity lives in one

`[protect] paths` is how a secret source keeps its own sign-in away from every workload. Box refuses
*each grant* that reaches a protected path — and it also refuses to **copy** from one:

```console
$ box profile show <name>     # plugin protects ${{ home }}/.agent, profile copies ~/.agent/gitconfig
box: error: ... `storage.files[11] source`: ~/.agent/gitconfig lies in ~/.agent, a path
            that the plugin keychain lists in `[protect] paths`, which the box keeps from
            every workload; box copies no file from there
```

Three symptoms, one cause. With the folder protected, a boxed session could not:

- **author a commit as anyone** — `GIT_CONFIG_GLOBAL` pointed at `~/.pi/agent/gitconfig`, which does
  not exist on this machine and which nothing created. A missing global config is not an error to
  git, so the git pack's `Box Workload <workload@example.invalid>` was used silently.
- **read its SSH key**, which is `~/.agent/ssh/...` — and which git also needs for `gpg.format = ssh`
  commit signing, since `user.signingkey` names that file.
- **read `GH_CONFIG_DIR`**, which was `~/.agent/gh`.

**What this repository does.** The plugin protects its **database file**, not the folder:

```toml
paths = ["${{ home }}/.agent/agent.keychain-db", "${{ home }}/Library/Keychains"]
```

That is sufficient rather than a weakening. The reader names the keychain file explicitly
(`PI_CENTRAL_KEYCHAIN`, defaulting to `~/.agent/agent.keychain-db`), so it never consults a search
list and needs no folder deny. Measured: with the narrowed list, both the `litellm` and
`gh:github.com` items still resolve by file. The folder stays closed to every workload through the
profile's own `[filesystem] deny`, which is the list that binds the agent's Read tool as well.

Falsified by restoring the folder: Box refuses the profile outright with the message above, and
`merged-git-identity-is-copied-and-git-points-at-it` fails.

## 23. SSH does not travel into a box, and the reason is the pack, not a missing grant

The tempting claim is "a box has no ssh". It is wrong, and it is the kind of quotation from a pack's
comment that this repository's documentation rules warn about. Measured: `[tool.ssh]` with
`command = ["/usr/bin/ssh"]` is accepted, and the ssh tool appears in the merged `box_toml` — a
declared tool gets its own leaf sandbox *with* an `exec` grant.

What actually happens is that the git pack rewrites the URL, and says so in its own `pack.toml`:

```toml
GIT_CONFIG_KEY_0   = "url.https://github.com/.insteadOf"
GIT_CONFIG_VALUE_0 = "git@github.com:"
```

So `git@github.com:` becomes an HTTPS remote before ssh is ever considered. A profile can force SSH
back, but that is a deliberate act with consequences: `~/.ssh` is a denied credential store, and Box
refuses a grant that encloses one.

**What this repository does.** It works *with* the rewrite instead of against it, because the host
already reaches GitHub this way today. So git inside the box pushes over HTTPS using the token the
host's `gh auth login` already stored:

```toml
[egress.github]
destinations     = ["github.com"]
secret.ref       = "keychain://gh:github.com"
secret.env       = "GIT_GITHUB"
secret.placement = "basic_auth"   # git sends a token as a password pair
secret.inject    = "always"       # and only after the server asks, so phantom would never fire
```

Two shapes for one credential: git wants `basic_auth` + `always`, the GitHub API wants a `token `
prefix. `gh:github.com` feeds both, because `gh auth login` is what rotates it.

`codeload` deliberately stays on its own anonymous route. `inject = "always"` attaches the credential
to **every** request to its destinations, so folding archive downloads in would send a token to a host
that asked for nothing. The cost is that `gh release download` is unauthenticated; the token never
leaves the two hosts that need it.

## 24. `node_modules/.bin` on PATH silently drops the MCP server

Box refuses to declare an MCP server whose inherited `PATH` holds a folder inside the workspace, and
it **skips** the server rather than stopping:

```console
mcp.skipped: ... your PATH directory <repo>/node_modules/.bin lies in the workspace, <repo>;
             a server inherits your PATH
```

Under an npm script, npm prepends exactly that. So `npm run check:host` resolved a staged profile with
**no** MCP server, while the identical command under plain `node` found it — the two entry points
disagreed, and the npm one is the one the README documents.

**What this repository does.** `withoutDependencyBins` strips every `*/node_modules/.bin` entry from
the PATH the checks hand to Box. By name rather than by path: any dependency bin folder inside a
workspace is refused for the same reason, and the checks have no business depending on one.

## 25. A missing pack produces "No permit policy matched", not a missing-file error

`gh` was installed, correctly routed, and refused anyway:

```console
effect denied ... No permit policy matched this request
```

The cause was that `packs` named `@box/pi` and `@box/git` but **not `@box/gh`**. Without that pack
there is no `[tool.gh]` table, and a tool table is what Box turns into the `shell:spawn` permit that
admits the program. So the program exists, the route is right, and every call is refused.

Two things make this expensive:

- **Nothing reports the absence.** A pack that is not listed produces no warning and no
  "left out" line. `[tool.<name>] left out: <program> not found` is the message for a *listed* pack
  whose program is missing — the opposite case.
- **The message reads as a policy that is too narrow.** Measured from a real session, the agent's
  conclusion was to widen the policy and add an `env://GH_TOKEN` route, both of which would have been
  wrong edits to a profile that needed one word in `packs`.

**What this repository does.** `packs = ["@box/pi", "@box/git", "@box/gh"]`, and
`merged-every-tool-the-routes-need-can-actually-run` asserts a `[tool]` table **and** a spawn permit
pinning the resolved program path for both `git` and `gh`. Falsified by removing `@box/gh`: the check
fails naming the pack to add.

## 26. `/usr/bin/git` is an xcselect shim, not git

On a machine with no Homebrew git, `@box/git` resolves the tool to
`/Library/Developer/CommandLineTools/usr/bin/git` — a real arm64 binary, so the table is accepted and
a `shell:spawn` permit is generated for it. But `/usr/bin/git`, which is what the shell's
`PATH=/usr/bin:/bin` finds first, is a **two-architecture shim** that loads `libxcselect` and chooses
a toolchain at run time. Under the sandbox that is the file behind:

```console
rosetta error: Failed to open libRosettaRuntime
```

A permit pins a resolved `program_path`, so pinning a shim pins a program that never executes.

**What this repository does.** It asserts the resolved program is not `/usr/bin/git` and says to
install a git of its own. It does **not** silently rewrite the pack's resolution: which binary the
pack finds is Box's decision, and a profile that quarrelled with it would be granting a path the pack
does not start.

The durable fix is `brew install git`, so the pack resolves `/opt/homebrew/...` and the shell's
`PATH` no longer reaches the shim first. That is a host change and is left to the operator.

## 27. `gh auth login` stores a `go-keyring-base64:` wrapper, not a token

A route reading the item `gh:github.com` gets this, not a token:

```console
$ security find-generic-password -ws 'gh:github.com' ~/.agent/agent.keychain-db
go-keyring-base64:Z2hvX2Jzd0d3N3AyUHFmb3ZEY2luN0ZCdmlYNWFWSnNmMERCOWtQ
```

gh decodes that itself, inside its own process on the host — so on the host nothing looks wrong:

```console
$ GH_CONFIG_DIR=~/.agent/gh gh auth status
  ✓ Logged in to github.com account sven1103-agent (keyring)
```

A secret source that hands the raw item to Box therefore sends
`Authorization: token go-keyring-base64:Z2hvX2...` to github.com. The answer is a 401, in a run whose
routes, keychain item and token scopes are all correct, so it reads as a token that was never set up.

**What this repository does.** `plugin/keychain/keychain-secret` decodes the wrapper before printing,
and only that prefix. Provider keys are plaintext and pass through byte for byte — the reader must not
decode everything, or every provider key breaks instead. Both halves are asserted by
`reader-unwraps-a-go-keyring-item-and-leaves-plaintext-alone`, which drives the reader through a
stand-in `security` so the property holds on a machine with no gh login.

## 28. `[agent.env]` REPLACES a route's placeholder, so "declaring" the variable breaks the route

Box puts a placeholder for every route's credential into the whole box, and swaps the real one in on
the way out. `[agent.env]` is a literal table, and a literal wins. Measured both spellings:

```toml
[agent.env]
GH_TOKEN = "PLACEHOLDER"    # reaches the workload verbatim; the gateway then has no placeholder to swap
GH_TOKEN = "${GH_TOKEN}"    # passes through unexpanded
```

`{ from = "env:GH_TOKEN" }` is refused outright, and the message is the useful one:

```console
box: error: `agent.env.GH_TOKEN` would give the workload the host's `GH_TOKEN`,
            which a route or a server names as its credential
```

So the well-meant line "declare the variable so the agent can use it" defeats the route silently, and
the failure is a 401 that names neither the line nor the route. Box's own words: *"Every process in the
box can use every route… the agent, each tool, each stdio MCP server, and the Shell… get the same
placeholders."* Nothing needs declaring.

**What this repository does.** `[agent.env]` sets no route placeholder.
`merged-does-not-shadow-a-route-placeholder-in-agent-env` fails if one reappears, and it is falsified
by adding the literal.

---

## 29. The outside checks cannot see the failures an operator meets

Every check in `checks/` reads a **resolved profile** or drives the reader on the host. That is enough
to prove a profile is well-formed, and it is not enough to prove a session works. The four defects
found in a row — the missing `@box/gh` pack, the xcselect git shim, the `go-keyring-base64:` wrapper,
the `[agent.env]` placeholder shadow — were each invisible to a suite that reported 43 passes, and each
cost an install-and-relaunch cycle to find.

The reason is structural, not a gap in care: `box run` cannot start a workload from inside a sandbox
(C1), so a suite that runs under one can only reach B0111 and stop. A check that cannot start a session
cannot test a session.

**What this repository does.** `bin/selftest.sh` builds a **throwaway profile** from the real one —
same packs, routes, plugin and storage rows, so the same grants and the same credential — and replaces
only `[agent] command` with `checks/selftest/inside-box.sh`. That script asks the box directly: which
git binary is on PATH and does it run, is the identity the operator's or the pack's fallback, does `gh`
start, is the credential a box placeholder rather than a literal, and does `gh api user` authenticate.

It exits with its failure count, and each line names the fix, because the last four rounds each ended
in a message that named neither the cause nor the repository that owns it.

Two rules a check of this kind has to keep, and both are asserted statically:
`selftest-asserts-the-variables-the-profile-provisions` (it must read a variable a route actually
provisions, or it reads an empty string and reports health) and `selftest-never-prints-a-secret` (its
output goes to a terminal and then into a bug report, so it prints a length or a first-16 slice).

**Ordering matters too.** The script must be copied outside the checkout before Box will run it:

```console
box: error: `/.../checks/selftest/inside-box.sh` lies under the write grant `[agent]`, so the workload
            can replace it
```

Box is right: the project is the agent's write grant, so a command inside it is a command the workload
can swap between the integrity check and the launch. The copy lives in
`~/.local/share/pi-box-profile/`, for the same reason the keychain reader lives in `~/.local/bin`.

---

## 30. `/bin/sh` cannot be the agent command, in two separate ways

A self-test that names `/bin/sh` as the box's agent command dies before its first line, and both
reasons are invisible from the profile resolving cleanly:

```console
Error opening /private/var/select/sh: Operation not permitted
Failed to exec /bin/bash as variant for /bin/sh (1: Operation not permitted).
```

1. **`/bin/sh` is a two-level shim.** It execs `/bin/bash` through `/private/var/select/sh`. Box
   follows the first link and fails on the second.
2. **Naming `/bin/bash` is not enough either.** The pack grants `exec` on node alone, so the agent's
   sandbox reaches no shell at all. `command = ["/bin/bash", ...]` resolves, validates, and dies.

Both are needed: `command = ["/bin/bash", ...]` **and** `/bin/bash` merged into the existing
`[agent.filesystem] exec` list. Merged, not appended — a second `[agent.filesystem]` header is a TOML
parse error rather than an addition.

3. **And the script still has to be readable.** `/bin/bash` then starts and cannot open its own
   argument, because the agent's grants cover the project, node, pi and the box's storage, and nothing
   under `~/.local/share`:

   ```console
   /bin/bash: /Users/.../selftest-inside-box.sh: Operation not permitted
   ```

   One `read_file` entry on the exact file is the narrowest grant that works; `read` on the folder
   would hand the agent every sibling kept there.

This is also why a pi session's shell is `BOX_SHELL_PATH`: `@box/pi` says the box cannot run
`/bin/bash` directly, so pi's bash tool is routed through the pack's own alias. The self-test needs no
shell features, so a real binary plus a grant is enough.

`selftest-profile-can-actually-execute-its-command` fails if either half is dropped. Both halves were
found by running the self-test, not by reading it.

---

## 31. A tool does not run in the agent's sandbox, and is not on the agent's PATH

The self-test's first version called `git --version` directly and reported, on a real run:

```
FAIL  git: not on PATH. Install it (brew install git) so @box/git resolves a real binary.
FAIL  gh: not on PATH. Add @box/gh to packs
```

Both were true, and the conclusions were wrong. The same run's disclosure listed `[tool.git]` at
`/opt/homebrew/Cellar/git/2.56.1/bin/git` and `[tool.gh]` at `.../gh/2.106.1/bin/gh`, each with a
valid spawn permit. The cause is structural:

- **The agent's PATH is `/usr/bin:/bin`, and its `read` list does not include `/usr/bin`.** Measured
  from the resolved `box_toml`.
- **A bare program name is resolved and run by Box's Shell**, in that tool's own sandbox — not by the
  agent, and not in the agent's sandbox. `shell:spawn` is decided once per program, and the program
  runs under its `[tool.<name>]` table.
- That is why pi's bash tool is `$BOX_SHELL_PATH`: `@box/pi` says the box cannot run `/bin/bash`
  directly, so pi's shell goes through the pack's alias, and every tool call with it.

**Consequence for anything that measures a box.** A probe that runs beside the agent tests something
no session does. The only faithful measurement is `$BOX_SHELL_PATH -c '<command>'`, which is exactly
what a session's bash tool issues. `selftest-reaches-tools-through-the-box-shell` fails if the
self-test calls a tool directly, or stops reading `BOX_SHELL_PATH`.

**And `BOX_SHELL_PATH` survives an `[agent] command` override**, because `@box/pi` sets it in its own
`[env]` and the profile does not touch it. That is what makes the throwaway profile able to dispatch
to tools at all.

---

## 32. A config the git tool must read cannot live in the agent's storage

`GIT_CONFIG_GLOBAL` pointed at a file copied into the agent's directory, and git answered:

```console
$ git config --global user.name
fatal: unable to access '.../storage/<profile>/default/agent/pi/gitconfig':
       Operation not permitted
```

The file was there. The problem was which sandbox needed it: `git` runs as a **tool**, in its own
sandbox, which reaches only what `[tool.git.filesystem]` lists. The agent's directory is not in that
list — and a grant on the agent's side does not reach a tool's sandbox any more than a tool's reach
reaches the agent.

Box's own mechanism for this is a tool's storage: `.../default/tool/<tool>/<dir>/`, which the agent
cannot reach and the tool reaches only through its own entries.

```toml
[tool.git.storage]
directories = ["config"]

[[tool.git.storage.files]]
source = "${{ home }}/.agent/gitconfig"
target = "config/gitconfig"
mode = "copy"          # a tool's row STATES its mode; without it Box refuses the row
optional = true
sync = true

[tool.git.filesystem]
read = ["${{ storage.config }}"]

[tool.git.env]
GIT_CONFIG_GLOBAL = "${{ storage.config }}/gitconfig"
```

Two Box refusals worth knowing, both measured: a tool's row needs `mode` (`tool.git.storage.files[0]
needs mode`), and its target must start with one of its own `directories` (`target = "pi/gitconfig"`
starts with `pi`, which `[tool.git.storage] directories` does not name).

`merged-git-identity-is-copied-and-git-points-at-it` derives the row's target from
`GIT_CONFIG_GLOBAL` rather than matching a literal, and separately requires the git tool's `read` to
reach it — because those are the two ways this fails, and each passes on its own.

## 33. A self-test can report a PASS for a failure, and did

The first working self-test run printed:

```
FAIL  git: 'git --version' through the box shell returned ''
PASS  git identity file: .../gitconfig names 'nothing'
PASS  git identity: git reports fatal: unable to access '...': Operation not permitted
```

Three faults in the reporting, and the last is the dangerous one:

- **An empty result was reported as a version mismatch.** The message said "Install it (brew install
  git)" for a box whose disclosure showed git installed — the wrong instruction from the right
  evidence.
- **A file check passed on "nothing".** It grepped for `name =` and reported whatever it found,
  including an empty string, as a pass.
- **git's own error text was accepted as an identity.** The `case` matched `fatal: ...` against the
  success branch, so the worst possible outcome — git cannot read its config — came out as `PASS`.

**What this repository does.** The identity check matches `*fatal*`, `*unable*`, `*Operation not
permitted*` and `*denied*` BEFORE the success branch; the file check fails when the name is empty; and
an empty `git --version` says the tool did not start rather than naming an install.

The general lesson is the one worth keeping: a self-test that can print `PASS` for an error is worse
than no self-test, because it converts a defect into evidence of health.

---

## 34. A grant on the run's storage is dropped on a fresh box

The identity file was copied into the agent's storage and the git tool given a read on that folder:

```toml
[tool.git.filesystem]
read = ["${{ storage.pi }}"]
```

It worked on a box that had already run, and failed on a fresh one:

```
! dropped /.../storage/<profile>/default/agent/pi from tool git: not on this host
```

Box resolves grants at start-up and drops one whose path is absent on the host. On a first run the
storage folder is created *later* in the same start-up, so the grant is gone, git reads no config, and
the failure surfaces only after the self-test — as `GIT_CONFIG_GLOBAL is unset in the git tool's
environment`.

This is the worst kind of shape: correct on a developer's machine, wrong on the operator's first run.

**What this repository does.** The identity travels in `[tool.git.env]` as `GIT_AUTHOR_NAME`,
`GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME` and `GIT_COMMITTER_EMAIL`. A later `[tool.git.env]` overrides
the pack's values, and an environment variable needs no path to exist. `GIT_CONFIG_GLOBAL = "/dev/null"`
because with those four set git needs no file — and that also keeps the host's own `~/.gitconfig` out
of the box.

The values are read by `bin/render.mjs` from the operator's `git config --global`, so no identity is
hardcoded in the template. `merged-git-identity-is-the-operators-not-the-packs-fallback` fails on the
pack's placeholder, on an empty value, or on an author/committer disagreement.

A tool's own storage (`[tool.<name>.storage]`) would avoid all of this and is **not available to a
profile**: it is documented for a tool table's full form, but the CLI drops the table, so `box.toml`
carries no `[tool.git.storage]`, nothing creates the folder, and its copy row never materialises.

---

## 35. A tool's environment is not the agent's, so a self-test cannot read its variables

The self-test reported:

```
FAIL  git identity variable: GIT_AUTHOR_NAME is unset in the git tool's environment
```

The value was present the whole time — in the **git tool's** environment, which is a different
environment from the one the self-test runs in. `[tool.git.env]` is delivered to the process Box starts
for that tool; the agent's environment, and the box's Shell, do not carry it. A `shell:spawn` decision
starts the tool with its own table's variables, and nothing copies them back.

**Consequence.** Any question about what a *tool* will do has to be asked of the tool. For the author of
a commit that means `git var GIT_AUTHOR_IDENT`, run through `$BOX_SHELL_PATH` so it lands in the tool's
sandbox:

```console
$ git var GIT_AUTHOR_IDENT
sven1103-agent <sven1103-agent@users.noreply.github.com> 1796583908 +0100
```

That is the same value git would stamp on a commit, which is the thing under test — not a variable that
happens to be in reach.

`selftest-asks-git-for-the-identity-not-the-shell` fails if the self-test reads `GIT_AUTHOR_NAME` out of
the agent's environment.

This is the third defect in this self-test of the same shape: a probe that measures the environment it
runs in rather than the environment the software runs in. The `/bin/sh`-in-the-agent's-sandbox mistake
and `git: not on PATH` were the first two.

---

## 36. A formatter can lose the error it is meant to report

One in-box run printed `PASS  gh:` with no version immediately after matching the version's
`gh version ` prefix. The value was present; a separate `head` invocation in the agent handled
printing it. The same run said `git printed nothing` after formatting the captured error through
`head` and `tr`. That line did not establish whether Git wrote an error.

Git can write the identity refusal entirely to standard error. Measured with `tmp` set to an empty
temporary directory, running outside any repository:

```console
$ env -i HOME="$tmp" PATH="$PATH" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 \
    git -c user.useConfigOnly=true var GIT_AUTHOR_IDENT >out 2>err
$ echo $?
128
$ wc -c out err
       0 out
     316 err
     316 total
$ head -1 err
Author identity unknown
```

**What this repository does.** The self-test merges the streams inside the Box shell, saves the status
immediately and uses Bash built-ins to format output. On a failed author lookup it also asks Git
which identity settings are visible and retries one lookup with explicit identity options. That retry
is a diagnostic, not a pass or a change to the profile. The fixture in `checks/static/profile-shape.mjs`
reproduces the lost formatting with no `head` or `tr` on `PATH`.

---

## 37. git reads the environment before any config, and the pack fills it

A self-test that passed every other property reported:

```
FAIL  git identity: git returned the pack's placeholder: Box Workload <workload@example.invalid>
```

The profile was setting the identity. It was setting it where git does not look first. Measured on git
2.56.1, with `@box/git`'s own four variables in the environment:

```console
$ GIT_CONFIG_GLOBAL=g.cfg git var GIT_AUTHOR_IDENT          # g.cfg holds user.name = Config Name
Config Name <config@example.invalid> 1796627740 +0100

$ GIT_AUTHOR_NAME='Box Workload' GIT_AUTHOR_EMAIL='workload@example.invalid' \
    GIT_CONFIG_GLOBAL=g.cfg git var GIT_AUTHOR_IDENT
Box Workload <workload@example.invalid> 1796627740 +0100

$ GIT_AUTHOR_NAME='Box Workload' ... git -c user.name='Dash C' -c user.email='dashc@example.invalid' var GIT_AUTHOR_IDENT
Box Workload <workload@example.invalid> 1796627740 +0100
```

The environment wins over both config and `-c`, and the pack sets it for every git call in every box.
Three earlier attempts at this were designed around the opposite assumption — that config outranks or
matches the environment — and each looked correct.

**What this repository does.** `[tool.git.env]` replaces the four identity variables, which is the only
table that outranks the pack's. Nothing else is named there: an `env` table overrides key by key, so the
pack's `GIT_CONFIG_COUNT` and its two `url.https://github.com/.insteadOf` entries still reach git.

---

## 38. `box run` takes the working directory from the caller, and a profile cannot set it

The same self-test, run one directory away from a linked worktree:

```
FAIL  git identity: baseline (exit 128: fatal: gitfile does not point to a valid repository:
     /Users/sven1103/git/pi-central/pi-central-release-0.18.0/.git)
```

Nothing was wrong with the worktree, the identity, or the profile. The box's agent started in the
directory the operator ran `box run` from, git walked up from there, found a `.git` **file** that names
metadata in a sibling checkout, and could not read the sibling — it is outside this profile's grants.

A profile may not answer this:

```console
$ box profile show t
box: error: profile.toml:447: a profile holds no `[agent] workspace`, because `box run` sets it for
            each run
```

**What this repository does.** `bin/selftest.sh` changes into a fresh `mktemp -d` before `box run`, so
the checks never depend on where the operator happened to be standing. A real session has the opposite
requirement — it should start in the project — which is why this belongs in the self-test rather than in
the profile.

The general lesson is worth keeping: a self-test whose result depends on the caller's directory is
measuring the caller.

---

## 39. A copied private key arrives with a mode, and `ssh-keygen` reads the mode before the key

A signing key copied into the box's storage is only usable if its permissions survive the copy.
Measured on the host:

```console
$ chmod 644 key && ssh-keygen -Y sign -f key -n git payload
@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
@         WARNING: UNPROTECTED PRIVATE KEY FILE!          @
@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@
Permissions 0644 for 'key' are too open.

$ chmod 600 key && ssh-keygen -Y sign -f key -n git payload
Signing file payload
Write signature to payload.sig
```

Box derives the copy's mode rather than preserving it exactly — `source_mode & 0o755 | 0o600`, read from
`crates/cli/profile/src/storage_files.rs` and asserted by `merged-signing-key-is-copied-and-stays-private`.
So `0600` survives, `0644` survives as `0644`, and a `0755` source becomes `0755`.

**Why this hides.** git reports the refusal as a failed commit, so the reader looks at the key path, the
passphrase and `gpg.format` — everything except the mode, which is a property of the file rather than of
the configuration.

**What this repository does.** The self-test makes a signed empty commit and reports git's `%G?`
character: `G` good, `B` bad, `N` unsigned. Matching `G` exactly matters — a loose `*G*` pattern also
matches text around the verdict.

---

## 40. A key cannot be granted where it lives, so it must be copied

Pi Central's own agent root keeps its key at `~/.agent/ssh/github_login_ed25519` with a
`core.sshCommand` wrapper that points `ssh` at it with `-F`. Neither half transfers to a box:

- **`~/.agent` is denied** by the profile's `[filesystem]` list, for every workload including the
  agent's own Read tool, so the key is not there to be read.
- **Box refuses a grant that reaches a credential store**, so re-opening the path for the git tool is
  refused rather than merely unwise.
- **`core.sshCommand` is treated as running a program** by Box's tool grammar — it is listed with git
  hooks and aliases as an effect that "runs a program" — so pointing it at a wrapper would be a second
  thing to permit.

**What this repository does.** The key is **copied out of the agent tree** — but NOT into the box's
storage, which trap 44 covers: a grant under storage is dropped before the folders exist. It goes to
`~/.local/share/pi-box-profile/signing/`, written by `bin/install-signing.sh`, and the transport is HTTPS
with the token route. The key is used only for signing, which never touches the network.

---

## 41. The agent's sandbox and the Shell's sandbox are two, and trying `/tmp` proves it

The signing check failed on a path the self-test had just made:

```
FAIL  git signing: git reports 'strands-shell: mkdir: policy denied this operation on
      '/tmp/pi-box-signing-check' [default-deny]: No permit policy matched this request.'
```

Two sandboxes are in play, and a path one can write is not a path the other can. The agent's grants cover
the project, node, pi and the box's storage; the Shell decides each command separately, and `/tmp` is
covered by neither. `$HOME` is not a shared answer either — it resolves differently in each.

**What this repository does.** The scratch repository is made **by the Shell**, in a directory the Shell
itself creates (`d=$(mktemp -d)`), so no path crosses the boundary. This is the same shape as trap 31:
a tool does not run where the agent runs, and a probe that measures one of them is measuring the wrong
thing.

## 41a. The one directory the Shell is granted is the workspace

Trap 41 fixed `mkdir /tmp/...` by asking the Shell to make its own directory. The next run:

```
strands-shell: mktemp: policy denied this operation on '/tmp/tmp.aaaaaa' [default-deny]
```

A bare `mktemp -d` uses `$TMPDIR`, which is `/tmp`. The Shell is granted neither `/tmp` nor `$HOME`; the
only place it shares with git is the **workspace**. So a scratch directory is made with a relative
template, `mktemp -d ./.pi-box-signing.XXXXXX`, and removed again.

Two denials, one mistake: choosing a path for the Shell instead of asking what the Shell may write.

**Why `$TMPDIR` is `/tmp` here: the Shell is a second sandbox, and it inherits nothing.** The first
explanation written down blamed Box's default. It was wrong, and it sent the next two attempts at a
fix in the wrong direction, so it is replaced rather than extended. Three measured facts:

- **A grant does not reach the Shell.** `[agent.filesystem]` is consulted for the agent's own file
  tools. Strands Shell runs in the box's *trusted* process and asks policy for each file operation
  instead. Box says so plainly (`editing-box-profile.md`): *"Filesystem grants and shell policy are
  separate"*, and *"an `fs:*` rule decides only the Shell and Monty"*. Granting a directory and
  then writing to it from the Shell gives:

  ```
  strands-shell: .../tmp/d2: policy denied this operation on
    '~/.cache/pi-box-profile/tmp/d2' [default-deny]: No permit policy matched this request.
  ```

  while the agent's own node wrote and `mkdtemp`'d in the same directory in the same run.

- **The Shell inherits no variable from the agent.** Measured, with `TMPDIR`, `TERM` and `LANG`
  all exported in the agent process: `$BOX_SHELL_PATH -c 'echo "x${TMPDIR-<unset>}"'` printed
  `<unset>` for each. So the Shell starts every command with no `TMPDIR` and `mktemp` falls to its
  hardcoded `/tmp` — not a hosted root, and held in memory for one command only.

- **A hand-picked temp directory gets no policy; declared storage does.** For `${{ storage.tmp }}`
  Box generates the four `fs:*` permits along with the agent's grants. For a path of this
  repository's choosing it generates none, so that route needs four authored rules.

`TMPDIR` does not have to be under the operator's home, and a path under `~/.strands` is not refused
for being there — it is the Shell's *lack of a permit* that refuses it, which is why the same
directory works once a rule names it.

**Two more facts decide the shape of any fix:**

- **Interpreter state does not persist between requests.** Each `sh`/`bash`/`zsh` command is a fresh
  brokered request, so a variable exported in one is unset in the next.
- **`mktemp` cannot generate a distinct name without `/dev/urandom`.** Strands Shell's vendored
  `mktemp` reads its suffix from that file (`strands-agents/shell`, `src/commands/mktemp.rs`). Box
  grants that read to the agent and to each tool, never to the Shell. Without a permit the read
  fails, the buffer stays zeroed, every `X` maps to character index 0 — `a` — and *every* invocation
  produces the same name. The first measurement of this looks like a working `mktemp`:

  ```
  mktemp -d   ->  .../agent/tmp/tmp.aaaaaa
  mktemp -d   ->  strands-shell: mktemp: File exists (os error 17)
  ```

  With one `fs:read` permit for `/dev/urandom`, the same two calls returned `tmp.iL31rh` and
  `tmp.0ic9MI`.

**What this repository does.** The agent keeps the `TMPDIR` the `@box/pi` pack already sets,
`${{ storage.tmp }}` — no `[agent.env]` override, so Box generates the grants *and* the permits, and
both name the same directory by construction. The Shell's copy is written by `shellCommandPrefix`,
restored on every run by a `[[storage.files.set]]` row under the `settings.json` copy:

```toml
[[storage.files.set]]
key = ["shellCommandPrefix"]
value = "export TMPDIR=${{ storage.tmp }}"
```

`profile/policy.dw` adds `urandom_read` for `/dev/urandom`, read-only and one file. No `exec` on the
temp directory anywhere: a temp directory that can be run from is an install location.

`render-gives-the-agent-a-temp-directory-it-can-reach` refuses a hand-picked `[agent.env] TMPDIR`, a
missing or non-`TMPDIR` `shellCommandPrefix` row, a prefix naming a different directory than the one
the rules cover, and a missing `/dev/urandom` permit. Each clause was reverted and watched to fail.

---

## 41b. A local MCP server cannot bind a port, and no profile key changes that

The profile permitted loopback for months on the strength of a note that said the rule let a listening MCP
server work. It never could. A server started with `--port` failed with:

```
LEAF-BIND FAILED: EPERM listen EPERM: operation not permitted 127.0.0.1:3165
```

Three measurements, one per guess at a fix, and every one of them `EPERM`:

| Guess | Result |
| --- | --- |
| `net.createServer().listen(3165, "127.0.0.1")` in the server's own sandbox | `EPERM` |
| the same in a **tool's** sandbox, which shares the boundary code | `EPERM` |
| a tool with `[tool.<name>.network] contain_egress = false` | `EPERM` — `AllowAll` renders outbound only |

The reason is in Box's source rather than in its documentation, and it is why no `[mcp.*]` or `[tool.*]` key
reaches it. The agent's network is `Network::Localhost { connect, listen }`, and `listen` is filled from
`[[agent.ingress]]` `workload_port` — the port the **box** binds outside the sandbox. A leaf gets the same
`connect` list and an **empty** `listen` (`crates/box/src/run/contain/boundary.rs`), and `Network::AllowAll`
renders `network-outbound` alone (`crates/containment/src/backend/macos/seatbelt.rs`). Box's own test names
the consequence: *"`[[agent.ingress]]` reaches the agent and no tool"*.

**The supported direction is the reverse: the agent listens, the box relays in.**

```toml
[[agent.ingress]]
listen        = "127.0.0.1:3131"
workload_port = 3123
```

Measured working: the agent listened on 3123 and a plain host `curl http://127.0.0.1:3131/` returned
`served-by-the-agent`. Two limits on that: `listen` and `workload_port` must differ on macOS — the agent
shares the host's network, so Box refuses one port for both — and an ingress reaches the agent alone.

**Shell's own `curl` refuses loopback regardless of policy.** A deny-only floor in Strands Shell refuses
any URL whose host is `localhost` or a private address (`crates/shell/src/floor.rs`), so `curl
http://127.0.0.1:3110/` answers `curl: access denied: 127.0.0.1` even with both permits in place. That is
the same shape as `/tmp` in 41a: it runs after policy and ignores permits. A real client — node's `http`
through `$HTTP_PROXY` — reaches the same service and gets `STATUS 200 BODY host-service-ok`, so the
permit is what admits it and the Shell's floor is what refuses `curl`. Use a client whose egress is
proxied rather than Shell's built-in `curl` when reaching a loopback service.

**`net:connect` is not the whole of a loopback client either.** With the connect rule present and no
`http:request` rule, the agent reached its own loopback port through the gateway and got:

```
http:request gate: policy denied this operation on '127.0.0.1:3125/mcp' [default-deny]
```

which arrives in the agent as `403 blocked by egress control` and reads like a rejected credential. Both
decisions are one permission from a client's point of view, so `policy.dw` carries both on the same hosts
and band, and `policy-permits-both-loopback-decisions` refuses a file where they disagree.

---

## 41c. A contained browser loads nothing, and the profile resolved the whole time

A session recorded `net::ERR_ACCESS_DENIED` for a `file://` page and `EPERM` for a loopback server, and
concluded that "loopback needs an egress destination for 127.0.0.1:<port>". Both halves of that were
wrong, and the second one would have cost another session to find out.

**The browser's traffic never reaches the gateway.** Measured on box 0.4.1 with the browser contained:

```
https://github.com     ->  net::ERR_NAME_NOT_RESOLVED
https://github.com     ->  0 mentions of github.com in records.jsonl, 0 net:connect for it
```

A contained leaf is rendered with `(allow network-outbound (remote tcp "localhost:<proxy>"))` and
nothing else - no resolver, no direct IP (`crates/containment/src/backend/macos/seatbelt.rs`). The proxy
is offered through `HTTPS_PROXY`, and **Chrome ignores that variable**: it reads a proxy from macOS
network settings or `--proxy-server`, and Playwright MCP exposes no flag for the latter. So a contained
browser cannot resolve a name and cannot open a socket, and no `[egress.*]` route or loopback permit can
change that, because the connection is refused before any policy decision exists.

`[mcp.playwright.network] contain_egress = false` renders `Network::AllowAll` - outbound to any IP host
plus the system resolver - and the same three navigations became `LOADED: GitHub`,
`LOADED: <title>`, `LOADED: loopback-probe`. The cost is that the browser bypasses the gateway
entirely: no decision, no injection, no per-request record.

**`file://` is a second, independent gate.** `--allow-unrestricted-file-access` unblocks the scheme, and
Box's own docs say so. The file then still has to be readable by the *browser*, which is judged against
`[mcp.playwright.filesystem]` and not against `[agent.filesystem]`:

```
file://<project>/page.html      ->  loaded, innerText read back
file:///private/tmp/page.html   ->  net::ERR_ACCESS_DENIED
```

Box adds the project to every declared server, so the rule is "write the page into the project". Widening
it to `$TMPDIR` or the operator's home would give a remote page a way to read what the deny list keeps
out.

**The other two errors in that record were diagnoses, not measurements.** `setsid` does not exist on
macOS at all, so the shell was not routing the spawn through it; `nohup` is refused as
`policy denied this operation on '/usr/bin/nohup'`, which is a policy refusal with a policy message.
And `/tmp` is refused for read and write, as everywhere; a log belongs in the project.

---

## 42. `git config --global` reads the human's file, and a wrong author is a successful commit

A box reported:

```
PASS  git identity: Sven Fillinger <sven.fillinger@qbic.uni-tuebingen.de> 1796630686 +0100
```

The check passed because it only asked whether git *could* author a commit. The answer was yes — as the
**operator**, not as the agent. The agent tree's `~/.agent/gitconfig` says `sven1103-agent
<sven1103-agent@users.noreply.github.com>`. The renderer had read `git config --global`, which in a
terminal with no `GIT_CONFIG_GLOBAL` set is `~/.gitconfig`: the human's name and work address.

Two properties made this survive four earlier attempts at the identity problem:

- **It is a success.** The commit is made, signed, and pushed; only the author is wrong, and no tool
  reports an author.
- **`--global` is ambient.** It follows whatever `GIT_CONFIG_GLOBAL` the invoking shell exports. In an
  agent shell that is `~/.agent/gitconfig` (the right answer by accident); in a plain terminal it is
  `~/.gitconfig` (the wrong one). The same checkout produced two identities depending on who ran it.

**What this repository does.** The agent tree's gitconfig is named explicitly and read with `--file`, so
nothing about the calling shell matters. An empty identity there is refused, because a fallback — the
pack's `Box Workload`, or the human's name — is again a valid commit by the wrong author.
`git-identity-comes-from-the-agent-tree-not-the-human` fails if `--global` returns or the refusal goes.

---

## 43. A tool's `PATH` names programs its sandbox does not grant

Signing a commit in a box gave:

```
error: cannot run ssh-keygen: No such file or directory
```

Both halves are true at once, which is why the message misleads. The git tool's environment carried
`PATH=/usr/bin:/bin:/opt/homebrew/bin`, and its sandbox granted read on `/opt/homebrew/Cellar`,
`/opt/homebrew/opt`, `/Library/Developer/CommandLineTools` and the workspace — **not `/usr/bin`**. The
program is on the PATH the tool publishes and is not in the grants the tool enforces, so the spawn fails
looking for a file that is right there.

`@box/git`'s own grants are what shape this: it grants git's roots and the developer folder because that
is where *git* lives, and says nothing about git's helper programs. `ssh-keygen` is one.

**What this repository does.** A `[tool.git.filesystem] read_file` entry for `/usr/bin/ssh-keygen`.
`read_file` and not `read` on `/usr/bin`: the grant is one program, not the whole folder. `merged-git-tool-
can-execute-the-signing-program` walks the tool's own PATH against its own grants, so any other helper
that signing starts needing fails as a check rather than as a commit.

---

## 44. A grant under the box's storage is dropped, and signing blames the key

Signing reached the key and failed on it:

```
error: Couldn't load public key .../storage/pi-box-profile-selftest/default/agent/pi/signing/github_login_ed25519:
No such file or directory
```

The file was listed as `will copy` in the same profile. The grant that would let the **git tool** read it
was dropped a line earlier:

```
! dropped .../storage/<name>/default/agent/pi/signing from tool git: not on this host
```

This is trap 34 arriving from a new direction, and the reason it recurs is that it looks like a mistake
about the key rather than about ordering: grants are resolved when the run starts, storage folders are
created later in the same start-up, so a grant whose path is under storage is judged absent and dropped.
The agent could see the file; the tool could not.

**What this repository does.** The signing material is copied **outside the box**, to
`~/.local/share/pi-box-profile/signing/`, by `bin/install.sh` (via `bin/install-signing.sh`). That path
exists before the box starts, so both the grant and the read work. `~/.local/share` is neither the box
home nor the workspace, which are the two places Box refuses to run a program from and to grant a path in.

The check reads the grant from the **rendered** profile rather than from Box's resolution, because Box
drops a grant whose path is absent on the machine - and a machine that has not run the installer yet is
exactly the machine that needs to be told so.

---

## 45. `git config --list` shows no `GIT_CONFIG_COUNT` entries at all

A session, reading a box that was authoring commits correctly, reported:

> Notably absent: `user.name` and `user.email`

Both were present — as `GIT_AUTHOR_NAME`/`GIT_AUTHOR_EMAIL` in the tool's environment, which is the only
thing that outranks the pack's `Box Workload`. Measured on 2.56.1, with the identity delivered as
`GIT_CONFIG_*` entries:

```console
$ git config --get user.name
cfg-name                      # the entry IS read

$ git config --list
core.repositoryformatversion=0
... no user.* at all          # --list OMITS command-line config entirely
```

So `--get` sees them and `--list` does not, and every reader that asks git **for config** — a hook, a
script, `gh`, a person — sees nothing. The commit is still authored correctly, which is why the profile
looked right.

**What this repository does.** `GIT_CONFIG_GLOBAL` points at a real file,
`~/.local/share/pi-box-profile/signing/gitconfig`, written by `bin/install-signing.sh` from
`bin/gitconfig.mjs`. It is visible to `--list`, to `--show-origin`, and to any child process that
re-reads the config. The four `GIT_AUTHOR_*`/`GIT_COMMITTER_*` variables stay, because they are what
decides the author — the environment outranks the file, so stating both changes nothing about authorship
and fixes everything about visibility. The self-test asserts the **config** separately from the author,
because satisfying one is not satisfying the other.

Two parser traps found while checking it, both of which reported a correct file as broken:

- a gitconfig has `[section]` headers, not the `section.key = value` shape `git config --list` prints;
- git treats section and key names case-insensitively, so `gpg.ssh.allowedSignersFile` and
  `gpg.ssh.allowedsignersfile` are one key — a case-sensitive lookup found `undefined`.

---


## 46. A profile enables ingress by declaring a row, and refuses the flag that looks like the switch

`[[agent.ingress]]` is the only way an agent serves a port, and a profile CAN declare it. What a profile
must not do is turn it on:

```toml
[[agent.ingress]]          # right: the row is the switch
listen        = "127.0.0.1:3131"
workload_port = 3123
```

```toml
[experimental-features]
ingress = true             # WRONG: refused, and the refusal reads like the feature is unavailable
```

Measured on box 0.4.1:

```
`[experimental-features]` holds the unknown key `ingress`;
`[experimental-features]` holds `native-filesystem-policy`, `when`
```

The compiler sets `experimental-features.ingress = true` itself when a profile declares any ingress row
(`crates/cli/profile/src/compile.rs`), and `check_experimental_features`
(`crates/cli/profile/src/lang.rs`) permits only `native-filesystem-policy` in a profile's table. The
`ingress` field lives in the **box record** (`crates/box/src/record/config/mod.rs`), which is what the
compiler writes, not what the operator writes.

**Why this is a trap and not a detail.** The refusal names the key it does not accept, so the natural
reading is "a profile cannot enable ingress at all" - which is false, and it is what this repository
briefly recorded before the schema was read. Any future "the docs say ingress, but Box refuses it"
needs `fullbox.toml` checked before the conclusion: the row goes in `[[agent.ingress]]`, the flag never
does.

**A leaf still cannot listen.** Nothing here changes that: Box's own test is named
*"`[[agent.ingress]]` reaches the agent and no tool"*, and a leaf's `Network::Localhost.listen` is empty
however many rows the profile declares. An MCP server or tool cannot be the listener; only the agent can.

---

## A loopback destination resolves as a route, and the connect is refused anyway

A gateway on `127.0.0.1` looks reachable: `box profile show` accepts a route whose destination is
`127.0.0.1:8080` and renders both permits for it.

```console
$ BOX_HOME=/tmp/bp-probe BIFROST_LOCAL_API_KEY=probe box profile show --full pi-box-profile
exit: 0

[egress.bifrost-local]
destinations = ["127.0.0.1:8080"]

@id("route_bifrost-local_connect") permit (... net:connect ...) when { host == "127.0.0.1" && port == 8080 };
@id("route_bifrost-local_request") permit (... http:request ...) when { context.input.host == "127.0.0.1" };
```

The run fails before a packet leaves the box:

```console
$ box run pi-box-profile -- --print --provider bifrost-local --model "Mistral 5 Nano" "reply with the single word: ok"
Connection error.: connect EPERM 127.0.0.1:8080 - Local (0.0.0.0:0)
```

`EPERM` is the kernel refusing `connect()`, so nothing reached the service. Three attempts, each one
removing the obvious next guess:

| Attempt | Result |
| --- | --- |
| the route alone | `connect EPERM 127.0.0.1:8080` |
| the route, plus `context.input.port == 8080` in BOTH loopback rules, confirmed in `box profile show --full` | the same `EPERM` |
| the route, plus a listener on `3155` — inside the band `policy.dw` already permits | `connect EPERM 127.0.0.1:3155`, and the listener logged no request |

**Why.** The box admits network access only along the path through its own proxy, and a route, a
credential substitution and a run record all come from that path. A loopback connection never enters
it, so Box refuses it rather than govern it; `policy.dw`'s loopback band does not change that for the
agent.

**This is not the Playwright case.** pi reaches that MCP server over **stdio** — `command` and `args`
in `mcp.json`, a child process and pipes, no socket at all. The part that does reach loopback is the
browser, and it works because the profile sets `[mcp.playwright.network] contain_egress = false`, a
tool-and-MCP key that Box refuses for the agent ("never on a general client or an interpreter").

So the gateway this profile reaches carries a public HTTPS destination, which is what
`projection/routes.toml` names.
