# 0001 — The profile is installed by name, not rendered per session

- **Status:** Accepted
- **Date:** the first commit
- **Related:** [Traps: a path-run profile chooses no host program](../TRAPS.md),
  [0002](0002-the-reader-lives-in-local-bin.md)

## The decision

The profile is installed to `~/.strands/box/profiles/pi-box-profile/` and Box is pointed at it **by
name**. It is never rendered per session, and nothing hands Box a profile path.

## What it rests on

Measured on `box 0.3.3`. A profile that runs by its path refuses every way of naming a host program:

```console
$ box profile show ./some/profile.toml    # with [options] onepassword.path set
box: error: `[options] onepassword.path` sets the program of the plugin @box/1password, and a
            profile file that runs by its path chooses no program that runs outside the box

$ box profile show ./some/profile.toml    # with an inline [secret-source.op] table
box: error: a profile file that runs by its path declares no `[secret-source.op]`, because a
            secret source runs a program on the host, outside the box
```

A second measurement makes the same point from the other side: `[profile] name` is bound to its
directory. The same name in another directory is refused with *"belongs to
~/.strands/box/profiles/<name>/profile.toml; give this profile another `[profile] name`"*.

So a profile is identified by **where it lives**, not only by what it contains.

## What it costs

- A session cannot have a profile generated for it at launch. What a session may reach is decided before
  the session exists.
- Installing is a step a person takes, and re-installing is how a change in this repository reaches a
  machine. There is no "the profile updated itself" path, deliberately: a silent repair of a governance
  document is exactly the failure a governance document exists to prevent.
- One profile is one pi agent directory, shared across every project it runs in. A second profile is a
  second agent directory, with separate history and settings. That is a consequence a reader must be
  told, not discover.

## What would change it

A Box release that let a path-run profile name a host program, **with the widening stated**. Whatever
lets this repository name `keychain-secret` from a path also lets a project-supplied profile name it,
which is why the refusal exists. Until that widening is documented and accepted upstream, this record
holds.
