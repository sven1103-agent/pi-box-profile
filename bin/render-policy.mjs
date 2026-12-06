#!/usr/bin/env node
/**
 * Print the rendered policy file.
 *
 * A separate entry point because `install.sh` needs the TEXT, not a module export, and because
 * `checks/` renders it the same way - one renderer, so a check cannot verify a policy the installer
 * would not write.
 *
 * The one substitution is the path Box resolved for `git`, which the hand-written `shell:spawn` permit
 * has to name exactly. See the comment in profile/policy.dw for why the permit is hand-written at all.
 */
import { renderPolicy } from "./render.mjs";

process.stdout.write(renderPolicy());
