// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C399 — a variable that Windows sets, read by its name in any case.
 *
 * Windows is blind to the case of such a name, and so is `process.env` there. A COPY of it (`childEnv` makes one) is a plain object: it holds
 * the names as they were set, `ProgramFiles` in PowerShell and `PROGRAMFILES` in Git Bash, and `copy.PROGRAMFILES` is undefined in the first.
 * E-04 looked for Word so, and found it on no computer. A name that Windows sets is therefore read here and nowhere else
 * (`tests/env-names.test.mjs`). The exact name wins, so on macOS and Linux nothing changes. The server has the same function
 * (packages/snowarch/src/utils/env-name.ts), and that test holds the two to each other.
 */
export function envValue(env, name) {
  const exact = env?.[name];
  if (exact !== undefined) return exact;
  const wanted = name.toLowerCase();
  const set = Object.keys(env ?? {}).find((key) => key.toLowerCase() === wanted && env[key] !== undefined);
  return set === undefined ? undefined : env[set];
}
