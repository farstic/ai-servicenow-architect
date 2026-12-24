// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A folder, for the PATH of a test, with an npm that sleeps for two seconds and then says nothing: a script for a shell, and beside
 * `npm.cmd` the program that Windows starts in its place (`npmRoot` in src/servicenow/probes.ts). A test passes a much shorter limit.
 */
export function slowNpm(dir: string): string {
  const bin = join(dir, 'node_modules', 'npm', 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(dir, 'npm'), '#!/bin/sh\nexec sleep 2\n', { mode: 0o755 });
  writeFileSync(join(dir, 'npm.cmd'), '@exit /b 1\r\n');
  writeFileSync(join(bin, 'npm-cli.js'), 'setTimeout(() => {}, 2000);\n');
  return dir;
}
