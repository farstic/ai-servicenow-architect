// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * Who is root: the effective user id is 0. Where the platform has no `geteuid` (Windows) nobody is.
 *
 * ARC-09-C305 asks, because the settings of the root account are not those of the person who uses the checkout. A caller that must
 * name the id passes it, which is how the cases ask without being root.
 */

/** The effective user id of this process, or `null` where there is no such thing (Windows). */
export const currentEuid = (): number | null => (typeof process.geteuid === 'function' ? process.geteuid() : null);

/** Is this id root? With no id given, this process's own is asked. */
export const isElevated = (euid: number | null = currentEuid()): boolean => euid === 0;
