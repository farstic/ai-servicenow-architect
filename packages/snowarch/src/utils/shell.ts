// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Which shell the reader of a sentence types into, and what npm is called there (ARC-09-C311).
 *
 * A module of its own because the probes name npm too, and they take nothing from `src/cli/`: the doctor binds them without the command line.
 * `src/cli/tty.ts` spells the launcher from the same answer.
 */

/** Windows PowerShell or cmd. Git Bash on Windows runs `./snowarch` and `npm` as they are; it sets `SHELL` or `MSYSTEM`. */
export const windowsShell = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv): boolean =>
  (platform === 'win32' && !env.SHELL && !env.MSYSTEM);

/**
 * npm as a reader can type it. Windows PowerShell takes the script `npm.ps1` for the bare name, and the default policy blocks every script;
 * `npm.cmd` runs in PowerShell and in cmd. The engine's `spellings()` holds the same answer, and the test that walks both copies over the four
 * shells walks this one too.
 */
export const npmSpelling = (platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env): string =>
  (windowsShell(platform, env) ? 'npm.cmd' : 'npm');

/**
 * How this shell sets a variable for the programs started from it (ARC-09-C387), with `NAME` and `VALUE` to fill in. PowerShell has no `export`.
 * The engine's `spellings()` holds the same answer.
 */
export const setVarSpelling = (platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env): string =>
  (windowsShell(platform, env) ? '$env:NAME = "VALUE"' : 'export NAME=VALUE');
