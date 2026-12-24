// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * A stand-in that starts no program and asks no network, for a test that calls every tool of the catalogue (ARC-09-C329, C343).
 *
 * Four tools start the ServiceNow SDK, and `npx` would ask the network for it. `vi.mock` has to stand in the test file itself
 * (see fetch-mock.ts); it holds for `child_process` and `node:child_process`:
 *
 *   vi.mock('node:child_process', async () => (await import('../helpers/no-programs.js')).noPrograms());
 */
import { vi } from 'vitest';

/** What was to be started or asked, in order: `execFile npx`. */
export const refused: string[] = [];

/** Functions of these names; each notes its call and throws. */
export const refusing = (...names: string[]): Record<string, unknown> => Object.fromEntries(names.map((name) => [name, vi.fn((what: unknown) => {
  refused.push(`${name} ${String(what)}`);
  throw new Error('this test starts no program and asks no network');
})]));

export const noPrograms = (): Record<string, unknown> => refusing('spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork');
