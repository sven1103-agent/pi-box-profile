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

## The browser needs native egress, and `file://` needs a grant

Two gates decide whether the browser can open a page at all. Both were measured on box 0.4.1, and both
fail silently — the profile resolves, the server starts, and the page does not load.

### Gate 1: a contained browser has no network

A contained leaf is rendered with outbound reach to the gateway's own port **and no resolver**
(`crates/containment/src/backend/macos/seatbelt.rs`, `Network::Localhost`). The proxy is offered through
`HTTPS_PROXY`, and **Chrome does not read that variable** — it takes a proxy from macOS network settings,
and Playwright MCP has no flag for `--proxy-server`. So:

| Navigation | Contained | With `contain_egress = false` |
| --- | --- | --- |
| `https://github.com` | `net::ERR_NAME_NOT_RESOLVED` | `LOADED: GitHub` |
| `https://example.com` | `net::ERR_NAME_NOT_RESOLVED` | loaded |
| `http://127.0.0.1:<port>` | `net::ERR_ACCESS_DENIED` | `LOADED: loopback-probe` |

The proof that this is not a policy refusal: the run's `records.jsonl` held **no** `net:connect` and no
mention of either host. The traffic never reached the gateway, because there was no network stack to
reach it. That is why no egress destination or loopback permit helps, and why the profile sets:

```toml
[mcp.playwright.network]
contain_egress = false
```

**What that costs, plainly.** The browser's traffic bypasses the gateway: no `net:connect` or
`http:request` decision, no credential injection, no per-request record. Box emits one `egress:native`
line when the server starts, and that is the whole of its visibility. Filesystem reach is unchanged, so
the deny list still holds. If that trade is not acceptable for your threat model, delete the table and
accept that the browser loads nothing.

### Gate 2: `file://` needs the flag *and* a grant

`--allow-unrestricted-file-access` unblocks the **scheme**; the file then still has to be readable by
the browser, judged against the server's own `[mcp.playwright.filesystem]` table. With the flag set:

| Target | Result |
| --- | --- |
| `file://<project>/page.html` | loaded; `document.body.innerText` read back |
| `file:///private/tmp/page.html` | `net::ERR_ACCESS_DENIED` |

Box adds the project to every declared server, so a page written into the project opens and a page
outside it does not. Granting `$TMPDIR` or your home to the browser to widen that would hand a remote
page a way to read what the deny list keeps out — write the page into the project instead.

### What is *not* a cause, despite appearances

- **`setsid` does not exist on macOS at all**, so "the shell routes the spawn through setssid" is not a
  finding. `nohup` is refused for its own reason: `policy denied this operation on '/usr/bin/nohup'`.
- **`/tmp` is refused** for both read and write, the same way the Shell refuses it everywhere. A log file
  belongs in the project directory.
- **`curl` cannot reach loopback** even with both loopback permits, because Strands Shell's built-in
  `curl` has a deny-only floor on `localhost` (`crates/shell/src/floor.rs`). That is not the browser, and
  not an egress decision.

## What this does not cover

- A declared local server runs in the box with the keys in its own configuration, and the agent can read any
  environment key kept in that copy. Box's own pack warns about this; it applies to servers you add later
  without touching this repository.
- `--isolated` is the flag shape the checks were measured against. Other flags are your call, and nothing
  here verifies them — but `--port` is measured **not** to work, for the reason in the section above, and
  `--allow-unrestricted-file-access` is required for any `file:` page.
- The browser's own traffic is not gateway-checked once `contain_egress = false` is set. Nothing here
  constrains which hosts a page you open may reach.
