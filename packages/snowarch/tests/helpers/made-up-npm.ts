// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** What the script `npm` does in a shell, and what the program behind `npm.cmd` does, which Windows starts in its place. */
const DOES = {
  sleeps: ['exec sleep 2', 'setTimeout(() => {}, 2000);'],
  fails: ['exit 7', 'process.exit(7);'],
  'says nothing': ['exit 0', ''],
} as const;

/**
 * A folder, for the PATH of a test, with an npm that does not say where its global programs are (`npmRoot` in src/servicenow/probes.ts):
 * it sleeps for two seconds, and the test passes a much shorter limit; or it fails; or it says nothing.
 */
export function npmThat(does: keyof typeof DOES, dir: string): string {
  const bin = join(dir, 'node_modules', 'npm', 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(dir, 'npm'), `#!/bin/sh\n${DOES[does][0]}\n`, { mode: 0o755 });
  writeFileSync(join(dir, 'npm.cmd'), '@exit /b 1\r\n');
  writeFileSync(join(bin, 'npm-cli.js'), `${DOES[does][1]}\n`);
  return dir;
}
