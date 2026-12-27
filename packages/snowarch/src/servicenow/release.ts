// Copyright 2026 Cvetomir Grigorov. Licensed under the Business Source License 1.1 (see LICENSE).
// snowarch — AI ServiceNow Architect. Not affiliated with or endorsed by ServiceNow, Inc.
/**
 * ARC-09-C297, first step — the release that an instance is on, read once and never guessed.
 *
 * The documentation prints a build as `glide-australia-02-11-2026`: the family is the word after `glide-`. It does not say which
 * property holds the build of an instance. So ONE LIST of names decides, in its order, and a value that is no build is not taken for
 * one. What cannot be read is `null`, printed as "not read": no failure, and no reason to refuse any work.
 */

/** The properties that may hold the build, the first that does wins. Only this list changes when a reading on an instance settles the name. */
export const RELEASE_PROPERTIES: readonly string[] = Object.freeze(['glide.war', 'glide.buildtag.last', 'glide.buildTag', 'glide.version']);

const BUILD = /\bglide-([a-z]{2,30})-\d{2}-\d{2}-\d{4}[0-9a-z_-]{0,80}/i;

/** Families whose name is more than one word; every other is its word with a capital. */
const FAMILY_WORDS: Readonly<Record<string, string>> = Object.freeze({ washingtondc: 'Washington DC' });

/** The build in the rows of `sys_properties`, in lower case, or `null`. */
export function releaseFrom(rows: readonly unknown[]): string | null {
  for (const name of RELEASE_PROPERTIES) {
    for (const row of rows as ReadonlyArray<Record<string, unknown> | null>) {
      if (row?.name !== name || typeof row.value !== 'string') continue;
      const build = BUILD.exec(row.value);
      if (build) return build[0].toLowerCase();
    }
  }
  return null;
}

/** One request. A refusal, a name that the instance does not know and a value of another kind are all `null`. */
export async function readRelease(client: {
  queryRecords(params: { table: string; query?: string; fields?: string; limit?: number }): Promise<{ records: unknown[] }>;
}): Promise<string | null> {
  try {
    const { records } = await client.queryRecords({
      table: 'sys_properties', query: `nameIN${RELEASE_PROPERTIES.join(',')}`, fields: 'name,value', limit: RELEASE_PROPERTIES.length,
    });
    return releaseFrom(records);
  } catch {
    return null;
  }
}

/** `Australia (glide-australia-02-11-2026)`, or `not read`. */
export function releaseWords(build: string | null): string {
  const family = build === null ? undefined : BUILD.exec(build)?.[1]?.toLowerCase();
  if (family === undefined) return 'not read';
  return `${FAMILY_WORDS[family] ?? `${family[0]!.toUpperCase()}${family.slice(1)}`} (${build})`;
}
