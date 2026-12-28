// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C399 — a variable that Windows sets, read by its name in any case.
 *
 * `process.env` is blind to case on Windows, a copy of it is not. Why, and the test that holds every reader to this function: the engine's twin,
 * tools/snowarch/lib/env-name.mjs.
 */
export function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const exact = env[name];
  if (exact !== undefined) return exact;
  const wanted = name.toLowerCase();
  const set = Object.keys(env).find((key) => key.toLowerCase() === wanted && env[key] !== undefined);
  return set === undefined ? undefined : env[set];
}
