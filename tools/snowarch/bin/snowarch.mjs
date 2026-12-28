#!/usr/bin/env node
// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
// ARC-06-S02 — the entry point. Everything it does is in `lib/`; this file exists to be executable.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';

// ARC-09-C389: the version is asked BEFORE anything of `lib/` is loaded. A module there imports a name that Node.js before 18.15 does not
// have, and a missing name ends the program with a stack trace before its first line. So `lib/` is loaded below, and never by an `import` up here.
const NODE_FLOOR = 20;   // floors.node of engine.config.json; a test holds the two together
if (Number(process.versions.node.split('.')[0]) < NODE_FLOOR) {
  const { node } = JSON.parse(readFileSync(new URL('../lib/remedies.json', import.meta.url), 'utf8'));
  process.stderr.write(`snowarch: Node.js ${NODE_FLOOR}+ is required; this window finds ${process.versions.node} at ${process.execPath}.\n`
    + `  ${node[process.platform] ?? node.default}\n`);
  process.exitCode = 3;
} else {
  const { main } = await import('../lib/cli.mjs');
  // `process.exitCode`, not `process.exit()`: an explicit exit truncates stdout when it is a pipe,
  // which is how a `--json` object reaches a caller cut in half.
  // The home directory is read HERE and passed down: nothing under `lib/` may reach into it, and
  // the doctor needs it only to shorten an absolute path to `~` in a report a reader will paste.
  process.exitCode = await main(process.argv.slice(2), { home: homedir() });
}
