import { type LicenceStatus, type ProductKey, type VerifiedList } from './core.js';
export { REFUSED } from './gate.js';
/** The project directory: Claude Code's `CLAUDE_PROJECT_DIR`, else the working directory — as the store's. */
export declare const projectRoot: () => string;
export declare const licencePath: (root: string) => string;
export declare const revocationsPath: (root: string) => string;
export interface ListCache {
    checkedAt: string;
    source?: string;
    list: unknown;
}
export interface CheckoutStatus extends LicenceStatus {
    enforced: boolean;
    /** The system's code when a licence is there, or the way to it is, and cannot be read; absent otherwise. The state is `missing` then (ARC-09-C323). */
    unreadable?: string;
    list: {
        version: number;
        checkedAt: string;
    } | null;
}
export interface ListSource {
    url: string;
    ref: string;
    path: string;
}
/**
 * What is at the licence's place (ARC-09-C323): its text, or nothing, or something that cannot be read, with the system's code. The third used to be told as
 * the second: with the whole `.local` on a drive that was not connected, every command said "licence missing" to somebody who has one.
 *
 * ONLY WORDS HANG ON IT. The verdict for all three but the first is `missing`, so what is refused, with which exit code, and what runs without a licence is as
 * it was. The CLI's copy is `tools/snowarch/lib/licence/state.mjs`, and the parity test holds the two.
 */
export declare function readLicence(root: string): {
    text: string | null;
    unreadable?: string;
};
export declare const readLicenceText: (root: string) => string | null;
/** The state as a refusal says it: its own word, or, for a licence that cannot be read, that and the system's code. */
export declare const stateWords: (s: {
    state: string;
    unreadable?: string;
}) => string;
/** The cache, or `null`. A malformed file is an absent one. */
export declare function readListCache(root: string): ListCache | null;
/** Written whole, atomically, 0600 — the discipline of every `.local/` file. */
export declare function writeListCache(root: string, { list, checkedAt, source }: {
    list: unknown;
    checkedAt: string;
    source: string;
}): void;
/** The cached list, verified — or `null`, which is what an unverifiable one is. */
export declare function heldList(cache: ListCache | null, keys?: readonly ProductKey[]): VerifiedList | null;
/**
 * The checkout's licence, judged against the held list. `enforced` is true on every build. `env` is accepted and
 * read by nothing: no variable turns enforcement off, and `licence/unconditional.test.ts` passes every value to show it.
 */
export declare function licenceStatus(root: string, { keys, now }?: {
    keys?: readonly ProductKey[];
    now?: Date;
    env?: unknown;
}): CheckoutStatus;
/**
 * The line: the same words as the CLI's banner (the parity test holds them). It begins with the state in every case, for a licence that cannot be read as
 * well: the Architect's own instructions stop at the word `missing`.
 */
export declare function licenceLine(s: Pick<LicenceStatus, 'state' | 'id' | 'scope' | 'perpetual' | 'validUntil'> & {
    unreadable?: string;
}): string;
/**
 * What is left of the term, in the same words as the CLI's `daysLeftPhrase` (the parity test holds them): the day of
 * `valid_until` counts, until 00:00 UTC of the next, so 0 days left is the last day, named so (ARC-11-C6 step 7).
 */
export declare function daysLeftPhrase(days: number): string;
/** `owner/name` is GitHub over HTTPS; anything else is a URL or path, used as written. */
export declare const repoUrl: (repo: string) => string;
/** `{ url, ref, path }` from `engine.config.json`'s `licence.revocations`, or `null` when none is configured. */
export declare function listSource(config: unknown): ListSource | null;
