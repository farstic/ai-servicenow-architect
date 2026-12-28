/**
 * ARC-09-C399 — a variable that Windows sets, read by its name in any case.
 *
 * `process.env` is blind to case on Windows, a copy of it is not. Why, and the test that holds every reader to this function: the engine's twin,
 * tools/snowarch/lib/env-name.mjs.
 */
export declare function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined;
