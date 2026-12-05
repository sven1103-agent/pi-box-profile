# Releasing

Two files change, and one rule decides whether the change is finished.

## The rule: one version, in one place

The version lives in `package.json` and nowhere else. Never in this file, never in the README, never in
a doc comment. A version stated in prose is correct for exactly as long as nobody reads it, and then it
is a fact that is quietly wrong — which is worse than an absent one.

`node bin/check-version.mjs` enforces it. It fails when:

- the newest heading in `CHANGELOG.md` is not `package.json`'s version, or
- the current version appears anywhere else, unless the same line names `box`, `pi`, `node` or
  Strands — a recorded measurement is allowed to state exactly what it measured.

## A release

1. Make the change, and a check that fails without it. If no check can fail, say in the pull request why
   the change is not checkable rather than adding a check that cannot.
2. Add **one line** to `CHANGELOG.md` under a new `## <version>` heading, in the form the file already
   uses. It answers *what changed*, not *why*. The why belongs in the pull request.
3. Bump `package.json` to the same version.
4. Run the whole suite, then the version check:

   ```sh
   node checks/run.mjs
   node bin/check-version.mjs
   ```

5. Tag, and push the tag.

## What the changelog is not

Not a transcript. One line per change. No rationale, no history, no measurements, no list of what was
considered and rejected. Those live in the pull request, and a decision with lasting weight lives in a
new file under `docs/decisions/`.

The reason is not tidiness: a changelog that argues is a changelog nobody reads to find out what
changed, which is the only question it exists to answer.

## Version numbers

Pre-1.0, and honestly so. The profile's shape follows measured properties of Box, and Box is at 0.3.x.
A minor bump is a change a reader must act on — a new required key, a different install path, a route
shape that moved. A patch is a fix that keeps an installed profile working.
