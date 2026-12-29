# How to install and run the profile

A recipe for someone who has read the [README](../README.md) and wants the steps without the reasoning. Every
command here runs on **macOS** with **Box** and an npm-installed **pi**; `bin/install.sh` refuses to start
without them and names the one that is missing.

## Check the prerequisites

```sh
box --version                       # resolves and runs the profile
pi --version                        # @box/pi runs <root>/cli.js
node --version                      # >= 22.19, for the scripts and checks
test -x /usr/bin/security           # the reader calls it; Linux has no keychain read
```

A pi installed by the managed installer is not enough: it puts a `/bin/sh` launcher where `@box/pi` expects
`cli.js`, and the pack stops at `agent.command.2`. Install it from npm:

```sh
npm install --global @earendil-works/pi-coding-agent
node -e 'console.log(require("node:fs").realpathSync(process.argv[1]))' "$(command -v pi)"
test -f "$(dirname "$(command -v pi)")/cli.js" || echo 'not an npm install'
```

## Create the keychain items

Each route with a credential names one keychain item, and nothing in this repository creates them. The
installer succeeds without them — it resolves the secret *source* and reads no secret — and the first run then
stops with `B0113`.

Create the keychain file if it does not exist yet, so provider keys stay out of your login keychain:

```sh
security create-keychain -p "$(openssl rand -base64 24)" ~/.agent/agent.keychain-db
security set-keychain-settings ~/.agent/agent.keychain-db
security unlock-keychain ~/.agent/agent.keychain-db
```

Then one item per provider route, with the service name the route names:

```sh
for service in litellm openrouter opencode-go-private bifrost-local; do
  security add-generic-password -s "$service" -a "$(whoami)" -w "<value>" ~/.agent/agent.keychain-db
done
```

`bifrost-local` is your own [Bifrost](https://github.com/maximhq/bifrost) gateway on `127.0.0.1:8080`,
and the value is a **virtual key**, not a provider key: that gateway sets `enforce_auth_on_inference`
and answers `/v1/*` with `virtual_key is required` until one is presented. A gateway on the host's
loopback needs no rule in `policy.dw` — Box renders the route's permits itself ([TRAPS](TRAPS.md)).

The two GitHub routes read `gh:github.com` instead, which `gh auth login` maintains. Do not create it with
`security add-generic-password`: that item carries an expiry and a scope `gh auth login` keeps current, and a
copy does not. It is optional — without it the box still starts and simply cannot push or call the API.

```sh
gh auth login                       # as the agent account
security find-generic-password -ws 'gh:github.com' ~/.agent/agent.keychain-db >/dev/null \
  && echo present || echo 'absent: no git push, no GitHub API'
```

The keychain locks on reboot. `security unlock-keychain ~/.agent/agent.keychain-db` unlocks it once per boot,
not once per session.

### Keep the keys in another file

Set `PI_BOX_KEYCHAIN` to an absolute path and the reader uses that file instead of the default:

```sh
export PI_BOX_KEYCHAIN=$HOME/.other/keychain-db
```

Unset means `~/.agent/agent.keychain-db` — never your login keychain, which would put a password dialog in
front of every provider lookup. The old name `PI_CENTRAL_KEYCHAIN` is refused rather than ignored, because
falling back would read whichever item the default file holds for the same service: a different secret, and
no error.

## Run the installer

Without a checkout:

```sh
curl -fsSL https://raw.githubusercontent.com/sven1103-agent/pi-box-profile/main/bin/bootstrap.sh | sh
```

The bootstrapper downloads the tree at `main`, runs `bin/install.sh` from it, and removes the download. It is
the same installer a checkout runs, so the two paths cannot drift.

From a checkout, with more control:

```sh
bin/install.sh                     # write the files, then ask Box to resolve the profile
bin/install.sh --print             # print everything it would write; writes nothing
bin/install.sh --run               # ...then `box run pi-box-profile -- --continue`
bin/install.sh --name other-name   # install under another profile name
bin/install.sh --no-verify         # skip `box profile show`
```

Flags reach the installer through the bootstrapper after `-s --`, which is `sh`'s separator between its own
flags and the script's:

```sh
BOOT=https://raw.githubusercontent.com/sven1103-agent/pi-box-profile/main/bin/bootstrap.sh
curl -fsSL "$BOOT" | sh -s -- --print
curl -fsSL "$BOOT" | sh -s -- --ref <tag>
curl -fsSL "$BOOT" | sh -s -- --name other-name
```

`--ref` is the bootstrapper's own flag, for pinning a tag instead of taking whatever `main` is today.
`--print` still applies the macOS, `/usr/bin/security` and `pi` guards, so it is not a way to inspect the
profile on Linux.

### What an install writes

| Path | Contents |
| --- | --- |
| `~/.strands/box/profiles/pi-box-profile/` | `profile.toml` and `policy.dw` |
| `~/.strands/box/plugins/keychain/` | the secret source |
| `~/.local/bin/keychain-secret` | the reader Box runs on the host |
| `~/.config/pi-box-profile/projection/` | `models.json` and `auth.json` |
| `~/.local/share/pi-box-profile/signing/` | the signing key copy, `allowed_signers`, and `gitconfig` |

Re-running the installer overwrites the profile's files. That is how a change here reaches your machine:
this repository **is** the profile, so edit the files here, never the copy under `~/.strands`.

## Choose the model a session starts on

The renderer writes `litellm/deepseek-ai/DeepSeek-V4.1-Flash-1017` into `agent-args`, because `@box/pi` drops
`defaultModel` and `enabledModels` and a boxed pi would otherwise take the first model in `models.json`. If
that endpoint is not yours, change it before installing:

```sh
node bin/render.mjs --model provider/model    # or --no-model, to take the first in models.json
node bin/render.mjs --projection DIR          # point the storage sources elsewhere
node bin/render.mjs --name other-name         # render under another [profile] name
```

`agent-args` is appended to the pack's own arguments, and `box run <profile> -- ...` after that, so the model
named here is a default you can still override per run.

## Run a session

```sh
box run pi-box-profile                  # start pi inside the box
box run pi-box-profile -- --continue    # ...with pi's own flags after `--`
box profile show pi-box-profile         # resolve it for this directory, start nothing
```

`box run` reads each route's secret before the workload starts, so a missing keychain item stops the run
there and names the reference. That ordering is deliberate: it is better than an authentication failure from
a provider later.

`box profile show` resolves a profile **for a directory** and refuses `$HOME` itself, so run it from a project
folder.

Anything that launches Box for you passes the profile by name in the same way. There is nothing to install
into an orchestrator beyond the name `pi-box-profile`.

## Read the install's own output

`install.sh` ends with `box profile show <name>`. When Box refuses, its message names the key or the path;
[the traps list](TRAPS.md) has the command that produced each limit. The five refusals a new installation
meets most often:

| Box's message names | Cause | Fix |
| --- | --- | --- |
| the box home, or the workspace | a host program or storage source in a place a box can write | re-run `install.sh`; you edited a copy under `~/.strands` |
| `lie in the box home` on a storage source | a projection inside `~/.strands/box` | re-run `install.sh`; the projection belongs in `~/.config/pi-box-profile/projection/` |
| `holds a placeholder; a value is literal` | `[options]` given a `${{ home }}/...` value | name the reader in the plugin's `search` list |
| an unknown key in the *next* table | a bare key below the first `[table]` | move `plugins`, `packs`, `policies` and `agent-args` to the top |
| `sync = true works only on a row without` | a storage row combining `sync` with `keep` | drop one of the two |

## Prove it works before trusting a session

```sh
sh bin/selftest.sh
```

That installs a throwaway profile and runs the questions a normal check cannot: whether `git` executes,
whether `gh` is admitted, and whether GitHub accepts the token. It must run from a plain terminal — a box
cannot be created from inside an existing sandbox. See [`TESTING.md`](TESTING.md) for the full suite.
