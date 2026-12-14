# How to run MCP servers in a box

Box declares the servers in **your own** `~/.pi/agent/mcp.json`. The profile does not list them and does not
need to when you add one — it turns the import on, and Box generates each server's table from your file.

## Turn the import on, and understand why that line is required

```toml
[options]
pi.import-mcp = true
```

The pack's input **defaults to false**. A profile without that line starts pi with no MCP servers at all and
reports nothing: `box profile show` prints `pi.import-mcp "false" (default)` and lists no server, which reads
exactly like a machine that has none.

With it on, the resolved profile shows both the declaration and the file copy:

```
pi.import-mcp        "true"  (your profile)
copy ~/.pi/agent/mcp.json -> agent/pi/mcp.json (will copy)
mcp      playwright declared from ~/.pi/agent/mcp.json
```

Both lines are needed and do different jobs. The `mcp` line is Box's declaration: it writes the whole
`[mcp.playwright]` table — command, environment, npm cache inside the box's storage, filesystem grants and the
`deny` list. It does **not** put the file where pi reads it. That is the `copy` line, a `[[storage.files]]` row
in the profile, because the pack's import targets `agent/mcp.json` while `PI_CODING_AGENT_DIR` points at
`.../agent/pi`.

Without the copy row the box reports the server as declared and the session starts with none:

```
$ PI_CODING_AGENT_DIR=/tmp/empty pi mcp list
No MCP servers configured. Add them to /tmp/empty/mcp.json or .pi/mcp.json.

$ PI_CODING_AGENT_DIR=/tmp/with-mcp pi mcp list
playwright: connected, 25 tools (codemode, global)
```

## Add a server to your own mcp.json

Edit `~/.pi/agent/mcp.json` on the host. Nothing in this repository needs to change.

```json
{ "mcpServers": { "playwright": { "command": "npx",
  "args": ["-y", "@playwright/mcp@latest", "--isolated"] } } }
```

**No `--port`.** A local server cannot bind in its own sandbox, so a server configured to listen fails
with `EPERM` before it answers anything. Stdio is what Box declares a local server as, and it needs no
port. The next section has the measurement and the supported alternative.

Then check that Box sees it:

```sh
box profile show pi-box-profile
```

A static check cannot verify this, because whether the file arrives is a property of Box's resolution.
`the-agent-directory-receives-an-mcp-json` resolves the profile and asserts the copy target lands inside
`PI_CODING_AGENT_DIR` and that the server is still declared. It is a `host` check, so it skips without `box`.

## A server cannot bind a port, and what to do instead

`--port` is the obvious way to give an MCP server a socket, and in a box it fails. Measured on box 0.4.1,
a local MCP server's sandbox has no bind at all:

```
LEAF-BIND FAILED: EPERM listen EPERM: operation not permitted 127.0.0.1:3165
```

Three measurements, one per guess at a fix, all `EPERM`:

| What was tried | Result |
| --- | --- |
| `net.createServer().listen(3165, "127.0.0.1")` in the server's sandbox | `EPERM` |
| The same in a **tool's** sandbox, which shares the boundary code | `EPERM` |
| A tool with `[tool.<name>.network] contain_egress = false` | `EPERM` — `AllowAll` renders outbound only |

Box's own source gives the reason, and it is not a profile setting anyone forgot. The agent's network
is `Network::Localhost { connect, listen }`, and `listen` is filled from `[[agent.ingress]]`
`workload_port` — the port the **box** binds outside the sandbox to relay inward. A leaf gets the same
`connect` list and an empty `listen` (`crates/box/src/run/contain/boundary.rs`), and `Network::AllowAll`
renders `network-outbound` alone (`crates/containment/src/backend/macos/seatbelt.rs`). No key in a
profile reaches a leaf's `listen` list.

**The supported direction is the reverse.** Put the listener in the agent and let Box relay to it. The
agent's own process may bind, and inside `[[agent.ingress]]` the box binds `listen` on the host and
forwards each connection to `workload_port`:

```toml
[[agent.ingress]]
listen        = "127.0.0.1:3131"
workload_port = 3123
```

Measured working: the agent listened on 3123, and a plain host `curl http://127.0.0.1:3131/` returned
`served-by-the-agent`. This is also the only way a caller **outside** the box reaches anything inside it.

Two limits worth knowing before designing around it:

- **`listen` and `workload_port` must differ on macOS.** Box refuses otherwise: *"on macOS the agent
  shares the host's network, so the box and the agent cannot listen on one port"*.
- **An ingress reaches the agent, not a server.** Box's own test names it: *"`[[agent.ingress]]`
  reaches the agent and no tool"*. A leaf cannot accept an inbound connection at all.

So a server that insists on `--port` cannot be used in a box. A server that speaks stdio, which is what
Box declares a local server as, needs no port and is the shape this profile supports.

## What the loopback permit is actually for

The agent's **outbound** loopback, which is a real need and a different one. [`policy.dw`](../profile/policy.dw)
permits both decisions a loopback client needs — the gateway asks `net:connect` and then `http:request`:

- `localhost`, `127.0.0.1` and `::1`
- ports **3100–3199**
- nothing else on loopback

Measured points:

- **Playwright binds `::1`, not `127.0.0.1`.** `curl 127.0.0.1:<port>` returned nothing and `curl [::1]:<port>`
  returned 200 on the same run. A permit naming only `127.0.0.1` reads as correct and never matches.
- **A port outside the band is denied.**
- **`net:connect` alone is not enough.** Without an `http:request` rule the agent gets
  `403 blocked by egress control` naming the URL, which reads like a credential problem and is not one.
- **Box forbids loopback at every level**, including its own maximally permissive `open` policy. This is a
  narrow explicit exception, and `policy-grants-no-network` fails if it ever covers a non-loopback host or
  loses either bound.

To change the band, edit the two rules in [`policy.dw`](../profile/policy.dw) and re-run `bin/install.sh`.

## Grant a browser the server launches

An MCP server runs in **its own** sandbox. `[agent.filesystem]` grants do not reach it, and `box profile show`
does not list a server's grants. Without a grant on the server's own table the server starts and answers, and
then Chrome aborts before a page opens:

```
Library not loaded: @executable_path/../Frameworks/Google Chrome Framework.framework/
  Versions/<v>/Libraries/libaperitif.dylib
Reason: tried: '.../libaperitif.dylib' (blocked by sandbox)
```

Every `browser_*` tool then fails with `Target page, context or browser has been closed`, because they share
one launch. The profile carries the grant:

```toml
[mcp.playwright.filesystem]
read = [
  { path = "/Applications/Google Chrome.app", optional = true, when = "macos" },
]
```

**That grant alone is not enough on macOS.** A sandboxed process may register and look up no Mach service
that Box does not add itself, and Chromium hands its own ports between processes through
`org.chromium.Chromium.MachPortRendezvousServer`. So the profile also carries the table Box's own reference
gives for it:

```toml
[mcp.playwright.mach]
register = ["org.chromium.Chromium.MachPortRendezvousServer.*"]
lookup = ["org.chromium.Chromium.MachPortRendezvousServer.*"]
```

Six measured points:

- **`register` and `lookup` are different grants, and Chromium needs both.** One lets it own the rendezvous
  name, the other lets its own processes resolve it. A table with one of the two reads as a fix and leaves
  half the handoff refused.
- **Keep each prefix narrow.** `register` is the sharper end: a process holding a prefix grant can take any
  name under it before a host program does, and launchd then refuses that program. `org.chromium.*` would let
  the box shadow names a Chrome outside it uses, so each entry names its engine's service and stops.
- **Firefox's services are not Chromium's.** Firefox Nightly is not a Chromium build and does not use
  `org.chromium.*`. Read out of the shipped binary, the names it uses are `org.mozilla.machname.<pid>` for its
  content processes and `org.mozilla.plugincontainer`, which it also lists in its own
  `allow-shared-list`. Both are named, because `--browser firefox` selects that engine at run time.
- **A `com.apple.` entry is refused outright**, in any letter case, because Apple's services reach the
  clipboard, the keychain, and app launch. Measured on box 0.4.1: `Mach service "com.apple.windowserver.*" is
  refused: Apple's com.apple. services can reach the clipboard or the keychain, or open apps outside the box`.
  The profile would not load at all.
- **Every engine needs its own `shell:spawn` permit, and no table can grant it.** Box generates a
  `shell:spawn` permit for each server's *own* program and for each `[tool]`, and nothing for a program those
  then start. Measured on box 0.4.1 from a Pi Central session: the server started, answered, and the browser
  was refused as `shell:spawn <binary> <default-deny>`. `filesystem` bounds the server's own file operations
  and a spawn is not one, so it belongs in `policy.dw` — and there is one per engine, because `--browser`
  chooses among five binaries at run time:

  | Selection | Binary under `~/Library/Caches/ms-playwright` |
  | --- | --- |
  | `--browser chrome` | `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` (not in the cache) |
  | `--headless` (default) | `chromium_headless_shell-*/chrome-headless-shell-mac-arm64/chrome-headless-shell` |
  | `--browser chromium`, headed | `chromium-*/chrome-mac-arm64/Google Chrome for Testing.app/...` |
  | `--browser firefox` | `firefox-*/firefox/Nightly.app/Contents/MacOS/firefox`, plus its `Nightly GPU Helper` |
  | `--browser webkit` | `webkit-*/pw_run.sh`, which execs `webkit-*/Playwright.app/...` |

  **The default is the trap.** Playwright's own launch code reads
  `options.headless ? "chromium-headless-shell" : "chromium"`, so `--headless` alone runs the headless shell
  and *not* Chrome. A profile that permits only Chrome — the first thing anyone writes — admits nothing in the
  configuration a reader is most likely to have.

  Match on the directory **prefix**, not one build. Playwright pins the revision in `browsers.json` and
  downloads a new one on upgrade; a rule naming `chromium_headless_shell-1255` stops admitting anything the day
  1259 arrives, and the failure is `Executable doesn't exist` — a message about the browser, which sends a
  reader away from the policy. Every pattern therefore begins at `~/Library/Caches/ms-playwright/`, so a
  browser installed anywhere else is still refused.
- **`read` is the FILESYSTEM half of the grant.**- **`read` is the FILESYSTEM half of the grant.** A server table takes six lists and refuses `exec` **by name** — *"a stdio MCP
  server runs its whole toolchain through broad exec on macOS, so it states no `exec` list"*. Writing one is a
  profile Box will not load, and `render-grants-the-browser-to-the-mcp-server-that-starts-it` refuses it first.
- **Putting it in `[agent.filesystem]` changes nothing.** A grant there looks right, resolves, and leaves the
  browser exactly as blocked.
- **A bare path grants nothing on a machine without Chrome, and Box says nothing.** An absent path in a
  server's `read` list resolves without a word; `optional = true` is what keeps the entry honest, and
  `when = "macos"` keeps a Linux run from carrying a macOS path.
- **The network side needs no table.** A stdio server is gateway-contained by default, so Box sets
  `HTTPS_PROXY` for it. Chrome does not read that variable — it reads a proxy from macOS network settings — so
  the profile asserts the default containment and does not claim more.
  `merged-mcp-server-holds-the-browser-grant-and-keeps-its-egress-contained` fails if a table turns
  `contain_egress` off.

A different browser needs a different path in that list. Playwright's own `--browser` and `--executable-path`
flags are MCP *launch* options, so they belong in your `~/.pi/agent/mcp.json`, not here.

## What this does not cover

- A declared local server runs in the box with the keys in its own configuration, and the agent can read any
  environment key kept in that copy. Box's own pack warns about this; it applies to servers you add later
  without touching this repository.
- `--isolated` is the flag shape the checks were measured against. Other flags are your call, and nothing
  here verifies them — but `--port` is measured **not** to work, for the reason in the section above.
