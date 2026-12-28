/**
 * ARC-09-C297, first step — the release that an instance is on, read once and never guessed.
 *
 * The documentation prints a build as `glide-australia-02-11-2026`: the family is the word after `glide-`. It does not say which
 * property holds the build of an instance. So ONE LIST of names decides, in its order, and a value that is no build is not taken for
 * one. What cannot be read is `null`, printed as "not read": no failure, and no reason to refuse any work.
 */
/** The properties that may hold the build, the first that does wins. Only this list changes when a reading on an instance settles the name. */
export declare const RELEASE_PROPERTIES: readonly string[];
/** The build in the rows of `sys_properties`, in lower case, or `null`. */
export declare function releaseFrom(rows: readonly unknown[]): string | null;
/** One request. A refusal, a name that the instance does not know and a value of another kind are all `null`. */
export declare function readRelease(client: {
    queryRecords(params: {
        table: string;
        query?: string;
        fields?: string;
        limit?: number;
    }): Promise<{
        records: unknown[];
    }>;
}): Promise<string | null>;
/** `Australia (glide-australia-02-11-2026)`, or `not read`. */
export declare function releaseWords(build: string | null): string;
