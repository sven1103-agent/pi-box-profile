# 0002 — The keychain reader is installed to `~/.local/bin`

- **Status:** Accepted
- **Date:** the first commit
- **Related:** [Traps: a host program may not live where a box can write](../TRAPS.md),
  [0001](0001-a-named-profile-not-a-rendered-one.md)

## The decision

The program that reads a keychain item runs on the host, outside the box. It is installed to
`~/.local/bin/keychain-secret`, and the plugin declares it through its own `search` list rather than
through an absolute path in the profile.

## What it rests on

Two refusals and one refusal of a different kind, all measured on `box 0.3.3`.

A host program may not sit anywhere a box could replace it:

```console
box: error: ... `inputs.keychain.reader` = "..." lies in the box home, which a box can
            write; box runs no program from there

box: error: ... lies in the workspace, which a box can write; box runs no program
            from there
```

And the obvious portable alternative is refused too:

```console
box: error: ... `[options] keychain.reader` holds a placeholder; a value is literal
```

That third refusal is the one that decides the shape. `[options]` cannot hold `${{ home }}/...`, so the
only home-relative way to name a host program is the plugin's `[inputs.<name>] search` list, which does
accept it.

## What it costs

- The install writes outside both `~/.strands` and this repository, so `bin/install.sh` owns three
  locations rather than one, and a reader has to be told all three.
- The reader exists in two places on disk: the plugin folder (which Box reads for the manifest) and
  `~/.local/bin` (which Box executes). They are copied from one source, so they cannot disagree, but a
  reader who edits one by hand will find out which one runs.
- A minimal `PATH` without `~/.local/bin` still works, because `search` names the folder explicitly. The
  reverse is not true, and that is why `search` is not simply `[{ env = "PATH" }]`.

## What would change it

A Box release that accepted a placeholder in `[options]` for a plugin's `program` input. That would
collapse three locations into two and let the profile name the reader directly.

Or: an installation on a machine where `~/.local/bin` is itself inside a write grant. Then no location
outside the box home works, and the keychain source has to be abandoned in favour of a vault that Box
reaches another way.
